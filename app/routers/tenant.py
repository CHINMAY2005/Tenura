"""Tenant dashboard API routes: profile, residency, dependents, ID proofs, UPI rent pay + AI scan + share, complaints, AI summary."""

from __future__ import annotations

import asyncio
from datetime import date, datetime
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import Settings, get_settings, normalize_phone
from app.dependencies import AuthContext, get_supabase, require_tenant
from app.services.ai_service import (
    AIServiceError,
    scan_payment_screenshot,
    summarize_text_item,
    summarize_workspace,
)
from app.services.share_service import share_payment_via_email, share_payment_via_whatsapp
from app.services.supabase_rest import (
    SupabaseClient,
    SupabaseError,
    generate_safe_filename,
)

router = APIRouter(prefix="/api/tenant", tags=["tenant"])

IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}
ID_MIME_TYPES = {"image/jpeg", "image/png", "image/webp", "application/pdf"}


def _current_month() -> str:
    return datetime.now().strftime("%Y-%m")


def _compute_residing_duration(residing_since: str | None) -> str:
    if not residing_since:
        return "Not assigned yet"
    try:
        start = date.fromisoformat(str(residing_since)[:10])
    except ValueError:
        return str(residing_since)
    today = date.today()
    if start > today:
        return f"Starts {start.strftime('%d %b %Y')}"
    months = (today.year - start.year) * 12 + (today.month - start.month)
    if today.day < start.day and months > 0:
        months -= 1
    years, rem_months = divmod(max(months, 0), 12)
    parts = []
    if years:
        parts.append(f"{years} yr" + ("s" if years != 1 else ""))
    if rem_months:
        parts.append(f"{rem_months} mo" + ("s" if rem_months != 1 else ""))
    if not parts:
        days = (today - start).days
        parts.append(f"{days} day" + ("s" if days != 1 else ""))
    return " ".join(parts)


