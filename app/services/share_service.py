"""Payment receipt sharing to Property Owner via Email (with image attachment) and WhatsApp."""

from __future__ import annotations

import asyncio
import base64
import smtplib
from email.message import EmailMessage
from typing import Any
from urllib.parse import quote

import httpx

from app.config import Settings, normalize_phone


def build_share_caption(
    *,
    tenant_name: str,
    property_name: str,
    billing_month: str,
    confirmed_amount: float,
    remaining_amount: float,
    payment_date: str | None,
    payment_time: str | None,
    transaction_ref: str | None,
    screenshot_url: str | None = None,
) -> str:
    lines = [
        f"Tenura Rent Payment Receipt ({billing_month})",
        f"Tenant: {tenant_name}",
        f"Property: {property_name}",
        f"Amount Paid: INR {confirmed_amount:,.2f}",
        f"Remaining Balance: INR {remaining_amount:,.2f}",
    ]
    if payment_date or payment_time:
        lines.append(f"Date & Time: {payment_date or '-'} {payment_time or ''}".strip())
    if transaction_ref:
        lines.append(f"UPI Ref / UTR: {transaction_ref}")
    if screenshot_url:
        lines.append(f"Receipt Screenshot: {screenshot_url}")
    return "\n".join(lines)


def build_whatsapp_deeplink(owner_whatsapp: str | None, message_text: str) -> str:
    digits = "".join(ch for ch in normalize_phone(owner_whatsapp or "") if ch.isdigit())
    encoded = quote(message_text)
    if digits:
        return f"https://wa.me/{digits}?text={encoded}"
    return f"https://wa.me/?text={encoded}"


def build_mailto_deeplink(owner_email: str | None, subject: str, body: str) -> str:
    target = (owner_email or "").strip()
    return f"mailto:{quote(target)}?subject={quote(subject)}&body={quote(body)}"


async def share_payment_via_email(
    *,
    settings: Settings,
    owner_email: str | None,
    tenant_name: str,
    property_name: str,
    billing_month: str,
    confirmed_amount: float,
    remaining_amount: float,
    payment_date: str | None,
    payment_time: str | None,
    transaction_ref: str | None,
    screenshot_bytes: bytes,
    screenshot_filename: str,
    screenshot_mime: str,
    screenshot_signed_url: str | None = None,
) -> dict[str, Any]:
    """Send payment screenshot email with attachment via Resend or SMTP, or return mailto fallback."""
    recipient = (owner_email or "").strip()
    subject = f"Rent Payment Receipt - {tenant_name} ({billing_month}) - INR {confirmed_amount:,.2f}"
    caption = build_share_caption(
        tenant_name=tenant_name,
        property_name=property_name,
        billing_month=billing_month,
        confirmed_amount=confirmed_amount,
        remaining_amount=remaining_amount,
        payment_date=payment_date,
        payment_time=payment_time,
        transaction_ref=transaction_ref,
        screenshot_url=screenshot_signed_url,
    )
    mailto_link = build_mailto_deeplink(recipient, subject, caption)

    if not recipient:
        return {
            "delivered": False,
            "status": "owner_email_missing",
            "message": "Owner email is not configured in Owner Settings.",
            "mailto_url": mailto_link,
        }

    if settings.resend_api_key:
        b64_content = base64.b64encode(screenshot_bytes).decode("ascii")
        html_body = (
            f"<div style='font-family:Inter,Arial,sans-serif;padding:20px;color:#14241E'>"
            f"<h2 style='margin:0 0 12px'>Rent Payment Receipt</h2>"
            f"<pre style='font-family:inherit;white-space:pre-wrap;background:#FAF8F5;"
            f"padding:16px;border-radius:10px;border:1px solid #E2DDD5'>{caption}</pre>"
            f"<p style='font-size:13px;color:#64748B'>The uploaded UPI payment screenshot is attached.</p>"
            f"</div>"
        )
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                "https://api.resend.com/emails",
                headers={
                    "Authorization": f"Bearer {settings.resend_api_key}",
                    "Content-Type": "application/json",
                },
                json={
                    "from": settings.resend_from_email,
                    "to": [recipient],
                    "subject": subject,
                    "text": caption,
                    "html": html_body,
                    "attachments": [
                        {
                            "filename": screenshot_filename,
                            "content": b64_content,
                        }
                    ],
                },
            )
        if resp.status_code < 400:
            return {
                "delivered": True,
                "status": "sent_via_resend",
                "message": f"Receipt & screenshot emailed to {recipient}.",
                "mailto_url": mailto_link,
            }
        return {
            "delivered": False,
            "status": "resend_error",
            "message": f"Resend error: {resp.text}",
            "mailto_url": mailto_link,
        }

    if settings.smtp_host and settings.smtp_user and settings.smtp_pass:
        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = settings.smtp_from_email or settings.smtp_user
        msg["To"] = recipient
        msg.set_content(caption)
        maintype, _, subtype = (screenshot_mime or "image/png").partition("/")
        msg.add_attachment(
            screenshot_bytes,
            maintype=maintype or "image",
            subtype=subtype or "png",
            filename=screenshot_filename,
        )
        try:
            def _send_smtp() -> None:
                with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=20) as server:
                    server.starttls()
                    server.login(settings.smtp_user, settings.smtp_pass)
                    server.send_message(msg)

            await asyncio.to_thread(_send_smtp)
            return {
                "delivered": True,
                "status": "sent_via_smtp",
                "message": f"Receipt & screenshot emailed to {recipient} via SMTP.",
                "mailto_url": mailto_link,
            }
        except Exception as exc:
            return {
                "delivered": False,
                "status": "smtp_error",
                "message": f"SMTP error: {exc}",
                "mailto_url": mailto_link,
            }

    return {
        "delivered": False,
        "status": "fallback_link_ready",
        "message": "Email server keys (RESEND_API_KEY or SMTP) not set — use the Email Share link or configure credentials.",
        "mailto_url": mailto_link,
    }


