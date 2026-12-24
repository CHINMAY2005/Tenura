"""Vercel AI Gateway client for payment screenshot vision scanning and AI summarisation."""

from __future__ import annotations

import base64
import json
import re
from typing import Any

import httpx

from app.config import Settings

AI_GATEWAY_URL = "https://ai-gateway.vercel.sh/v1/chat/completions"


class AIServiceError(Exception):
    """Raised when an AI Gateway request fails."""

    def __init__(self, message: str, status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _extract_json_block(text: str) -> dict[str, Any]:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned)
        cleaned = re.sub(r"\s*```$", "", cleaned)
    try:
        parsed = json.loads(cleaned)
        if isinstance(parsed, dict):
            return parsed
    except json.JSONDecodeError:
        pass
    match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return parsed
        except json.JSONDecodeError:
            pass
    raise AIServiceError("AI response did not return valid structured JSON.", 502)


async def _call_gateway(
    *,
    settings: Settings,
    messages: list[dict[str, Any]],
    header_oidc: str | None = None,
    json_mode: bool = False,
    temperature: float = 0.1,
    max_tokens: int = 1200,
) -> tuple[str, dict[str, Any]]:
    token = settings.ai_token(header_oidc)
    if not token:
        raise AIServiceError(
            "Vercel AI Gateway is not configured yet. Set AI_GATEWAY_API_KEY (or deploy with Vercel OIDC).",
            503,
        )

    body: dict[str, Any] = {
        "model": settings.ai_gateway_model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
    }
    if json_mode:
        body["response_format"] = {"type": "json_object"}

    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            AI_GATEWAY_URL,
            headers={
                "Authorization": f"Bearer {token}",
                "Content-Type": "application/json",
            },
            json=body,
        )

    if resp.status_code >= 400:
        detail = resp.text
        try:
            err_json = resp.json()
            detail = err_json.get("error", {}).get("message") or err_json.get("message") or detail
        except Exception:
            pass
        raise AIServiceError(f"AI Gateway error ({resp.status_code}): {detail}", resp.status_code)

    data = resp.json()
    content = data.get("choices", [{}])[0].get("message", {}).get("content", "")
    return content, data.get("usage", {})


async def _call_gemini_direct(
    *,
    settings: Settings,
    prompt: str,
    image_bytes: bytes | None = None,
    mime_type: str = "image/png",
    json_mode: bool = False,
    temperature: float = 0.1,
    max_tokens: int = 1200,
) -> tuple[str, dict[str, Any]]:
    """Optional free-tier direct Google AI Studio Gemini call when GEMINI_API_KEY is configured."""
    parts: list[dict[str, Any]] = [{"text": prompt}]
    if image_bytes:
        parts.append(
            {
                "inline_data": {
                    "mime_type": mime_type,
                    "data": base64.b64encode(image_bytes).decode("ascii"),
                }
            }
        )

    body: dict[str, Any] = {
        "contents": [{"parts": parts}],
        "generationConfig": {
            "temperature": temperature,
            "maxOutputTokens": max_tokens,
        },
    }
    if json_mode:
        body["generationConfig"]["responseMimeType"] = "application/json"

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.gemini_model}:generateContent"
    async with httpx.AsyncClient(timeout=45.0) as client:
        resp = await client.post(
            url,
            headers={"x-goog-api-key": settings.gemini_api_key, "Content-Type": "application/json"},
            json=body,
        )

    if resp.status_code >= 400:
        raise AIServiceError(f"Gemini API error ({resp.status_code}): {resp.text[:250]}", resp.status_code)

    data = resp.json()
    text = (
        data.get("candidates", [{}])[0]
        .get("content", {})
        .get("parts", [{}])[0]
        .get("text", "")
    )
    return text, data.get("usageMetadata", {})


