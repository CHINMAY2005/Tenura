"""Unit tests for QR generation, phone normalization, OTP HMAC tokens, AI parsing, and sharing links."""

from __future__ import annotations

import json
import pytest

from app.config import Settings, normalize_phone
from app.services.ai_service import (
    AIServiceError,
    _extract_json_block,
    scan_payment_screenshot,
    summarize_workspace,
)
from app.services.otp_service import OTPError, _create_challenge_token, _verify_challenge_token
from app.services.qr_service import build_upi_uri, render_upi_qr_png
from app.services.share_service import (
    build_mailto_deeplink,
    build_share_caption,
    build_whatsapp_deeplink,
)


def test_normalize_phone():
    assert normalize_phone("9876543210") == "+919876543210"
    assert normalize_phone("+91 98765 43210") == "+919876543210"
    assert normalize_phone("+1 (415) 555-0199") == "+14155550199"
    assert normalize_phone("") == ""


def test_upi_qr_generation_returns_valid_png():
    uri = build_upi_uri(
        upi_id="owner@upi", account_name="Tenura Owner", amount=15250.5, note="Rent 2026-12"
    )
    assert uri.startswith("upi://pay?")
    assert "pa=owner%40upi" in uri
    assert "am=15250.50" in uri

    png = render_upi_qr_png(upi_id="owner@upi", account_name="Tenura Owner", amount=15250.5)
    assert png[:8] == b"\x89PNG\r\n\x1a\n"
    assert len(png) > 300


def test_otp_challenge_single_use_and_validation():
    settings = Settings(app_secret="test-secret-key-minimum-32-bytes-long-for-hs256")
    token = _create_challenge_token(settings, "+919876543210", "phone", "482910")

    with pytest.raises(OTPError):
        _verify_challenge_token(settings, token, "+919876543210", "phone", "000000")

    # Valid code passes once
    _verify_challenge_token(settings, token, "+919876543210", "phone", "482910")

    # Replay fails
    with pytest.raises(OTPError):
        _verify_challenge_token(settings, token, "+919876543210", "phone", "482910")


def test_ai_json_extraction_handles_fenced_json():
    raw = '```json\n{"amount": 15000, "payment_date": "2026-12-16", "payment_time": "07:45 PM"}\n```'
    parsed = _extract_json_block(raw)
    assert parsed["amount"] == 15000
    assert parsed["payment_date"] == "2026-12-16"


@pytest.mark.anyio
async def test_ai_fallback_summary_and_missing_key_error():
    settings = Settings(ai_gateway_api_key="", vercel_oidc_token="")
    with pytest.raises(AIServiceError):
        await scan_payment_screenshot(
            settings=settings,
            image_bytes=b"fake",
            mime_type="image/png",
        )

    owner_summary = await summarize_workspace(
        settings=settings,
        role="owner",
        payload={
            "stats": {
                "total_properties": 2,
                "total_tenants": 3,
                "total_billed": 45000,
                "total_collected": 30000,
                "total_remaining": 15000,
                "pending_id_docs": 1,
                "submitted_payments": 1,
            },
            "unpaid_bills": [{"tenant_name": "Aarav", "remaining_amount": 15000}],
            "open_complaints": [{"title": "Sink leak", "priority": "urgent", "property_name": "Maple"}],
        },
    )
    assert owner_summary["ai_mode"] == "structured_fallback"
    assert "45,000.00" in owner_summary["highlights"][1]


@pytest.mark.anyio
async def test_ai_gateway_mocked_vision_scan(monkeypatch):
    class FakeResp:
        status_code = 200

        def json(self):
            return {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "is_payment_screenshot": True,
                                    "amount": 14500.0,
                                    "currency": "INR",
                                    "payment_date": "2026-12-16",
                                    "payment_time": "07:30 PM",
                                    "transaction_ref": "UTR432198765432",
                                    "upi_app": "Google Pay",
                                    "payer_name": "Aarav Mehta",
                                    "payee_info": "tenura.owner@upi",
                                    "status_text": "Completed",
                                    "confidence": "high",
                                    "summary": "Paid INR 14,500 on 2026-12-16 at 07:30 PM via Google Pay.",
                                }
                            )
                        }
                    }
                ],
                "usage": {"total_tokens": 120},
            }

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, *args, **kwargs):
            return FakeResp()

    monkeypatch.setattr("app.services.ai_service.httpx.AsyncClient", FakeClient)
    settings = Settings(ai_gateway_api_key="gw_test_key")
    res = await scan_payment_screenshot(
        settings=settings,
        image_bytes=b"pngbytes",
        mime_type="image/png",
        expected_upi_id="tenura.owner@upi",
        expected_amount=14500.0,
    )
    assert res["amount"] == 14500.0
    assert res["payment_date"] == "2026-12-16"
    assert res["payment_time"] == "07:30 PM"
    assert res["transaction_ref"] == "UTR432198765432"
    assert res["ai_mode"] == "vercel_ai_gateway"


