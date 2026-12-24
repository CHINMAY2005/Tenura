"""Dynamic UPI QR code generation service."""

from __future__ import annotations

import io
from urllib.parse import quote

import qrcode
from qrcode.image.pil import PilImage


def build_upi_uri(
    *,
    upi_id: str,
    account_name: str,
    amount: float | None = None,
    note: str = "Monthly Rent",
) -> str:
    """Build an NPCI-compatible UPI deep-link URI."""
    params = [
        f"pa={quote(upi_id.strip())}",
        f"pn={quote((account_name or 'Property Owner').strip())}",
        "cu=INR",
        f"tn={quote(note[:60])}",
    ]
    if amount is not None and amount > 0:
        params.append(f"am={amount:.2f}")
    return f"upi://pay?{'&'.join(params)}"


def render_upi_qr_png(
    *,
    upi_id: str,
    account_name: str,
    amount: float | None = None,
    note: str = "Monthly Rent",
) -> bytes:
    """Render a crisp high-contrast PNG QR code for the owner's UPI URI."""
    uri = build_upi_uri(
        upi_id=upi_id,
        account_name=account_name,
        amount=amount,
        note=note,
    )
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_M,
        box_size=9,
        border=3,
    )
    qr.add_data(uri)
    qr.make(fit=True)
    img: PilImage = qr.make_image(fill_color="#14241E", back_color="#FFFFFF")
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()
