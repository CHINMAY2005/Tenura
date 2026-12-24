"""Owner dashboard API routes: houses, tenants, rent billing, payments, ID verification, complaints, announcements, AI digest."""

from __future__ import annotations

import asyncio
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, Depends, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, Field

from app.config import Settings, get_settings, normalize_phone
from app.dependencies import AuthContext, get_supabase, require_owner
from app.services.ai_service import AIServiceError, summarize_text_item, summarize_workspace
from app.services.share_service import test_whatsapp_cloud_delivery
from app.services.supabase_rest import (
    SupabaseClient,
    SupabaseError,
    generate_safe_filename,
)

router = APIRouter(prefix="/api/owner", tags=["owner"])

IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp"}


def _current_month() -> str:
    return datetime.now().strftime("%Y-%m")


class OwnerSettingsUpdate(BaseModel):
    owner_name: str = Field(..., min_length=1, max_length=120)
    owner_email: str | None = Field(default=None, max_length=160)
    owner_phone: str | None = Field(default=None, max_length=32)
    whatsapp_number: str | None = Field(default=None, max_length=32)
    upi_id: str | None = Field(default=None, max_length=120)
    upi_phone: str | None = Field(default=None, max_length=32)
    bank_account_name: str | None = Field(default=None, max_length=120)


class PropertyPayload(BaseModel):
    name: str = Field(..., min_length=1, max_length=120)
    address: str = Field(..., min_length=2, max_length=260)
    unit_number: str | None = Field(default=None, max_length=60)
    house_type: str = Field(default="House", max_length=60)
    default_base_rent: float = Field(default=0, ge=0)
    notes: str | None = Field(default=None, max_length=400)
    is_active: bool = True


class TenantInvitationCreate(BaseModel):
    email: str | None = Field(default=None, max_length=160)
    phone: str | None = Field(default=None, max_length=32)
    full_name: str | None = Field(default=None, max_length=120)
    property_id: int | None = None
    residing_since: str | None = None
    base_rent: float = Field(default=0, ge=0)
    notes: str | None = Field(default=None, max_length=300)


class TenantAssignmentUpdate(BaseModel):
    full_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=32)
    property_id: int | None = None
    residing_since: str | None = None
    is_active: bool | None = None


class MonthlyBillUpsert(BaseModel):
    tenant_id: str
    property_id: int | None = None
    billing_month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    base_rent: float = Field(..., ge=0)
    electricity_bill: float = Field(default=0, ge=0)
    water_bill: float = Field(default=0, ge=0)
    other_charges: float = Field(default=0, ge=0)
    due_date: str | None = None
    notes: str | None = Field(default=None, max_length=400)


class GenerateMonthBillsRequest(BaseModel):
    billing_month: str = Field(..., pattern=r"^\d{4}-\d{2}$")
    due_day: int = Field(default=5, ge=1, le=28)


class PaymentReviewUpdate(BaseModel):
    status: str = Field(..., pattern="^(submitted|verified|flagged)$")
    notes: str | None = Field(default=None, max_length=400)


class IdDocumentReviewUpdate(BaseModel):
    verification_status: str = Field(..., pattern="^(pending|verified|rejected)$")
    reviewer_notes: str | None = Field(default=None, max_length=300)


class ComplaintUpdate(BaseModel):
    status: str = Field(..., pattern="^(open|in_progress|resolved|closed)$")
    owner_response: str | None = Field(default=None, max_length=2000)


class AnnouncementCreate(BaseModel):
    scope: str = Field(..., pattern="^(broadcast|property|individual)$")
    target_tenant_id: str | None = None
    target_property_id: int | None = None
    title: str = Field(..., min_length=2, max_length=160)
    body: str = Field(..., min_length=3, max_length=3000)
    priority: str = Field(default="normal", pattern="^(normal|important|urgent)$")


class OwnerAISummaryRequest(BaseModel):
    focus_prompt: str | None = Field(default=None, max_length=300)
    item_type: str | None = None
    item_id: int | None = None