def _format_whatsapp_error(resp_text: str, to_e164: str) -> tuple[str, str]:
    """Translate Meta WhatsApp Cloud API errors into clear, actionable guidance."""
    code = None
    raw_msg = resp_text
    try:
        err = __import__("json").loads(resp_text).get("error", {})
        code = err.get("code")
        raw_msg = err.get("message") or raw_msg
    except Exception:
        pass

    if code == 131030:
        return (
            "recipient_not_allowlisted",
            (
                f"Meta test sender cannot message {to_e164} until you add & verify {to_e164} in "
                "Meta Developers → Your App → WhatsApp → API Setup → 'To' → Manage phone number list "
                "(or switch to a live Business phone number). Use the 'Open WhatsApp Share' button below right now."
            ),
        )
    if code == 131047:
        return (
            "window_expired",
            (
                f"The 24-hour WhatsApp free-form window for {to_e164} is closed. Have {to_e164} send any message "
                "to your WhatsApp Business/test number first, or use the 'Open WhatsApp Share' button below."
            ),
        )
    if code == 190:
        return (
            "token_expired",
            "Meta WhatsApp access token expired. Update WHATSAPP_CLOUD_TOKEN in .env (use a System User permanent token for production).",
        )
    return ("whatsapp_cloud_error", f"WhatsApp Cloud API error: {raw_msg}")


async def test_whatsapp_cloud_delivery(
    *,
    settings: Settings,
    owner_whatsapp: str | None,
) -> dict[str, Any]:
    """Send a short test message via Meta WhatsApp Cloud API to verify allowlist & token."""
    to_e164 = normalize_phone(owner_whatsapp or "")
    if not to_e164:
        return {
            "delivered": False,
            "status": "owner_whatsapp_missing",
            "message": "Save your WhatsApp number first (e.g. +918093861101).",
        }
    if not (settings.whatsapp_cloud_token and settings.whatsapp_phone_number_id):
        return {
            "delivered": False,
            "status": "not_configured",
            "message": "WHATSAPP_CLOUD_TOKEN or WHATSAPP_PHONE_NUMBER_ID is missing in .env.",
        }

    graph_url = f"https://graph.facebook.com/v21.0/{settings.whatsapp_phone_number_id}/messages"
    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            graph_url,
            headers={
                "Authorization": f"Bearer {settings.whatsapp_cloud_token}",
                "Content-Type": "application/json",
            },
            json={
                "messaging_product": "whatsapp",
                "to": to_e164.lstrip("+"),
                "type": "text",
                "text": {"body": "Tenura test message: WhatsApp Cloud API delivery is working!"},
            },
        )
    if resp.status_code < 400:
        return {
            "delivered": True,
            "status": "sent_via_whatsapp_cloud",
            "message": f"Test message sent to {to_e164}!",
        }
    status_code, human_msg = _format_whatsapp_error(resp.text, to_e164)
    return {
        "delivered": False,
        "status": status_code,
        "message": human_msg,
    }


