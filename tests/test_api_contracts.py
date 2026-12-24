"""FastAPI integration contract tests covering routes, role-based access, payment submission, and balance updates."""

from __future__ import annotations

from fastapi.testclient import TestClient

from app.dependencies import AuthContext, get_current_auth, get_supabase
from app.main import app


class FakeSupabase:
    """In-memory mock of SupabaseClient to verify API route orchestration cleanly."""

    def __init__(self, role: str = "tenant") -> None:
        self.role = role
        self.bill = {
            "id": 10,
            "tenant_id": "tenant-1",
            "property_id": 1,
            "billing_month": "2026-12",
            "base_rent": 14500.0,
            "electricity_bill": 1000.0,
            "water_bill": 500.0,
            "other_charges": 0.0,
            "total_due": 16000.0,
            "amount_paid": 0.0,
            "remaining_amount": 16000.0,
            "status": "unpaid",
        }
        self.payments: list[dict] = []

    async def select(self, table, **_kwargs):
        if table == "owner_settings":
            return [
                {
                    "id": 1,
                    "owner_name": "Owner",
                    "owner_email": "owner@example.com",
                    "whatsapp_number": "+919876543210",
                    "upi_id": "owner@upi",
                    "upi_phone": "+919876543210",
                    "bank_account_name": "Tenura Rentals",
                }
            ]
        if table == "properties":
            return [{"id": 1, "name": "Maple Residency", "address": "14 Parkview Lane", "default_base_rent": 14500.0}]
        if table == "monthly_bills":
            return [self.bill]
        if table == "rent_payments":
            return self.payments
        return []

    async def insert(self, table, payload, **_kwargs):
        if table == "rent_payments":
            row = {**payload, "id": len(self.payments) + 1, "created_at": "2026-12-16T14:00:00Z"}
            self.payments.append(row)
            self.bill["amount_paid"] += float(payload["confirmed_amount"])
            self.bill["remaining_amount"] = max(self.bill["total_due"] - self.bill["amount_paid"], 0)
            self.bill["status"] = "paid" if self.bill["remaining_amount"] == 0 else "partial"
            return [row]
        return [{**payload, "id": 1}]

    async def update(self, table, _filters, payload, **_kwargs):
        if table == "rent_payments" and self.payments:
            self.payments[-1].update(payload)
            return [self.payments[-1]]
        return [payload]

    async def delete(self, *_args, **_kwargs):
        return []

    async def rpc(self, fn_name, *_args, **_kwargs):
        if fn_name == "ensure_my_monthly_bill":
            return self.bill
        return None

    async def storage_upload(self, _bucket, path, *_args, **_kwargs):
        return path

    async def storage_sign_url(self, bucket, path, **_kwargs):
        return f"https://signed.example.com/{bucket}/{path}"

    def storage_public_url(self, bucket, path):
        return f"https://public.example.com/{bucket}/{path}"


def test_public_pages_and_health():
    client = TestClient(app)
    assert client.get("/api/health").json()["status"] == "ok"
    home = client.get("/")
    assert home.status_code == 200
    assert "no-store" in home.headers.get("cache-control", "")
    assert "20261224-4" in home.text

    js_asset = client.get("/static/js/app.js")
    assert js_asset.status_code == 200
    assert "no-store" in js_asset.headers.get("cache-control", "")

    assert client.get("/signin").status_code == 200
    assert client.get("/register").status_code == 200
    assert client.get("/setup-pin").status_code == 200
    assert client.get("/tenant").status_code == 200
    assert client.get("/owner").status_code == 200
    cfg = client.get("/api/auth/config")
    assert cfg.status_code == 200
    assert "integrations" in cfg.json()
    assert cfg.json()["otp_channels"] == ["email"]

    phone_blocked = client.post(
        "/api/auth/send-otp",
        json={"channel": "phone", "identifier": "+919876543210"},
    )
    assert phone_blocked.status_code == 400
    assert "Email OTP" in phone_blocked.json()["detail"]


def test_register_rejects_pin_before_otp_verification():
    client = TestClient(app)
    resp = client.post(
        "/api/auth/verify-otp",
        json={
            "channel": "email",
            "identifier": "newuser@example.com",
            "code": "123456",
            "intent": "register",
            "pin": "4821",
        },
    )
    assert resp.status_code == 400
    assert "OTP verification only" in resp.json()["detail"]