class TenantProfileUpdate(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    emergency_contact: str | None = Field(default=None, max_length=120)
    occupation: str | None = Field(default=None, max_length=120)
    residing_since: str | None = Field(default=None, max_length=20)


class DependentPayload(BaseModel):
    full_name: str = Field(..., min_length=1, max_length=120)
    relationship: str = Field(..., min_length=1, max_length=60)
    age: int | None = Field(default=None, ge=0, le=130)
    phone: str | None = Field(default=None, max_length=32)
    id_number_last4: str | None = Field(default=None, max_length=12)
    notes: str | None = Field(default=None, max_length=300)


class ComplaintCreate(BaseModel):
    title: str = Field(..., min_length=3, max_length=160)
    category: str = Field(default="General", max_length=60)
    priority: str = Field(default="medium", pattern="^(low|medium|high|urgent)$")
    description: str = Field(..., min_length=5, max_length=2500)


class AISummaryRequest(BaseModel):
    focus_prompt: str | None = Field(default=None, max_length=300)
    item_type: str | None = None
    item_id: int | None = None


@router.get("/dashboard")
async def get_tenant_dashboard(
    request: Request,
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    month = _current_month()

    # Ensure current month bill exists when assigned or self-registered
    try:
        await supa.rpc(
            "ensure_my_monthly_bill",
            {"p_billing_month": month},
            access_token=ctx.access_token,
        )
    except SupabaseError:
        pass

    try:
        (
            owner_rows,
            prop_rows,
            dependents,
            id_docs,
            bills,
            payments,
            complaints,
            announcements,
        ) = await asyncio.gather(
            supa.select(
                "owner_settings",
                access_token=ctx.access_token,
                params={"order": "id.asc", "limit": "1"},
            ),
            supa.select(
                "properties",
                access_token=ctx.access_token,
                params={"order": "id.asc"},
            ),
            supa.select(
                "dependents",
                access_token=ctx.access_token,
                params={"tenant_id": f"eq.{uid}", "order": "created_at.asc"},
            ),
            supa.select(
                "id_documents",
                access_token=ctx.access_token,
                params={"tenant_id": f"eq.{uid}", "order": "created_at.desc"},
            ),
            supa.select(
                "monthly_bills",
                access_token=ctx.access_token,
                params={"tenant_id": f"eq.{uid}", "order": "billing_month.desc"},
            ),
            supa.select(
                "rent_payments",
                access_token=ctx.access_token,
                params={"tenant_id": f"eq.{uid}", "order": "created_at.desc"},
            ),
            supa.select(
                "complaints",
                access_token=ctx.access_token,
                params={"tenant_id": f"eq.{uid}", "order": "created_at.desc"},
            ),
            supa.select(
                "announcements",
                access_token=ctx.access_token,
                params={"order": "created_at.desc", "limit": "30"},
            ),
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    prop_map = {p["id"]: p for p in prop_rows}
    assigned_property = prop_map.get(ctx.profile.get("property_id"))
    owner_settings = owner_rows[0] if owner_rows else {}

    current_bill = next((b for b in bills if b.get("billing_month") == month), None)
    if not current_bill and bills:
        current_bill = bills[0]

    profile_enriched = {
        **ctx.profile,
        "property": assigned_property,
        "residing_duration": _compute_residing_duration(ctx.profile.get("residing_since")),
    }

    for doc in id_docs:
        doc["preview_url"] = f"/api/files/id-document/{doc['id']}"
    for pmt in payments:
        pmt["screenshot_url"] = f"/api/files/payment-screenshot/{pmt['id']}"

    header_oidc = request.headers.get("x-vercel-oidc-token")
    return {
        "profile": profile_enriched,
        "owner_settings": owner_settings,
        "current_month": month,
        "current_bill": current_bill,
        "bills": bills,
        "payments": payments,
        "dependents": dependents,
        "id_documents": id_docs,
        "complaints": complaints,
        "announcements": announcements,
        "integrations": settings.integration_status(header_oidc),
    }


@router.patch("/profile")
async def update_tenant_profile(
    body: TenantProfileUpdate,
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    payload: dict[str, Any] = {
        "full_name": body.full_name.strip(),
        "phone": normalize_phone(body.phone) if body.phone else None,
        "emergency_contact": (body.emergency_contact or "").strip() or None,
        "occupation": (body.occupation or "").strip() or None,
    }
    if body.residing_since and not ctx.profile.get("residing_since"):
        payload["residing_since"] = body.residing_since

    try:
        updated = await supa.update(
            "profiles",
            {"id": f"eq.{uid}"},
            payload,
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    profile = updated[0] if updated else ctx.profile
    profile["residing_duration"] = _compute_residing_duration(profile.get("residing_since"))
    return {"profile": profile}


@router.post("/profile/avatar")
async def upload_profile_avatar(
    file: UploadFile = File(...),
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    if file.content_type not in IMAGE_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Profile picture must be JPG, PNG, or WEBP.")
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Profile picture must be 5 MB or smaller.")

    uid = ctx.profile["id"]
    filename = generate_safe_filename(file.filename or "avatar.png", "png")
    storage_path = f"{uid}/{filename}"

    try:
        await supa.storage_upload(
            "avatars",
            storage_path,
            data,
            file.content_type or "image/png",
            access_token=ctx.access_token,
            upsert=True,
        )
        public_url = supa.storage_public_url("avatars", storage_path)
        updated = await supa.update(
            "profiles",
            {"id": f"eq.{uid}"},
            {"avatar_path": storage_path, "avatar_url": public_url},
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    return {"avatar_url": public_url, "profile": updated[0] if updated else None}


# --- Dependents CRUD ---

@router.post("/dependents")
async def add_dependent(
    body: DependentPayload,
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    try:
        rows = await supa.insert(
            "dependents",
            {
                "tenant_id": uid,
                "full_name": body.full_name.strip(),
                "relationship": body.relationship.strip(),
                "age": body.age,
                "phone": normalize_phone(body.phone) if body.phone else None,
                "id_number_last4": (body.id_number_last4 or "").strip() or None,
                "notes": (body.notes or "").strip() or None,
            },
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"dependent": rows[0] if isinstance(rows, list) else rows}


@router.patch("/dependents/{dep_id}")
async def update_dependent(
    dep_id: int,
    body: DependentPayload,
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        rows = await supa.update(
            "dependents",
            {"id": f"eq.{dep_id}", "tenant_id": f"eq.{ctx.profile['id']}"},
            {
                "full_name": body.full_name.strip(),
                "relationship": body.relationship.strip(),
                "age": body.age,
                "phone": normalize_phone(body.phone) if body.phone else None,
                "id_number_last4": (body.id_number_last4 or "").strip() or None,
                "notes": (body.notes or "").strip() or None,
            },
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Dependent not found.")
    return {"dependent": rows[0]}


@router.delete("/dependents/{dep_id}")
async def delete_dependent(
    dep_id: int,
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        deleted = await supa.delete(
            "dependents",
            {"id": f"eq.{dep_id}", "tenant_id": f"eq.{ctx.profile['id']}"},
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not deleted:
        raise HTTPException(status_code=404, detail="Dependent not found.")
    return {"deleted": True, "id": dep_id}


# --- Government ID Proof Documents ---

@router.post("/id-documents")
async def upload_id_document(
    document_type: str = Form(...),
    document_number_masked: str | None = Form(default=None),
    file: UploadFile = File(...),
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    if file.content_type not in ID_MIME_TYPES:
        raise HTTPException(
            status_code=400, detail="ID proof must be JPG, PNG, WEBP, or PDF."
        )
    data = await file.read()
    if len(data) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="ID proof file must be 10 MB or smaller.")

    uid = ctx.profile["id"]
    safe_name = generate_safe_filename(file.filename or "id-proof", "png")
    storage_path = f"{uid}/{safe_name}"

    try:
        await supa.storage_upload(
            "id-proofs",
            storage_path,
            data,
            file.content_type or "application/octet-stream",
            access_token=ctx.access_token,
            upsert=False,
        )
        rows = await supa.insert(
            "id_documents",
            {
                "tenant_id": uid,
                "document_type": document_type.strip(),
                "document_number_masked": (document_number_masked or "").strip() or None,
                "file_path": storage_path,
                "file_name": file.filename or safe_name,
                "mime_type": file.content_type,
                "verification_status": "pending",
            },
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    doc = rows[0] if isinstance(rows, list) else rows
    doc["preview_url"] = f"/api/files/id-document/{doc['id']}"
    return {"id_document": doc}


@router.delete("/id-documents/{doc_id}")
async def delete_id_document(
    doc_id: int,
    ctx: AuthContext = Depends(require_tenant),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    try:
        rows = await supa.select(
            "id_documents",
            access_token=ctx.access_token,
            params={"id": f"eq.{doc_id}", "tenant_id": f"eq.{uid}"},
        )
        if not rows:
            raise HTTPException(status_code=404, detail="ID proof document not found.")
        doc = rows[0]
        await supa.delete(
            "id_documents",
            {"id": f"eq.{doc_id}", "tenant_id": f"eq.{uid}"},
            access_token=ctx.access_token,
        )
        await supa.storage_delete("id-proofs", [doc["file_path"]], access_token=ctx.access_token)
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"deleted": True, "id": doc_id}


# --- AI Payment Screenshot Scan & Submission ---

@router.post("/payments/scan")
async def scan_rent_screenshot(
    request: Request,
    screenshot: UploadFile = File(...),
    bill_id: int | None = Form(default=None),
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    """Scan uploaded UPI payment screenshot with AI Vision for date, time, and amount."""
    if screenshot.content_type not in IMAGE_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Payment screenshot must be JPG, PNG, or WEBP.")
    image_bytes = await screenshot.read()
    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Screenshot must be 10 MB or smaller.")

    owner_rows = await supa.select(
        "owner_settings", access_token=ctx.access_token, params={"order": "id.asc", "limit": "1"}
    )
    expected_upi = owner_rows[0].get("upi_id") if owner_rows else None
    expected_amt = None
    if bill_id:
        bills = await supa.select(
            "monthly_bills",
            access_token=ctx.access_token,
            params={"id": f"eq.{bill_id}", "tenant_id": f"eq.{ctx.profile['id']}"},
        )
        if bills:
            expected_amt = float(bills[0].get("remaining_amount", 0) or 0)

    header_oidc = request.headers.get("x-vercel-oidc-token")
    try:
        extracted = await scan_payment_screenshot(
            settings=settings,
            image_bytes=image_bytes,
            mime_type=screenshot.content_type or "image/png",
            expected_upi_id=expected_upi,
            expected_amount=expected_amt,
            header_oidc=header_oidc,
        )
        return {"ai_scanned": True, "extracted": extracted}
    except AIServiceError as exc:
        return {
            "ai_scanned": False,
            "ai_error": exc.message,
            "extracted": {
                "is_payment_screenshot": True,
                "amount": expected_amt,
                "currency": "INR",
                "payment_date": datetime.now().strftime("%Y-%m-%d"),
                "payment_time": datetime.now().strftime("%I:%M %p"),
                "transaction_ref": None,
                "upi_app": None,
                "payer_name": ctx.profile.get("full_name") or None,
                "payee_info": expected_upi,
                "status_text": None,
                "confidence": "manual",
                "summary": "AI Gateway not configured yet; verify or enter payment fields below.",
            },
        }


@router.post("/payments/submit")
async def submit_rent_payment(
    screenshot: UploadFile = File(...),
    confirmed_amount: float = Form(...),
    confirmed_payment_date: str | None = Form(default=None),
    confirmed_payment_time: str | None = Form(default=None),
    billing_month: str | None = Form(default=None),
    bill_id: int | None = Form(default=None),
    ai_extracted_amount: float | None = Form(default=None),
    ai_payment_date: str | None = Form(default=None),
    ai_payment_time: str | None = Form(default=None),
    ai_transaction_ref: str | None = Form(default=None),
    ai_payer_name: str | None = Form(default=None),
    ai_payee_info: str | None = Form(default=None),
    ai_confidence: str | None = Form(default=None),
    ai_raw_summary: str | None = Form(default=None),
    share_email: bool = Form(default=True),
    share_whatsapp: bool = Form(default=True),
    notes: str | None = Form(default=None),
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    """Record rent payment screenshot, atomically update remaining rent balance, and share via WhatsApp + Email."""
    if confirmed_amount <= 0:
        raise HTTPException(status_code=400, detail="Payment amount must be greater than zero.")
    if screenshot.content_type not in IMAGE_MIME_TYPES:
        raise HTTPException(status_code=400, detail="Payment screenshot must be JPG, PNG, or WEBP.")

    image_bytes = await screenshot.read()
    if len(image_bytes) > 10 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="Screenshot must be 10 MB or smaller.")

    uid = ctx.profile["id"]
    target_month = (billing_month or _current_month()).strip()

    try:
        if bill_id:
            bills = await supa.select(
                "monthly_bills",
                access_token=ctx.access_token,
                params={"id": f"eq.{bill_id}", "tenant_id": f"eq.{uid}"},
            )
            bill = bills[0] if bills else None
        else:
            bill = None

        if not bill:
            bill = await supa.rpc(
                "ensure_my_monthly_bill",
                {"p_billing_month": target_month},
                access_token=ctx.access_token,
            )

        resolved_bill_id = bill["id"]
        target_month = bill["billing_month"]

        safe_name = generate_safe_filename(screenshot.filename or "payment.png", "png")
        storage_path = f"{uid}/{safe_name}"
        await supa.storage_upload(
            "payment-screenshots",
            storage_path,
            image_bytes,
            screenshot.content_type or "image/png",
            access_token=ctx.access_token,
            upsert=False,
        )

        inserted = await supa.insert(
            "rent_payments",
            {
                "bill_id": resolved_bill_id,
                "tenant_id": uid,
                "property_id": ctx.profile.get("property_id") or bill.get("property_id"),
                "screenshot_path": storage_path,
                "screenshot_name": screenshot.filename or safe_name,
                "ai_extracted_amount": ai_extracted_amount,
                "ai_payment_date": (ai_payment_date or "").strip() or None,
                "ai_payment_time": (ai_payment_time or "").strip() or None,
                "ai_transaction_ref": (ai_transaction_ref or "").strip() or None,
                "ai_payer_name": (ai_payer_name or "").strip() or None,
                "ai_payee_info": (ai_payee_info or "").strip() or None,
                "ai_confidence": (ai_confidence or "").strip() or None,
                "ai_raw_summary": (ai_raw_summary or "").strip() or None,
                "confirmed_amount": confirmed_amount,
                "confirmed_payment_date": (confirmed_payment_date or ai_payment_date or "").strip()
                or None,
                "confirmed_payment_time": (confirmed_payment_time or ai_payment_time or "").strip()
                or None,
                "status": "submitted",
                "notes": (notes or "").strip() or None,
            },
            access_token=ctx.access_token,
        )
        payment = inserted[0] if isinstance(inserted, list) else inserted

        # Fetch recalculated bill (trigger updated amount_paid, remaining_amount, status)
        updated_bills = await supa.select(
            "monthly_bills",
            access_token=ctx.access_token,
            params={"id": f"eq.{resolved_bill_id}"},
        )
        updated_bill = updated_bills[0] if updated_bills else bill
        remaining_amount = float(updated_bill.get("remaining_amount", 0) or 0)

        owner_rows, prop_rows = await asyncio.gather(
            supa.select(
                "owner_settings",
                access_token=ctx.access_token,
                params={"order": "id.asc", "limit": "1"},
            ),
            supa.select(
                "properties",
                access_token=ctx.access_token,
                params={"id": f"eq.{ctx.profile.get('property_id')}"}
                if ctx.profile.get("property_id")
                else {"limit": "0"},
            ),
        )
        owner = owner_rows[0] if owner_rows else {}
        prop_name = prop_rows[0]["name"] if prop_rows else "Assigned Residence"
        tenant_name = ctx.profile.get("full_name") or ctx.profile.get("email") or ctx.profile.get("phone") or "Tenant"

        signed_url = None
        try:
            signed_url = await supa.storage_sign_url(
                "payment-screenshots",
                storage_path,
                expires_in=3600,
                access_token=ctx.access_token,
            )
        except SupabaseError:
            pass

        email_res = None
        whatsapp_res = None
        share_updates: dict[str, Any] = {}

        if share_email:
            email_res = await share_payment_via_email(
                settings=settings,
                owner_email=owner.get("owner_email"),
                tenant_name=tenant_name,
                property_name=prop_name,
                billing_month=target_month,
                confirmed_amount=confirmed_amount,
                remaining_amount=remaining_amount,
                payment_date=payment.get("confirmed_payment_date"),
                payment_time=payment.get("confirmed_payment_time"),
                transaction_ref=payment.get("ai_transaction_ref"),
                screenshot_bytes=image_bytes,
                screenshot_filename=screenshot.filename or safe_name,
                screenshot_mime=screenshot.content_type or "image/png",
                screenshot_signed_url=signed_url,
            )
            share_updates["shared_via_email"] = bool(email_res.get("delivered"))
            share_updates["email_share_status"] = email_res.get("status")

        if share_whatsapp:
            whatsapp_res = await share_payment_via_whatsapp(
                settings=settings,
                owner_whatsapp=owner.get("whatsapp_number") or owner.get("upi_phone") or owner.get("owner_phone"),
                tenant_name=tenant_name,
                property_name=prop_name,
                billing_month=target_month,
                confirmed_amount=confirmed_amount,
                remaining_amount=remaining_amount,
                payment_date=payment.get("confirmed_payment_date"),
                payment_time=payment.get("confirmed_payment_time"),
                transaction_ref=payment.get("ai_transaction_ref"),
                screenshot_signed_url=signed_url,
            )
            share_updates["shared_via_whatsapp"] = bool(whatsapp_res.get("delivered"))
            share_updates["whatsapp_share_status"] = whatsapp_res.get("status")

        if share_updates:
            upd_pmts = await supa.update(
                "rent_payments",
                {"id": f"eq.{payment['id']}"},
                share_updates,
                access_token=ctx.access_token,
            )
            if upd_pmts:
                payment = upd_pmts[0]

    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    payment["screenshot_url"] = f"/api/files/payment-screenshot/{payment['id']}"
    return {
        "payment": payment,
        "updated_bill": updated_bill,
        "remaining_amount": remaining_amount,
        "email_share": email_res,
        "whatsapp_share": whatsapp_res,
    }


@router.post("/payments/{payment_id}/share")
async def reshare_payment(
    payment_id: int,
    channel: str = Form(default="both"),
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    rows = await supa.select(
        "rent_payments",
        access_token=ctx.access_token,
        params={"id": f"eq.{payment_id}", "tenant_id": f"eq.{uid}"},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Payment record not found.")
    payment = rows[0]

    bills = (
        await supa.select(
            "monthly_bills",
            access_token=ctx.access_token,
            params={"id": f"eq.{payment['bill_id']}"},
        )
        if payment.get("bill_id")
        else []
    )
    bill = bills[0] if bills else {}
    owner_rows = await supa.select(
        "owner_settings", access_token=ctx.access_token, params={"order": "id.asc", "limit": "1"}
    )
    owner = owner_rows[0] if owner_rows else {}
    prop_rows = (
        await supa.select(
            "properties",
            access_token=ctx.access_token,
            params={"id": f"eq.{payment['property_id']}"},
        )
        if payment.get("property_id")
        else []
    )
    prop_name = prop_rows[0]["name"] if prop_rows else "Assigned Residence"
    tenant_name = ctx.profile.get("full_name") or ctx.profile.get("email") or "Tenant"

    image_bytes, mime_type = await supa.storage_download(
        "payment-screenshots", payment["screenshot_path"], access_token=ctx.access_token
    )
    signed_url = await supa.storage_sign_url(
        "payment-screenshots", payment["screenshot_path"], expires_in=3600, access_token=ctx.access_token
    )

    email_res = None
    whatsapp_res = None
    updates: dict[str, Any] = {}
    if channel in ("email", "both"):
        email_res = await share_payment_via_email(
            settings=settings,
            owner_email=owner.get("owner_email"),
            tenant_name=tenant_name,
            property_name=prop_name,
            billing_month=bill.get("billing_month", _current_month()),
            confirmed_amount=float(payment["confirmed_amount"]),
            remaining_amount=float(bill.get("remaining_amount", 0) or 0),
            payment_date=payment.get("confirmed_payment_date"),
            payment_time=payment.get("confirmed_payment_time"),
            transaction_ref=payment.get("ai_transaction_ref"),
            screenshot_bytes=image_bytes,
            screenshot_filename=payment.get("screenshot_name") or "payment.png",
            screenshot_mime=mime_type,
            screenshot_signed_url=signed_url,
        )
        updates["shared_via_email"] = bool(email_res.get("delivered")) or payment.get("shared_via_email", False)
        updates["email_share_status"] = email_res.get("status")

    if channel in ("whatsapp", "both"):
        whatsapp_res = await share_payment_via_whatsapp(
            settings=settings,
            owner_whatsapp=owner.get("whatsapp_number") or owner.get("upi_phone") or owner.get("owner_phone"),
            tenant_name=tenant_name,
            property_name=prop_name,
            billing_month=bill.get("billing_month", _current_month()),
            confirmed_amount=float(payment["confirmed_amount"]),
            remaining_amount=float(bill.get("remaining_amount", 0) or 0),
            payment_date=payment.get("confirmed_payment_date"),
            payment_time=payment.get("confirmed_payment_time"),
            transaction_ref=payment.get("ai_transaction_ref"),
            screenshot_signed_url=signed_url,
        )
        updates["shared_via_whatsapp"] = bool(whatsapp_res.get("delivered")) or payment.get("shared_via_whatsapp", False)
        updates["whatsapp_share_status"] = whatsapp_res.get("status")

    if updates:
        await supa.update(
            "rent_payments",
            {"id": f"eq.{payment_id}"},
            updates,
            access_token=ctx.access_token,
        )

    return {"email_share": email_res, "whatsapp_share": whatsapp_res}


# --- Complaints ---

@router.post("/complaints")
async def create_complaint(
    body: ComplaintCreate,
    request: Request,
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    header_oidc = request.headers.get("x-vercel-oidc-token")
    ai_sum = None
    try:
        res = await summarize_text_item(
            settings=settings,
            item_type="tenant complaint",
            title=body.title,
            body=body.description,
            context=f"Category: {body.category}, Priority: {body.priority}",
            header_oidc=header_oidc,
        )
        ai_sum = res.get("summary")
    except AIServiceError:
        ai_sum = None

    try:
        rows = await supa.insert(
            "complaints",
            {
                "tenant_id": uid,
                "property_id": ctx.profile.get("property_id"),
                "title": body.title.strip(),
                "category": body.category.strip(),
                "priority": body.priority,
                "description": body.description.strip(),
                "status": "open",
                "ai_summary": ai_sum,
            },
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    return {"complaint": rows[0] if isinstance(rows, list) else rows}


# --- AI Summarisation ---

@router.post("/ai-summary")
async def tenant_ai_summary(
    body: AISummaryRequest,
    request: Request,
    ctx: AuthContext = Depends(require_tenant),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    uid = ctx.profile["id"]
    header_oidc = request.headers.get("x-vercel-oidc-token")

    if body.item_type == "announcement" and body.item_id:
        rows = await supa.select(
            "announcements",
            access_token=ctx.access_token,
            params={"id": f"eq.{body.item_id}"},
        )
        if not rows:
            raise HTTPException(status_code=404, detail="Announcement not found.")
        item = rows[0]
        try:
            return await summarize_text_item(
                settings=settings,
                item_type="landlord announcement",
                title=item["title"],
                body=item["body"],
                context=f"Scope: {item['scope']}, Priority: {item['priority']}",
                header_oidc=header_oidc,
            )
        except AIServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    bills, complaints, announcements = await asyncio.gather(
        supa.select(
            "monthly_bills",
            access_token=ctx.access_token,
            params={"tenant_id": f"eq.{uid}", "order": "billing_month.desc", "limit": "6"},
        ),
        supa.select(
            "complaints",
            access_token=ctx.access_token,
            params={"tenant_id": f"eq.{uid}", "order": "created_at.desc", "limit": "10"},
        ),
        supa.select(
            "announcements",
            access_token=ctx.access_token,
            params={"order": "created_at.desc", "limit": "10"},
        ),
    )

    payload = {
        "tenant": {
            "name": ctx.profile.get("full_name"),
            "residing_since": ctx.profile.get("residing_since"),
        },
        "current_bill": bills[0] if bills else None,
        "recent_bills": bills,
        "open_complaints": [c for c in complaints if c.get("status") in ("open", "in_progress")],
        "all_complaints": complaints,
        "announcements": announcements,
    }
    try:
        return await summarize_workspace(
            settings=settings,
            role="tenant",
            payload=payload,
            focus_prompt=body.focus_prompt,
            header_oidc=header_oidc,
        )
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