@router.get("/dashboard")
async def get_owner_dashboard(
    request: Request,
    month: str | None = None,
    ctx: AuthContext = Depends(require_owner),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    target_month = month or _current_month()
    try:
        (
            owner_rows,
            properties,
            profiles,
            invitations,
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
                "profiles",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
            supa.select(
                "tenant_invitations",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
            supa.select(
                "dependents",
                access_token=ctx.access_token,
                params={"order": "created_at.asc"},
            ),
            supa.select(
                "id_documents",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
            supa.select(
                "monthly_bills",
                access_token=ctx.access_token,
                params={"order": "billing_month.desc,id.desc"},
            ),
            supa.select(
                "rent_payments",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
            supa.select(
                "complaints",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
            supa.select(
                "announcements",
                access_token=ctx.access_token,
                params={"order": "created_at.desc"},
            ),
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    tenants = [p for p in profiles if p.get("role") == "tenant"]
    prop_map = {p["id"]: p for p in properties}
    tenant_map = {t["id"]: t for t in tenants}

    deps_by_tenant: dict[str, list[dict[str, Any]]] = {}
    for d in dependents:
        deps_by_tenant.setdefault(d["tenant_id"], []).append(d)

    docs_by_tenant: dict[str, list[dict[str, Any]]] = {}
    for doc in id_docs:
        doc["preview_url"] = f"/api/files/id-document/{doc['id']}"
        t = tenant_map.get(doc["tenant_id"], {})
        doc["tenant_name"] = t.get("full_name") or t.get("email") or t.get("phone") or "Tenant"
        docs_by_tenant.setdefault(doc["tenant_id"], []).append(doc)

    for pmt in payments:
        pmt["screenshot_url"] = f"/api/files/payment-screenshot/{pmt['id']}"
        t = tenant_map.get(pmt["tenant_id"], {})
        pmt["tenant_name"] = t.get("full_name") or t.get("email") or t.get("phone") or "Tenant"
        pmt["property_name"] = prop_map.get(pmt.get("property_id"), {}).get("name", "Unassigned")

    for bill in bills:
        t = tenant_map.get(bill["tenant_id"], {})
        bill["tenant_name"] = t.get("full_name") or t.get("email") or t.get("phone") or "Tenant"
        bill["property_name"] = prop_map.get(bill.get("property_id"), {}).get("name", "Unassigned")

    for comp in complaints:
        t = tenant_map.get(comp["tenant_id"], {})
        comp["tenant_name"] = t.get("full_name") or t.get("email") or t.get("phone") or "Tenant"
        comp["property_name"] = prop_map.get(comp.get("property_id"), {}).get("name", "Unassigned")

    for t in tenants:
        t["property"] = prop_map.get(t.get("property_id"))
        t["dependents_count"] = len(deps_by_tenant.get(t["id"], []))
        t["dependents"] = deps_by_tenant.get(t["id"], [])
        t["id_documents_count"] = len(docs_by_tenant.get(t["id"], []))

    month_bills = [b for b in bills if b.get("billing_month") == target_month]
    stats = {
        "total_properties": len(properties),
        "total_tenants": len(tenants),
        "pending_invitations": len([i for i in invitations if not i.get("claimed_by")]),
        "total_billed": round(sum(float(b.get("total_due", 0) or 0) for b in month_bills), 2),
        "total_collected": round(sum(float(b.get("amount_paid", 0) or 0) for b in month_bills), 2),
        "total_remaining": round(sum(float(b.get("remaining_amount", 0) or 0) for b in month_bills), 2),
        "open_complaints": len([c for c in complaints if c.get("status") in ("open", "in_progress")]),
        "pending_id_docs": len([d for d in id_docs if d.get("verification_status") == "pending"]),
        "submitted_payments": len([p for p in payments if p.get("status") == "submitted"]),
    }

    header_oidc = request.headers.get("x-vercel-oidc-token")
    return {
        "owner_profile": ctx.profile,
        "owner_settings": owner_rows[0] if owner_rows else {},
        "current_month": target_month,
        "stats": stats,
        "properties": properties,
        "tenants": tenants,
        "invitations": invitations,
        "bills": bills,
        "payments": payments,
        "id_documents": id_docs,
        "complaints": complaints,
        "announcements": announcements,
        "integrations": settings.integration_status(header_oidc),
    }


@router.put("/settings")
async def update_owner_settings(
    body: OwnerSettingsUpdate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    rows = await supa.select(
        "owner_settings",
        access_token=ctx.access_token,
        params={"order": "id.asc", "limit": "1"},
    )
    payload = {
        "owner_user_id": ctx.profile["id"],
        "owner_name": body.owner_name.strip(),
        "owner_email": (body.owner_email or "").strip().lower() or None,
        "owner_phone": normalize_phone(body.owner_phone) if body.owner_phone else None,
        "whatsapp_number": normalize_phone(body.whatsapp_number) if body.whatsapp_number else None,
        "upi_id": (body.upi_id or "").strip() or None,
        "upi_phone": (body.upi_phone or "").strip() or None,
        "bank_account_name": (body.bank_account_name or "").strip() or None,
    }
    try:
        if rows:
            updated = await supa.update(
                "owner_settings",
                {"id": f"eq.{rows[0]['id']}"},
                payload,
                access_token=ctx.access_token,
            )
            return {"owner_settings": updated[0]}
        inserted = await supa.insert("owner_settings", payload, access_token=ctx.access_token)
        return {"owner_settings": inserted[0] if isinstance(inserted, list) else inserted}
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.post("/settings/test-whatsapp")
async def test_owner_whatsapp(
    ctx: AuthContext = Depends(require_owner),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    rows = await supa.select(
        "owner_settings",
        access_token=ctx.access_token,
        params={"order": "id.asc", "limit": "1"},
    )
    owner_wa = rows[0].get("whatsapp_number") if rows else None
    return await test_whatsapp_cloud_delivery(settings=settings, owner_whatsapp=owner_wa)


@router.post("/settings/qr")
async def upload_owner_qr(
    file: UploadFile = File(...),
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    if file.content_type not in IMAGE_MIME_TYPES:
        raise HTTPException(status_code=400, detail="QR image must be JPG, PNG, or WEBP.")
    data = await file.read()
    if len(data) > 5 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="QR image must be 5 MB or smaller.")

    safe_name = generate_safe_filename(file.filename or "bank-qr.png", "png")
    storage_path = f"qr/{safe_name}"
    try:
        await supa.storage_upload(
            "owner-assets",
            storage_path,
            data,
            file.content_type or "image/png",
            access_token=ctx.access_token,
            upsert=True,
        )
        public_url = supa.storage_public_url("owner-assets", storage_path)
        rows = await supa.select(
            "owner_settings",
            access_token=ctx.access_token,
            params={"order": "id.asc", "limit": "1"},
        )
        if rows:
            updated = await supa.update(
                "owner_settings",
                {"id": f"eq.{rows[0]['id']}"},
                {"qr_code_path": storage_path, "qr_code_url": public_url},
                access_token=ctx.access_token,
            )
            return {"owner_settings": updated[0], "qr_code_url": public_url}
        inserted = await supa.insert(
            "owner_settings",
            {
                "owner_user_id": ctx.profile["id"],
                "qr_code_path": storage_path,
                "qr_code_url": public_url,
            },
            access_token=ctx.access_token,
        )
        return {
            "owner_settings": inserted[0] if isinstance(inserted, list) else inserted,
            "qr_code_url": public_url,
        }
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


# --- Properties ---

@router.post("/properties")
async def create_property(
    body: PropertyPayload,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        rows = await supa.insert("properties", body.model_dump(), access_token=ctx.access_token)
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"property": rows[0] if isinstance(rows, list) else rows}


@router.patch("/properties/{prop_id}")
async def update_property(
    prop_id: int,
    body: PropertyPayload,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        rows = await supa.update(
            "properties",
            {"id": f"eq.{prop_id}"},
            body.model_dump(),
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Property not found.")
    return {"property": rows[0]}


@router.delete("/properties/{prop_id}")
async def delete_property(
    prop_id: int,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        await supa.delete(
            "properties", {"id": f"eq.{prop_id}"}, access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"deleted": True, "id": prop_id}


# --- Tenant Management & Pre-Assignment Invitations ---

@router.post("/invitations")
async def create_tenant_invitation(
    body: TenantInvitationCreate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    if not body.email and not body.phone:
        raise HTTPException(status_code=400, detail="Provide tenant email or phone number.")
    payload = {
        "email": body.email.strip().lower() if body.email else None,
        "phone": normalize_phone(body.phone) if body.phone else None,
        "full_name": (body.full_name or "").strip() or None,
        "property_id": body.property_id,
        "residing_since": body.residing_since or None,
        "base_rent": body.base_rent,
        "notes": (body.notes or "").strip() or None,
    }
    try:
        rows = await supa.insert(
            "tenant_invitations", payload, access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"invitation": rows[0] if isinstance(rows, list) else rows}


@router.delete("/invitations/{inv_id}")
async def delete_invitation(
    inv_id: int,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        await supa.delete(
            "tenant_invitations", {"id": f"eq.{inv_id}"}, access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"deleted": True, "id": inv_id}


@router.patch("/tenants/{tenant_id}")
async def update_tenant_assignment(
    tenant_id: str,
    body: TenantAssignmentUpdate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    updates = {k: v for k, v in body.model_dump().items() if v is not None}
    if "phone" in updates and updates["phone"]:
        updates["phone"] = normalize_phone(updates["phone"])
    if "residing_since" in body.model_fields_set:
        updates["residing_since"] = body.residing_since or None
    if "property_id" in body.model_fields_set:
        updates["property_id"] = body.property_id

    try:
        rows = await supa.update(
            "profiles",
            {"id": f"eq.{tenant_id}", "role": "eq.tenant"},
            updates,
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Tenant not found.")
    return {"tenant": rows[0]}


# --- Monthly Bills (Base Rent, Electricity, Water) ---

@router.post("/bills")
async def upsert_monthly_bill(
    body: MonthlyBillUpsert,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    prop_id = body.property_id
    if prop_id is None:
        t_rows = await supa.select(
            "profiles",
            access_token=ctx.access_token,
            params={"id": f"eq.{body.tenant_id}", "select": "property_id"},
        )
        if t_rows:
            prop_id = t_rows[0].get("property_id")

    payload = {
        "tenant_id": body.tenant_id,
        "property_id": prop_id,
        "billing_month": body.billing_month,
        "base_rent": body.base_rent,
        "electricity_bill": body.electricity_bill,
        "water_bill": body.water_bill,
        "other_charges": body.other_charges,
        "due_date": body.due_date or None,
        "notes": (body.notes or "").strip() or None,
    }
    try:
        rows = await supa.insert(
            "monthly_bills",
            payload,
            access_token=ctx.access_token,
            upsert=True,
            on_conflict="tenant_id,billing_month",
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"bill": rows[0] if isinstance(rows, list) else rows}


@router.patch("/bills/{bill_id}")
async def patch_monthly_bill(
    bill_id: int,
    body: MonthlyBillUpsert,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    payload = {
        "base_rent": body.base_rent,
        "electricity_bill": body.electricity_bill,
        "water_bill": body.water_bill,
        "other_charges": body.other_charges,
        "due_date": body.due_date or None,
        "notes": (body.notes or "").strip() or None,
    }
    try:
        rows = await supa.update(
            "monthly_bills",
            {"id": f"eq.{bill_id}"},
            payload,
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Bill not found.")
    return {"bill": rows[0]}


@router.post("/bills/generate-month")
async def generate_month_bills(
    body: GenerateMonthBillsRequest,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    """Create missing monthly_bills rows for all active tenants using their house default_base_rent."""
    tenants, props, existing_bills = await asyncio.gather(
        supa.select(
            "profiles",
            access_token=ctx.access_token,
            params={"role": "eq.tenant", "is_active": "eq.true"},
        ),
        supa.select("properties", access_token=ctx.access_token),
        supa.select(
            "monthly_bills",
            access_token=ctx.access_token,
            params={"billing_month": f"eq.{body.billing_month}"},
        ),
    )
    prop_map = {p["id"]: p for p in props}
    existing_tids = {b["tenant_id"] for b in existing_bills}
    due_date = f"{body.billing_month}-{body.due_day:02d}"

    to_create = []
    for t in tenants:
        if t["id"] in existing_tids:
            continue
        prop = prop_map.get(t.get("property_id"))
        base_rent = float(prop.get("default_base_rent", 0)) if prop else 0.0
        to_create.append(
            {
                "tenant_id": t["id"],
                "property_id": t.get("property_id"),
                "billing_month": body.billing_month,
                "base_rent": base_rent,
                "due_date": due_date,
            }
        )

    if not to_create:
        return {"created_count": 0, "bills": []}

    created = await supa.insert("monthly_bills", to_create, access_token=ctx.access_token)
    return {"created_count": len(created), "bills": created}


# --- Payments & ID Document Verification ---

@router.patch("/payments/{payment_id}")
async def review_payment(
    payment_id: int,
    body: PaymentReviewUpdate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    payload: dict[str, Any] = {"status": body.status}
    if body.notes is not None:
        payload["notes"] = body.notes.strip() or None
    try:
        rows = await supa.update(
            "rent_payments",
            {"id": f"eq.{payment_id}"},
            payload,
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Payment not found.")
    return {"payment": rows[0]}


@router.patch("/id-documents/{doc_id}")
async def review_id_document(
    doc_id: int,
    body: IdDocumentReviewUpdate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        rows = await supa.update(
            "id_documents",
            {"id": f"eq.{doc_id}"},
            {
                "verification_status": body.verification_status,
                "reviewer_notes": (body.reviewer_notes or "").strip() or None,
            },
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="ID proof document not found.")
    return {"id_document": rows[0]}


# --- Complaints ---

@router.patch("/complaints/{complaint_id}")
async def update_complaint(
    complaint_id: int,
    body: ComplaintUpdate,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "status": body.status,
        "owner_response": (body.owner_response or "").strip() or None,
        "resolved_at": (
            datetime.now(timezone.utc).isoformat()
            if body.status in ("resolved", "closed")
            else None
        ),
    }
    try:
        rows = await supa.update(
            "complaints",
            {"id": f"eq.{complaint_id}"},
            payload,
            access_token=ctx.access_token,
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    if not rows:
        raise HTTPException(status_code=404, detail="Complaint not found.")
    return {"complaint": rows[0]}


# --- Broadcast & Individual Announcements ---

@router.post("/announcements")
async def create_announcement(
    body: AnnouncementCreate,
    request: Request,
    ctx: AuthContext = Depends(require_owner),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    if body.scope == "individual" and not body.target_tenant_id:
        raise HTTPException(
            status_code=400, detail="Select a specific tenant for an individual announcement."
        )
    if body.scope == "property" and not body.target_property_id:
        raise HTTPException(
            status_code=400, detail="Select a house/property for a property announcement."
        )

    header_oidc = request.headers.get("x-vercel-oidc-token")
    ai_sum = None
    try:
        res = await summarize_text_item(
            settings=settings,
            item_type="owner announcement",
            title=body.title,
            body=body.body,
            context=f"Scope: {body.scope}, Priority: {body.priority}",
            header_oidc=header_oidc,
        )
        ai_sum = res.get("summary")
    except AIServiceError:
        ai_sum = None

    payload = {
        "author_id": ctx.profile["id"],
        "scope": body.scope,
        "target_tenant_id": body.target_tenant_id if body.scope == "individual" else None,
        "target_property_id": body.target_property_id if body.scope == "property" else None,
        "title": body.title.strip(),
        "body": body.body.strip(),
        "priority": body.priority,
        "ai_summary": ai_sum,
    }
    try:
        rows = await supa.insert("announcements", payload, access_token=ctx.access_token)
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"announcement": rows[0] if isinstance(rows, list) else rows}


@router.delete("/announcements/{ann_id}")
async def delete_announcement(
    ann_id: int,
    ctx: AuthContext = Depends(require_owner),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    try:
        await supa.delete(
            "announcements", {"id": f"eq.{ann_id}"}, access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {"deleted": True, "id": ann_id}


# --- AI Summarisation ---

@router.post("/ai-summary")
async def owner_ai_summary(
    body: OwnerAISummaryRequest,
    request: Request,
    ctx: AuthContext = Depends(require_owner),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict[str, Any]:
    header_oidc = request.headers.get("x-vercel-oidc-token")

    if body.item_type == "complaint" and body.item_id:
        rows = await supa.select(
            "complaints", access_token=ctx.access_token, params={"id": f"eq.{body.item_id}"}
        )
        if not rows:
            raise HTTPException(status_code=404, detail="Complaint not found.")
        comp = rows[0]
        try:
            res = await summarize_text_item(
                settings=settings,
                item_type="tenant complaint",
                title=comp["title"],
                body=comp["description"],
                context=f"Category: {comp['category']}, Priority: {comp['priority']}, Status: {comp['status']}",
                header_oidc=header_oidc,
            )
            await supa.update(
                "complaints",
                {"id": f"eq.{body.item_id}"},
                {"ai_summary": res.get("summary")},
                access_token=ctx.access_token,
            )
            return res
        except AIServiceError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    properties, profiles, bills, payments, complaints, id_docs = await asyncio.gather(
        supa.select("properties", access_token=ctx.access_token),
        supa.select("profiles", access_token=ctx.access_token, params={"role": "eq.tenant"}),
        supa.select("monthly_bills", access_token=ctx.access_token, params={"order": "billing_month.desc", "limit": "50"}),
        supa.select("rent_payments", access_token=ctx.access_token, params={"order": "created_at.desc", "limit": "20"}),
        supa.select("complaints", access_token=ctx.access_token, params={"order": "created_at.desc", "limit": "30"}),
        supa.select("id_documents", access_token=ctx.access_token),
    )

    tenant_map = {t["id"]: t for t in profiles}
    prop_map = {p["id"]: p for p in properties}
    month = _current_month()
    month_bills = [b for b in bills if b.get("billing_month") == month]
    unpaid_bills = [
        {
            "tenant_name": tenant_map.get(b["tenant_id"], {}).get("full_name") or "Tenant",
            "property_name": prop_map.get(b.get("property_id"), {}).get("name", "Unassigned"),
            "billing_month": b["billing_month"],
            "total_due": b["total_due"],
            "remaining_amount": b["remaining_amount"],
            "status": b["status"],
        }
        for b in bills
        if float(b.get("remaining_amount", 0) or 0) > 0
    ]
    open_complaints = [
        {
            "title": c["title"],
            "category": c["category"],
            "priority": c["priority"],
            "status": c["status"],
            "description": c["description"][:240],
            "property_name": prop_map.get(c.get("property_id"), {}).get("name", "Unassigned"),
        }
        for c in complaints
        if c.get("status") in ("open", "in_progress")
    ]

    payload = {
        "billing_month": month,
        "stats": {
            "total_properties": len(properties),
            "total_tenants": len(profiles),
            "total_billed": round(sum(float(b.get("total_due", 0) or 0) for b in month_bills), 2),
            "total_collected": round(sum(float(b.get("amount_paid", 0) or 0) for b in month_bills), 2),
            "total_remaining": round(sum(float(b.get("remaining_amount", 0) or 0) for b in month_bills), 2),
            "pending_id_docs": len([d for d in id_docs if d.get("verification_status") == "pending"]),
            "submitted_payments": len([p for p in payments if p.get("status") == "submitted"]),
        },
        "unpaid_bills": unpaid_bills[:15],
        "open_complaints": open_complaints[:15],
        "recent_payments": [
            {
                "amount": p["confirmed_amount"],
                "date": p.get("confirmed_payment_date"),
                "status": p["status"],
            }
            for p in payments[:10]
        ],
    }

    try:
        return await summarize_workspace(
            settings=settings,
            role="owner",
            payload=payload,
            focus_prompt=body.focus_prompt,
            header_oidc=header_oidc,
        )
    except AIServiceError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