def test_pin_edit_requires_current_pin_for_pin_sessions_and_allows_otp_reset():
    from app.config import Settings
    from app.dependencies import get_settings
    from app.services.pin_service import hash_pin

    class PinFakeSupabase(FakeSupabase):
        def __init__(self) -> None:
            super().__init__("tenant")
            self.security = {
                "user_id": "tenant-1",
                "pin_hash": hash_pin("1234"),
                "failed_attempts": 0,
                "locked_until": None,
                "pin_updated_at": "2026-12-24T10:00:00Z",
            }

        async def select(self, table, **_kwargs):
            if table == "user_security":
                return [dict(self.security)] if self.security else []
            return await super().select(table, **_kwargs)

        async def insert(self, table, payload, **_kwargs):
            if table == "user_security":
                self.security = dict(payload)
                return [dict(self.security)]
            return await super().insert(table, payload, **_kwargs)

        async def update(self, table, _filters, payload, **_kwargs):
            if table == "user_security" and self.security:
                self.security.update(payload)
                return [dict(self.security)]
            return await super().update(table, _filters, payload, **_kwargs)

    fake_supa = PinFakeSupabase()
    fake_settings = Settings(supabase_service_role_key="sr_test_key")

    pin_ctx = AuthContext(
        user={"id": "tenant-1", "email": "t@example.com"},
        profile={"id": "tenant-1", "role": "tenant", "full_name": "Aarav", "property_id": 1},
        access_token="tok",
        role="tenant",
        auth_method="pin",
    )
    otp_ctx = AuthContext(
        user={"id": "tenant-1", "email": "t@example.com"},
        profile={"id": "tenant-1", "role": "tenant", "full_name": "Aarav", "property_id": 1},
        access_token="tok",
        role="tenant",
        auth_method="otp",
    )

    app.dependency_overrides[get_supabase] = lambda: fake_supa
    app.dependency_overrides[get_settings] = lambda: fake_settings
    app.dependency_overrides[get_current_auth] = lambda: pin_ctx

    try:
        client = TestClient(app)
        # Missing current_pin rejected for PIN-authenticated session
        missing = client.post(
            "/api/auth/pin/set",
            json={"pin": "5678", "confirm_pin": "5678"},
        )
        assert missing.status_code == 400
        assert "current 4-digit PIN" in missing.json()["detail"]

        # Wrong current_pin rejected
        wrong = client.post(
            "/api/auth/pin/set",
            json={"current_pin": "9999", "pin": "5678", "confirm_pin": "5678"},
        )
        assert wrong.status_code == 401

        # Valid current_pin succeeds
        ok = client.post(
            "/api/auth/pin/set",
            json={"current_pin": "1234", "pin": "5678", "confirm_pin": "5678"},
        )
        assert ok.status_code == 200
        assert ok.json()["has_pin"] is True
        assert ok.json()["requires_pin_setup"] is False

        # OTP-authenticated session can reset without knowing old PIN
        app.dependency_overrides[get_current_auth] = lambda: otp_ctx
        reset_ok = client.post(
            "/api/auth/pin/set",
            json={"pin": "2468", "confirm_pin": "2468"},
        )
        assert reset_ok.status_code == 200
        assert reset_ok.json()["has_pin"] is True
    finally:
        app.dependency_overrides.clear()