async def _call_ai(
    *,
    settings: Settings,
    prompt: str,
    image_bytes: bytes | None = None,
    mime_type: str = "image/png",
    header_oidc: str | None = None,
    json_mode: bool = False,
    temperature: float = 0.1,
    max_tokens: int = 1200,
) -> tuple[str, dict[str, Any], str, str]:
    """Call Vercel AI Gateway first, falling back to GEMINI_API_KEY if configured."""
    token = settings.ai_token(header_oidc)
    if token:
        content_parts: list[dict[str, Any]] | str
        if image_bytes:
            b64 = base64.b64encode(image_bytes).decode("ascii")
            content_parts = [
                {"type": "text", "text": prompt},
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime_type};base64,{b64}", "detail": "high"},
                },
            ]
        else:
            content_parts = prompt
        try:
            text, usage = await _call_gateway(
                settings=settings,
                header_oidc=header_oidc,
                json_mode=json_mode,
                temperature=temperature,
                max_tokens=max_tokens,
                messages=[{"role": "user", "content": content_parts}],
            )
            return text, usage, "vercel_ai_gateway", settings.ai_gateway_model
        except AIServiceError as exc:
            if not settings.gemini_api_key:
                raise
            text, usage = await _call_gemini_direct(
                settings=settings,
                prompt=prompt,
                image_bytes=image_bytes,
                mime_type=mime_type,
                json_mode=json_mode,
                temperature=temperature,
                max_tokens=max_tokens,
            )
            return text, usage, "gemini_direct", settings.gemini_model

    if settings.gemini_api_key:
        text, usage = await _call_gemini_direct(
            settings=settings,
            prompt=prompt,
            image_bytes=image_bytes,
            mime_type=mime_type,
            json_mode=json_mode,
            temperature=temperature,
            max_tokens=max_tokens,
        )
        return text, usage, "gemini_direct", settings.gemini_model

    raise AIServiceError(
        "Vercel AI Gateway is not configured yet. Set AI_GATEWAY_API_KEY (or GEMINI_API_KEY).",
        503,
    )


async def scan_payment_screenshot(
    *,
    settings: Settings,
    image_bytes: bytes,
    mime_type: str,
    expected_upi_id: str | None = None,
    expected_amount: float | None = None,
    header_oidc: str | None = None,
) -> dict[str, Any]:
    """Use multimodal Vision via Vercel AI Gateway (or Gemini fallback) to extract payment date, time, and amount."""
    safe_mime = mime_type if mime_type in {"image/png", "image/jpeg", "image/webp"} else "image/png"

    hints = []
    if expected_upi_id:
        hints.append(f"Expected payee UPI ID: {expected_upi_id}")
    if expected_amount is not None:
        hints.append(f"Expected bill remaining amount: INR {expected_amount:.2f}")
    hint_text = "\n".join(hints)

    prompt = (
        "You are a financial receipt verification assistant for a residential rent portal in India.\n"
        "Carefully inspect this uploaded UPI / bank payment screenshot and extract exact visible fields.\n"
        "Never guess or invent numbers that are not clearly visible in the screenshot.\n"
        f"{hint_text}\n\n"
        "Return ONLY a valid JSON object with these exact keys:\n"
        "{\n"
        '  "is_payment_screenshot": boolean,\n'
        '  "amount": number or null,\n'
        '  "currency": "INR" or currency code,\n'
        '  "payment_date": "YYYY-MM-DD" or exact visible date string or null,\n'
        '  "payment_time": "HH:MM AM/PM" or exact visible time string or null,\n'
        '  "transaction_ref": string or null,\n'
        '  "upi_app": string or null,\n'
        '  "payer_name": string or null,\n'
        '  "payee_info": string or null,\n'
        '  "status_text": string or null,\n'
        '  "confidence": "high" | "medium" | "low",\n'
        '  "summary": "One clear sentence summarizing what the screenshot shows."\n'
        "}"
    )

    content, usage, mode, model = await _call_ai(
        settings=settings,
        prompt=prompt,
        image_bytes=image_bytes,
        mime_type=safe_mime,
        header_oidc=header_oidc,
        json_mode=True,
        temperature=0.0,
    )
    parsed = _extract_json_block(content)
    parsed["ai_mode"] = mode
    parsed["model"] = model
    parsed["usage"] = usage
    return parsed


def _deterministic_owner_summary(payload: dict[str, Any]) -> dict[str, Any]:
    stats = payload.get("stats", {})
    complaints = payload.get("open_complaints", [])
    unpaid = payload.get("unpaid_bills", [])
    bullets = [
        f"Portfolio holds {stats.get('total_properties', 0)} properties and {stats.get('total_tenants', 0)} tenants.",
        f"Current cycle billed INR {stats.get('total_billed', 0):,.2f}, collected INR {stats.get('total_collected', 0):,.2f}, leaving INR {stats.get('total_remaining', 0):,.2f} outstanding.",
        f"There are {len(complaints)} active complaints and {stats.get('pending_id_docs', 0)} government ID proofs awaiting verification.",
    ]
    if unpaid:
        top_dues = ", ".join(
            f"{b.get('tenant_name', 'Tenant')} (INR {float(b.get('remaining_amount', 0)):,.0f})"
            for b in unpaid[:3]
        )
        bullets.append(f"Top pending balances: {top_dues}.")
    if complaints:
        urgent = [c for c in complaints if c.get("priority") in ("high", "urgent")]
        if urgent:
            bullets.append(
                f"Urgent complaint priority: {urgent[0].get('title')} ({urgent[0].get('property_name', 'Property')})."
            )
    return {
        "ai_mode": "structured_fallback",
        "headline": "Portfolio Status Digest",
        "summary": " ".join(bullets[:2]),
        "highlights": bullets,
        "action_items": [
            "Review pending rent payments and verify uploaded UPI screenshots."
            if stats.get("submitted_payments", 0) > 0
            else "Share payment reminders with tenants carrying remaining rent dues.",
            "Resolve open tenant complaints starting with high/urgent items."
            if complaints
            else "All tenant complaints are currently resolved.",
        ],
        "note": "Configure AI_GATEWAY_API_KEY (or Vercel OIDC) for live LLM-generated executive insights.",
    }