async def share_payment_via_whatsapp(
    *,
    settings: Settings,
    owner_whatsapp: str | None,
    tenant_name: str,
    property_name: str,
    billing_month: str,
    confirmed_amount: float,
    remaining_amount: float,
    payment_date: str | None,
    payment_time: str | None,
    transaction_ref: str | None,
    screenshot_signed_url: str | None,
) -> dict[str, Any]:
    """Send payment screenshot & summary via WhatsApp Cloud API / Twilio WhatsApp, plus wa.me deep link."""
    caption = build_share_caption(
        tenant_name=tenant_name,
        property_name=property_name,
        billing_month=billing_month,
        confirmed_amount=confirmed_amount,
        remaining_amount=remaining_amount,
        payment_date=payment_date,
        payment_time=payment_time,
        transaction_ref=transaction_ref,
        screenshot_url=screenshot_signed_url,
    )
    wa_url = build_whatsapp_deeplink(owner_whatsapp, caption)
    to_e164 = normalize_phone(owner_whatsapp or "")

    if not to_e164:
        return {
            "delivered": False,
            "status": "owner_whatsapp_missing",
            "message": "Owner WhatsApp number is not set; generated general WhatsApp share link.",
            "whatsapp_url": wa_url,
        }

    # Option 1: Meta WhatsApp Cloud API
    if settings.whatsapp_cloud_token and settings.whatsapp_phone_number_id and screenshot_signed_url:
        graph_url = f"https://graph.facebook.com/v21.0/{settings.whatsapp_phone_number_id}/messages"
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                graph_url,
                headers={
                    "Authorization": f"Bearer {settings.whatsapp_cloud_token}",
                    "Content-Type": "application/json",
                },
                json={
                    "messaging_product": "whatsapp",
                    "to": to_e164.lstrip("+"),
                    "type": "image",
                    "image": {
                        "link": screenshot_signed_url,
                        "caption": caption[:1024],
                    },
                },
            )
        if resp.status_code < 400:
            return {
                "delivered": True,
                "status": "sent_via_whatsapp_cloud",
                "message": f"Screenshot sent directly to owner's WhatsApp ({to_e164}).",
                "whatsapp_url": wa_url,
            }
        err_status, err_msg = _format_whatsapp_error(resp.text, to_e164)
        return {
            "delivered": False,
            "status": err_status,
            "message": err_msg,
            "whatsapp_url": wa_url,
        }

    # Option 2: Twilio WhatsApp API
    if (
        settings.twilio_account_sid
        and settings.twilio_auth_token
        and settings.twilio_whatsapp_from
        and screenshot_signed_url
    ):
        wa_from = (
            settings.twilio_whatsapp_from
            if settings.twilio_whatsapp_from.startswith("whatsapp:")
            else f"whatsapp:{settings.twilio_whatsapp_from}"
        )
        url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.post(
                url,
                auth=(settings.twilio_account_sid, settings.twilio_auth_token),
                data={
                    "From": wa_from,
                    "To": f"whatsapp:{to_e164}",
                    "Body": caption,
                    "MediaUrl": screenshot_signed_url,
                },
            )
        if resp.status_code < 400:
            return {
                "delivered": True,
                "status": "sent_via_twilio_whatsapp",
                "message": f"Screenshot sent to owner's WhatsApp ({to_e164}) via Twilio.",
                "whatsapp_url": wa_url,
            }
        return {
            "delivered": False,
            "status": "twilio_whatsapp_error",
            "message": f"Twilio WhatsApp error: {resp.text}",
            "whatsapp_url": wa_url,
        }

    return {
        "delivered": False,
        "status": "fallback_link_ready",
        "message": "WhatsApp Business API keys not set — click 'Send on WhatsApp' to open pre-filled WhatsApp share.",
        "whatsapp_url": wa_url,
    }
