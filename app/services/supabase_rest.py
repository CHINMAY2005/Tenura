"""Async Supabase Auth, PostgREST, RPC, and Storage client over HTTPX."""

from __future__ import annotations

import secrets
from typing import Any
from urllib.parse import quote

import httpx

from app.config import Settings


class SupabaseError(Exception):
    """Raised when a Supabase Auth, PostgREST, or Storage request fails."""

    def __init__(self, status_code: int, message: str, detail: Any = None) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message
        self.detail = detail


class SupabaseClient:
    """Thin async client wrapping Supabase Auth, PostgREST, and Storage REST APIs."""

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self.base_url = settings.supabase_url

    def _headers(
        self,
        *,
        access_token: str | None = None,
        service_role: bool = False,
        extra: dict[str, str] | None = None,
    ) -> dict[str, str]:
        if service_role:
            if not self.settings.supabase_service_role_key:
                raise SupabaseError(
                    500, "SUPABASE_SERVICE_ROLE_KEY is required for this server operation."
                )
            key = self.settings.supabase_service_role_key
            headers = {
                "apikey": key,
                "Authorization": f"Bearer {key}",
            }
        else:
            key = self.settings.supabase_api_key
            headers = {"apikey": key}
            if access_token:
                headers["Authorization"] = f"Bearer {access_token}"
        if extra:
            headers.update(extra)
        return headers

    @staticmethod
    def _extract_error(resp: httpx.Response) -> str:
        try:
            body = resp.json()
            if isinstance(body, dict):
                return (
                    body.get("msg")
                    or body.get("error_description")
                    or body.get("message")
                    or body.get("error")
                    or resp.text
                )
        except Exception:
            pass
        return resp.text or f"HTTP {resp.status_code}"

    async def _request(
        self,
        method: str,
        path: str,
        *,
        access_token: str | None = None,
        service_role: bool = False,
        headers: dict[str, str] | None = None,
        params: dict[str, Any] | list[tuple[str, str]] | None = None,
        json_body: Any = None,
        content: bytes | None = None,
    ) -> httpx.Response:
        url = f"{self.base_url}{path}"
        req_headers = self._headers(
            access_token=access_token, service_role=service_role, extra=headers
        )
        async with httpx.AsyncClient(timeout=20.0) as client:
            resp = await client.request(
                method,
                url,
                headers=req_headers,
                params=params,
                json=json_body,
                content=content,
            )
        if resp.status_code >= 400:
            raise SupabaseError(resp.status_code, self._extract_error(resp))
        return resp

    # --- Auth ---

    async def send_otp(
        self,
        *,
        email: str | None = None,
        phone: str | None = None,
        full_name: str | None = None,
        redirect_to: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"create_user": True}
        if email:
            payload["email"] = email
        if phone:
            payload["phone"] = phone
        if full_name:
            payload["data"] = {"full_name": full_name}
        params = {"redirect_to": redirect_to} if redirect_to else None
        resp = await self._request("POST", "/auth/v1/otp", params=params, json_body=payload)
        return resp.json() if resp.content else {}

    async def verify_otp(
        self,
        *,
        token: str,
        otp_type: str,
        email: str | None = None,
        phone: str | None = None,
        token_hash: str | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {"type": otp_type}
        if token_hash:
            payload["token_hash"] = token_hash
        else:
            payload["token"] = token
            if email:
                payload["email"] = email
            if phone:
                payload["phone"] = phone
        resp = await self._request("POST", "/auth/v1/verify", json_body=payload)
        return resp.json()

    async def get_user(self, access_token: str) -> dict[str, Any]:
        resp = await self._request("GET", "/auth/v1/user", access_token=access_token)
        return resp.json()

    async def refresh_session(self, refresh_token: str) -> dict[str, Any]:
        resp = await self._request(
            "POST",
            "/auth/v1/token",
            params={"grant_type": "refresh_token"},
            json_body={"refresh_token": refresh_token},
        )
        return resp.json()

    async def logout(self, access_token: str) -> None:
        try:
            await self._request("POST", "/auth/v1/logout", access_token=access_token)
        except SupabaseError:
            pass

    async def admin_issue_session(
        self,
        *,
        email: str | None = None,
        phone: str | None = None,
        full_name: str | None = None,
    ) -> dict[str, Any]:
        """Provision/locate a user via Admin API and exchange a generated OTP for a live session."""
        # Lookup or create user using service role
        synthetic_email = email or f"{phone.lstrip('+')}@phone.tenura.local"
        user_payload: dict[str, Any] = {
            "email": synthetic_email,
            "email_confirm": True,
            "user_metadata": {"full_name": full_name or ""},
        }
        if phone:
            user_payload["phone"] = phone
            user_payload["phone_confirm"] = True

        try:
            await self._request(
                "POST",
                "/auth/v1/admin/users",
                service_role=True,
                json_body=user_payload,
            )
        except SupabaseError as exc:
            # User may already exist; proceed to generate_link
            if exc.status_code not in (400, 422):
                raise

        link_resp = await self._request(
            "POST",
            "/auth/v1/admin/generate_link",
            service_role=True,
            json_body={"type": "magiclink", "email": synthetic_email},
        )
        link_data = link_resp.json()
        hashed_token = (
            link_data.get("properties", {}).get("hashed_token")
            or link_data.get("hashed_token")
        )
        if not hashed_token:
            otp_code = link_data.get("properties", {}).get("email_otp")
            if otp_code:
                return await self.verify_otp(
                    email=synthetic_email, token=otp_code, otp_type="email"
                )
            raise SupabaseError(500, "Could not generate session token from Supabase Admin API.")
        return await self.verify_otp(token="", token_hash=hashed_token, otp_type="magiclink")

    # --- PostgREST ---

    async def select(
        self,
        table: str,
        *,
        access_token: str | None = None,
        service_role: bool = False,
        params: dict[str, Any] | list[tuple[str, str]] | None = None,
        single: bool = False,
    ) -> Any:
        headers = {"Accept": "application/vnd.pgrst.object+json"} if single else {}
        resp = await self._request(
            "GET",
            f"/rest/v1/{table}",
            access_token=access_token,
            service_role=service_role,
            params=params,
            headers=headers,
        )
        return resp.json()

    async def insert(
        self,
        table: str,
        payload: dict[str, Any] | list[dict[str, Any]],
        *,
        access_token: str | None = None,
        service_role: bool = False,
        upsert: bool = False,
        on_conflict: str | None = None,
    ) -> Any:
        prefer = ["return=representation"]
        if upsert:
            prefer.append("resolution=merge-duplicates")
        params = {"on_conflict": on_conflict} if on_conflict else None
        resp = await self._request(
            "POST",
            f"/rest/v1/{table}",
            access_token=access_token,
            service_role=service_role,
            params=params,
            headers={
                "Content-Type": "application/json",
                "Prefer": ",".join(prefer),
            },
            json_body=payload,
        )
        return resp.json()

    async def update(
        self,
        table: str,
        filters: dict[str, str],
        payload: dict[str, Any],
        *,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> Any:
        resp = await self._request(
            "PATCH",
            f"/rest/v1/{table}",
            access_token=access_token,
            service_role=service_role,
            params=filters,
            headers={
                "Content-Type": "application/json",
                "Prefer": "return=representation",
            },
            json_body=payload,
        )
        return resp.json()

    async def delete(
        self,
        table: str,
        filters: dict[str, str],
        *,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> Any:
        resp = await self._request(
            "DELETE",
            f"/rest/v1/{table}",
            access_token=access_token,
            service_role=service_role,
            params=filters,
            headers={"Prefer": "return=representation"},
        )
        return resp.json() if resp.content else []

    async def rpc(
        self,
        fn_name: str,
        payload: dict[str, Any] | None = None,
        *,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> Any:
        resp = await self._request(
            "POST",
            f"/rest/v1/rpc/{fn_name}",
            access_token=access_token,
            service_role=service_role,
            headers={"Content-Type": "application/json"},
            json_body=payload or {},
        )
        return resp.json() if resp.content else None

    # --- Storage ---

    async def storage_upload(
        self,
        bucket: str,
        path: str,
        data: bytes,
        content_type: str,
        *,
        access_token: str | None = None,
        service_role: bool = False,
        upsert: bool = True,
    ) -> str:
        safe_path = quote(path.lstrip("/"), safe="/")
        await self._request(
            "POST",
            f"/storage/v1/object/{bucket}/{safe_path}",
            access_token=access_token,
            service_role=service_role,
            headers={
                "Content-Type": content_type or "application/octet-stream",
                "x-upsert": "true" if upsert else "false",
            },
            content=data,
        )
        return path.lstrip("/")

    async def storage_delete(
        self,
        bucket: str,
        paths: list[str],
        *,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> None:
        if not paths:
            return
        await self._request(
            "DELETE",
            f"/storage/v1/object/{bucket}",
            access_token=access_token,
            service_role=service_role,
            headers={"Content-Type": "application/json"},
            json_body={"prefixes": paths},
        )

    async def storage_download(
        self,
        bucket: str,
        path: str,
        *,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> tuple[bytes, str]:
        safe_path = quote(path.lstrip("/"), safe="/")
        resp = await self._request(
            "GET",
            f"/storage/v1/object/{bucket}/{safe_path}",
            access_token=access_token,
            service_role=service_role,
        )
        return resp.content, resp.headers.get("content-type", "application/octet-stream")

    async def storage_sign_url(
        self,
        bucket: str,
        path: str,
        *,
        expires_in: int = 3600,
        access_token: str | None = None,
        service_role: bool = False,
    ) -> str:
        safe_path = quote(path.lstrip("/"), safe="/")
        resp = await self._request(
            "POST",
            f"/storage/v1/object/sign/{bucket}/{safe_path}",
            access_token=access_token,
            service_role=service_role,
            headers={"Content-Type": "application/json"},
            json_body={"expiresIn": expires_in},
        )
        signed_path = resp.json().get("signedURL", "")
        if signed_path.startswith("http"):
            return signed_path
        if signed_path.startswith("/storage/v1"):
            return f"{self.base_url}{signed_path}"
        return f"{self.base_url}/storage/v1{signed_path}"

    def storage_public_url(self, bucket: str, path: str) -> str:
        safe_path = quote(path.lstrip("/"), safe="/")
        return f"{self.base_url}/storage/v1/object/public/{bucket}/{safe_path}"


def generate_safe_filename(original_name: str, fallback_ext: str = "bin") -> str:
    """Create a collision-free filename preserving extension safely."""
    clean = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in (original_name or "file"))
    if "." in clean:
        stem, ext = clean.rsplit(".", 1)
        ext = ext.lower()[:10]
    else:
        stem, ext = clean, fallback_ext
    stem = stem[:40] or "file"
    return f"{secrets.token_hex(8)}_{stem}.{ext}"