@pytest.mark.anyio
async def test_ai_gateway_403_falls_back_gracefully_for_summary(monkeypatch):
    class Fake403Resp:
        status_code = 403
        text = '{"error":{"message":"Add credit card"}}'

        def json(self):
            return {"error": {"message": "Add credit card"}}

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, *args, **kwargs):
            return Fake403Resp()

    monkeypatch.setattr("app.services.ai_service.httpx.AsyncClient", FakeClient)
    settings = Settings(ai_gateway_api_key="gw_test_key", gemini_api_key="")
    res = await summarize_workspace(
        settings=settings,
        role="owner",
        payload={"stats": {"total_properties": 2, "total_tenants": 1}},
    )
    assert res["ai_mode"] == "structured_fallback"
    assert "Add credit card" in res["note"]


def test_whatsapp_and_email_deeplink_generation():
    caption = build_share_caption(
        tenant_name="Aarav Mehta",
        property_name="Maple Residency",
        billing_month="2026-12",
        confirmed_amount=12000,
        remaining_amount=2500,
        payment_date="2026-12-16",
        payment_time="07:45 PM",
        transaction_ref="UTR998877",
        screenshot_url="https://example.com/signed.png",
    )
    wa = build_whatsapp_deeplink("+91 98765 43210", caption)
    assert wa.startswith("https://wa.me/919876543210?text=")
    mailto = build_mailto_deeplink("owner@example.com", "Rent Receipt", caption)
    assert mailto.startswith("mailto:owner%40example.com?subject=")


def test_pin_scrypt_hashing_and_validation():
    from app.services.pin_service import PINError, hash_pin, validate_pin_format, verify_pin_hash

    assert validate_pin_format("4821") == "4821"
    with pytest.raises(PINError):
        validate_pin_format("12")
    with pytest.raises(PINError):
        validate_pin_format("12ab")

    hashed = hash_pin("4821")
    assert hashed.startswith("scrypt$")
    assert verify_pin_hash("4821", hashed) is True
    assert verify_pin_hash("9999", hashed) is False


@pytest.mark.anyio
async def test_android_sms_gateway_dispatch(monkeypatch):
    from app.services.otp_service import _send_sms_via_android_gateway

    captured = {}

    class FakeResp:
        status_code = 202
        text = '{"id":"msg-1"}'

    class FakeClient:
        def __init__(self, *args, **kwargs):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *args):
            pass

        async def post(self, url, auth=None, headers=None, json=None):
            captured["url"] = url
            captured["auth"] = auth
            captured["json"] = json
            return FakeResp()

    monkeypatch.setattr("app.services.otp_service.httpx.AsyncClient", FakeClient)
    settings = Settings(
        android_sms_gateway_url="https://api.sms-gate.app/3rdparty/v1/messages",
        android_sms_username="devuser",
        android_sms_password="devpass",
        android_sms_sim_slot="0",
    )
    await _send_sms_via_android_gateway(settings, "+919876543210", "556677")
    assert captured["url"] == "https://api.sms-gate.app/3rdparty/v1/messages"
    assert captured["auth"] == ("devuser", "devpass")
    assert captured["json"]["phoneNumbers"] == ["+919876543210"]
    assert "556677" in captured["json"]["textMessage"]["text"]
    assert captured["json"]["simSlot"] == 0


def test_whatsapp_error_formatting_handles_131030():
    from app.services.share_service import _format_whatsapp_error

    status, msg = _format_whatsapp_error(
        '{"error":{"message":"(#131030) Recipient phone number not in allowed list","code":131030}}',
        "+918093861101",
    )
    assert status == "recipient_not_allowlisted"
    assert "+918093861101" in msg
    assert "API Setup" in msg

    status_exp, msg_exp = _format_whatsapp_error(
        '{"error":{"message":"Error validating access token","code":190}}',
        "+918093861101",
    )
    assert status_exp == "token_expired"
    assert "WHATSAPP_CLOUD_TOKEN" in msg_exp