def test_verify_otp_requires_pin_setup_and_login_pin_sets_amr_cookie(monkeypatch):
    from app.config import Settings
    from app.dependencies import AMR_COOKIE, get_settings
    from app.services.pin_service import hash_pin

    class AuthFakeSupabase(FakeSupabase):
        def __init__(self) -> None:
            super().__init__("tenant")
            self.security = []

        async def select(self, table, **_kwargs):
            if table == "user_security":
                return list(self.security)
            if table == "profiles":
                return [
                    {
                        "id": "tenant-1",
                        "role": "tenant",
                        "full_name": "Aarav",
                        "email": "t@example.com",
                    }
                ]
            return await super().select(table, **_kwargs)

        async def update(self, table, _filters, payload, **_kwargs):
            if table == "user_security" and self.security:
                self.security[0].update(payload)
                return list(self.security)
            return await super().update(table, _filters, payload, **_kwargs)

        async def admin_issue_session(self, **_kwargs):
            return {
                "access_token": "jwt-pin",
                "refresh_token": "ref-pin",
                "expires_in": 3600,
                "user": {"id": "tenant-1", "email": "t@example.com"},
            }

    async def fake_verify_real_otp(**_kwargs):
        return {
            "access_token": "jwt-otp",
            "refresh_token": "ref-otp",
            "expires_in": 3600,
            "user": {"id": "tenant-1", "email": "t@example.com"},
        }

    fake_supa = AuthFakeSupabase()
    fake_settings = Settings(
        supabase_service_role_key="sr_test_key",
        app_secret="test-secret-key-minimum-32-bytes-long-for-hs256",
    )
    monkeypatch.setattr("app.routers.auth.verify_real_otp", fake_verify_real_otp)
    app.dependency_overrides[get_supabase] = lambda: fake_supa
    app.dependency_overrides[get_settings] = lambda: fake_settings

    try:
        client = TestClient(app)
        otp_resp = client.post(
            "/api/auth/verify-otp",
            json={
                "channel": "email",
                "identifier": "t@example.com",
                "code": "123456",
                "intent": "register",
            },
        )
        assert otp_resp.status_code == 200
        otp_body = otp_resp.json()
        assert otp_body["has_pin"] is False
        assert otp_body["requires_pin_setup"] is True
        assert otp_body["auth_method"] == "otp"
        assert AMR_COOKIE in otp_resp.cookies

        fake_supa.security = [
            {
                "user_id": "tenant-1",
                "pin_hash": hash_pin("4321"),
                "failed_attempts": 0,
                "locked_until": None,
            }
        ]
        pin_resp = client.post(
            "/api/auth/login-pin",
            json={"channel": "email", "identifier": "t@example.com", "pin": "4321"},
        )
        assert pin_resp.status_code == 200
        pin_body = pin_resp.json()
        assert pin_body["has_pin"] is True
        assert pin_body["requires_pin_setup"] is False
        assert pin_body["auth_method"] == "pin"
        assert AMR_COOKIE in pin_resp.cookies
    finally:
        app.dependency_overrides.clear()


def test_role_isolation_guards():
    tenant_ctx = AuthContext(
        user={"id": "tenant-1", "email": "t@example.com"},
        profile={"id": "tenant-1", "role": "tenant", "full_name": "Aarav", "property_id": 1},
        access_token="tok",
        role="tenant",
    )
    app.dependency_overrides[get_current_auth] = lambda: tenant_ctx
    app.dependency_overrides[get_supabase] = lambda: FakeSupabase("tenant")

    try:
        client = TestClient(app)
        # Tenant cannot access owner endpoints
        assert client.get("/api/owner/dashboard").status_code == 403
        # Tenant CAN access tenant dashboard & UPI QR
        dash = client.get("/api/tenant/dashboard")
        assert dash.status_code == 200
        assert dash.json()["current_bill"]["remaining_amount"] == 16000.0

        qr_resp = client.get("/api/files/upi-qr?amount=16000")
        assert qr_resp.status_code == 200
        assert qr_resp.headers["content-type"] == "image/png"
    finally:
        app.dependency_overrides.clear()


def test_tenant_payment_submission_updates_remaining_rent_and_returns_share_links():
    tenant_ctx = AuthContext(
        user={"id": "tenant-1", "email": "t@example.com"},
        profile={"id": "tenant-1", "role": "tenant", "full_name": "Aarav", "property_id": 1},
        access_token="tok",
        role="tenant",
    )
    fake_supa = FakeSupabase("tenant")
    app.dependency_overrides[get_current_auth] = lambda: tenant_ctx
    app.dependency_overrides[get_supabase] = lambda: fake_supa

    try:
        client = TestClient(app)
        resp = client.post(
            "/api/tenant/payments/submit",
            data={
                "confirmed_amount": "10000",
                "confirmed_payment_date": "2026-12-16",
                "confirmed_payment_time": "07:45 PM",
                "billing_month": "2026-12",
                "bill_id": "10",
                "share_email": "true",
                "share_whatsapp": "true",
            },
            files={"screenshot": ("upi.png", b"\x89PNG\r\n\x1a\nfake", "image/png")},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["remaining_amount"] == 6000.0
        assert body["updated_bill"]["status"] == "partial"
        assert "wa.me/919876543210" in body["whatsapp_share"]["whatsapp_url"]
        assert "mailto:owner%40example.com" in body["email_share"]["mailto_url"]
    finally:
        app.dependency_overrides.clear()
