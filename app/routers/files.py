"""Authenticated file proxy for private Storage assets and dynamic UPI QR generation."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query
from fastapi.responses import Response

from app.dependencies import AuthContext, get_current_auth, get_supabase
from app.services.qr_service import build_upi_uri, render_upi_qr_png
from app.services.supabase_rest import SupabaseClient, SupabaseError

router = APIRouter(prefix="/api/files", tags=["files"])


@router.get("/upi-qr")
async def get_dynamic_upi_qr(
    amount: float | None = Query(default=None, ge=0),
    month: str | None = Query(default=None, max_length=20),
    ctx: AuthContext = Depends(get_current_auth),
    supa: SupabaseClient = Depends(get_supabase),
) -> Response:
    """Return a crisp scannable UPI QR code PNG using the owner's configured UPI ID."""
    rows = await supa.select(
        "owner_settings",
        access_token=ctx.access_token,
        params={"order": "id.asc", "limit": "1"},
    )
    if not rows:
        raise HTTPException(status_code=404, detail="Owner payment details not configured yet.")

    owner = rows[0]
    upi_id = (owner.get("upi_id") or "").strip()
    if not upi_id:
        raise HTTPException(status_code=404, detail="Owner UPI ID is not configured yet.")

    note = f"Rent {month}" if month else "Monthly Rent"
    png_bytes = render_upi_qr_png(
        upi_id=upi_id,
        account_name=owner.get("bank_account_name") or owner.get("owner_name") or "Property Owner",
        amount=amount if amount and amount > 0 else None,
        note=note,
    )
    return Response(
        content=png_bytes,
        media_type="image/png",
        headers={
            "Cache-Control": "no-store",
            "X-UPI-URI": build_upi_uri(
                upi_id=upi_id,
                account_name=owner.get("bank_account_name") or owner.get("owner_name") or "Owner",
                amount=amount if amount and amount > 0 else None,
                note=note,
            ),
        },
    )


@router.get("/id-document/{doc_id}")
async def download_id_document(
    doc_id: int,
    ctx: AuthContext = Depends(get_current_auth),
    supa: SupabaseClient = Depends(get_supabase),
) -> Response:
    """Stream an encrypted/private ID proof document for the owning tenant or property owner."""
    try:
        rows = await supa.select(
            "id_documents",
            access_token=ctx.access_token,
            params={"id": f"eq.{doc_id}", "select": "*"},
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not rows:
        raise HTTPException(status_code=404, detail="ID document not found or access denied.")

    doc = rows[0]
    try:
        data, content_type = await supa.storage_download(
            "id-proofs", doc["file_path"], access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    filename = doc.get("file_name") or "id-document"
    return Response(
        content=data,
        media_type=doc.get("mime_type") or content_type,
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )


@router.get("/payment-screenshot/{payment_id}")
async def download_payment_screenshot(
    payment_id: int,
    ctx: AuthContext = Depends(get_current_auth),
    supa: SupabaseClient = Depends(get_supabase),
) -> Response:
    """Stream a private payment screenshot image for the paying tenant or property owner."""
    try:
        rows = await supa.select(
            "rent_payments",
            access_token=ctx.access_token,
            params={"id": f"eq.{payment_id}", "select": "*"},
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    if not rows:
        raise HTTPException(status_code=404, detail="Payment screenshot not found or access denied.")

    payment = rows[0]
    try:
        data, content_type = await supa.storage_download(
            "payment-screenshots", payment["screenshot_path"], access_token=ctx.access_token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    filename = payment.get("screenshot_name") or "payment-screenshot.png"
    return Response(
        content=data,
        media_type=content_type,
        headers={"Content-Disposition": f'inline; filename="{filename}"'},
    )