def _deterministic_tenant_summary(payload: dict[str, Any]) -> dict[str, Any]:
    bill = payload.get("current_bill") or {}
    complaints = payload.get("open_complaints", [])
    announcements = payload.get("announcements", [])
    rem = float(bill.get("remaining_amount", 0) or 0)
    total = float(bill.get("total_due", 0) or 0)
    highlights = [
        f"Current month rent total is INR {total:,.2f} with INR {rem:,.2f} remaining.",
        f"You have {len(complaints)} open complaint(s) and {len(announcements)} recent owner announcement(s).",
    ]
    if announcements:
        highlights.append(f"Latest notice: {announcements[0].get('title', 'Announcement')}.")
    return {
        "ai_mode": "structured_fallback",
        "headline": "Your Residency Digest",
        "summary": highlights[0],
        "highlights": highlights,
        "action_items": [
            f"Pay remaining INR {rem:,.2f} via the owner's UPI QR and upload your payment screenshot."
            if rem > 0
            else "Your current month rent is settled."
        ],
        "note": "Configure AI_GATEWAY_API_KEY (or Vercel OIDC) for live AI summarisation.",
    }


async def summarize_workspace(
    *,
    settings: Settings,
    role: str,
    payload: dict[str, Any],
    focus_prompt: str | None = None,
    header_oidc: str | None = None,
) -> dict[str, Any]:
    """Generate an AI summary for either the Owner portfolio or Tenant portal."""
    fallback = (
        _deterministic_owner_summary(payload)
        if role == "owner"
        else _deterministic_tenant_summary(payload)
    )
    if not settings.ai_token(header_oidc) and not settings.gemini_api_key:
        return fallback

    role_instructions = (
        "You are an executive property-operations AI assistant summarizing a landlord's multi-house rental portfolio."
        if role == "owner"
        else "You are a helpful residential assistant summarizing a tenant's rent, announcements, and complaints."
    )
    extra = f"\nUser focus request: {focus_prompt}" if focus_prompt else ""
    prompt = (
        f"{role_instructions}{extra}\n"
        "Use INR currency formatting where appropriate and rely ONLY on the provided JSON data.\n"
        "Return ONLY valid JSON with:\n"
        "{\n"
        '  "headline": "Short title",\n'
        '  "summary": "2-3 sentence crisp summary",\n'
        '  "highlights": ["3 to 5 concise key points"],\n'
        '  "action_items": ["2 to 4 concrete recommended next actions"]\n'
        "}\n\n"
        f"DATA:\n{json.dumps(payload, default=str)[:14000]}"
    )

    try:
        content, usage, mode, model = await _call_ai(
            settings=settings,
            prompt=prompt,
            header_oidc=header_oidc,
            json_mode=True,
            temperature=0.2,
        )
        parsed = _extract_json_block(content)
        parsed["ai_mode"] = mode
        parsed["model"] = model
        parsed["usage"] = usage
        return parsed
    except AIServiceError as exc:
        fallback["note"] = exc.message
        return fallback


async def summarize_text_item(
    *,
    settings: Settings,
    item_type: str,
    title: str,
    body: str,
    context: str | None = None,
    header_oidc: str | None = None,
) -> dict[str, Any]:
    """Summarize an individual complaint, announcement, or thread cleanly."""
    snippet = body.strip().replace("\n", " ")
    if len(snippet) > 160:
        snippet = snippet[:157].rstrip() + "..."
    fallback = {
        "ai_mode": "structured_fallback",
        "summary": f"{title}: {snippet}",
    }

    if not settings.ai_token(header_oidc) and not settings.gemini_api_key:
        return fallback

    prompt = (
        f"Summarize this {item_type} in 1-2 crisp, actionable sentences for a rental property dashboard.\n"
        f"Title: {title}\n"
        f"Details: {body}\n"
        f"{f'Context: {context}' if context else ''}\n"
        'Return ONLY JSON: {"summary": "..."}'
    )
    try:
        content, _, mode, _ = await _call_ai(
            settings=settings,
            prompt=prompt,
            header_oidc=header_oidc,
            json_mode=True,
            temperature=0.2,
            max_tokens=220,
        )
        parsed = _extract_json_block(content)
        parsed["ai_mode"] = mode
        return parsed
    except AIServiceError as exc:
        fallback["note"] = exc.message
        return fallback
