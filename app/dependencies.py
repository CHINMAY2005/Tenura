"""FastAPI dependencies for session authentication, Supabase token refresh, and role guards."""

from __future__ import annotations

import hashlib
import hmac
from dataclasses import dataclass
from typing import Any

from fastapi import Depends, HTTPException, Request, Response

from app.config import Settings, get_settings, normalize_phone
from app.services.supabase_rest import SupabaseClient, SupabaseError

ACCESS_COOKIE = "tenura_access_token"
REFRESH_COOKIE = "tenura_refresh_token"
AMR_COOKIE = "tenura_auth_amr"


@dataclass
class AuthContext:
    user: dict[str, Any]
    profile: dict[str, Any]
    access_token: str
    role: str
    auth_method: str | None = None


def _sign_auth_method(settings: Settings, user_id: str, auth_method: str) -> str:
    payload = f"{user_id}:{auth_method}"
    sig = hmac.new(
        settings.app_secret.encode("utf-8"),
        payload.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return f"{auth_method}.{sig}"


def read_auth_method(request: Request, settings: Settings, user_id: str) -> str | None:
    raw = request.cookies.get(AMR_COOKIE, "")
    if not raw or "." not in raw or not user_id:
        return None
    method, sig = raw.split(".", 1)
    if method not in ("otp", "pin"):
        return None
    expected = _sign_auth_method(settings, user_id, method).split(".", 1)[1]
    return method if hmac.compare_digest(sig, expected) else None


def set_session_cookies(
    response: Response,
    session: dict[str, Any],
    request: Request,
    *,
    auth_method: str | None = None,
    settings: Settings | None = None,
) -> None:
    """Attach HttpOnly session cookies onto the response."""
    is_https = request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https"
    access_token = session.get("access_token", "")
    refresh_token = session.get("refresh_token", "")
    expires_in = int(session.get("expires_in", 3600) or 3600)

    if access_token:
        response.set_cookie(
            key=ACCESS_COOKIE,
            value=access_token,
            max_age=max(expires_in, 3600),
            httponly=True,
            samesite="lax",
            secure=is_https,
            path="/",
        )
    if refresh_token:
        response.set_cookie(
            key=REFRESH_COOKIE,
            value=refresh_token,
            max_age=60 * 60 * 24 * 30,
            httponly=True,
            samesite="lax",
            secure=is_https,
            path="/",
        )
    user_id = (session.get("user") or {}).get("id")
    if auth_method in ("otp", "pin") and user_id and settings is not None:
        response.set_cookie(
            key=AMR_COOKIE,
            value=_sign_auth_method(settings, user_id, auth_method),
            max_age=60 * 60 * 24 * 30,
            httponly=True,
            samesite="lax",
            secure=is_https,
            path="/",
        )


def clear_session_cookies(response: Response) -> None:
    response.delete_cookie(ACCESS_COOKIE, path="/")
    response.delete_cookie(REFRESH_COOKIE, path="/")
    response.delete_cookie(AMR_COOKIE, path="/")


def get_supabase(settings: Settings = Depends(get_settings)) -> SupabaseClient:
    return SupabaseClient(settings)


def _extract_bearer_or_cookie(request: Request) -> str | None:
    auth_header = request.headers.get("authorization", "")
    if auth_header.lower().startswith("bearer "):
        return auth_header[7:].strip()
    return request.cookies.get(ACCESS_COOKIE)


async def ensure_profile_for_user(
    *,
    settings: Settings,
    supa: SupabaseClient,
    user: dict[str, Any],
    access_token: str,
) -> dict[str, Any]:
    """Fetch user's profile row and enforce configured owner email/phone sync when applicable."""
    uid = user["id"]
    rows = await supa.select(
        "profiles",
        access_token=access_token,
        params={"id": f"eq.{uid}", "select": "*"},
    )
    profile = rows[0] if rows else None

    if not profile:
        created = await supa.insert(
            "profiles",
            {
                "id": uid,
                "role": "tenant",
                "full_name": (user.get("user_metadata") or {}).get("full_name", ""),
                "email": user.get("email"),
                "phone": user.get("phone"),
            },
            access_token=access_token,
        )
        profile = created[0] if isinstance(created, list) else created

    user_email = (user.get("email") or "").strip().lower()
    user_phone = normalize_phone(user.get("phone") or "")
    is_configured_owner = (user_email and user_email in settings.owner_emails) or (
        user_phone and user_phone in settings.owner_phones
    )
    if is_configured_owner and profile.get("role") != "owner" and settings.supabase_service_role_key:
        updated = await supa.update(
            "profiles",
            {"id": f"eq.{uid}"},
            {"role": "owner"},
            service_role=True,
        )
        if updated:
            profile = updated[0]

    return profile


async def get_current_auth(
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> AuthContext:
    """Validate Supabase JWT from cookie or header, refreshing silently if expired."""
    token = _extract_bearer_or_cookie(request)
    refresh_token = request.cookies.get(REFRESH_COOKIE)

    if not token and not refresh_token:
        raise HTTPException(status_code=401, detail="Authentication required.")

    user: dict[str, Any] | None = None
    if token:
        try:
            user = await supa.get_user(token)
        except SupabaseError as exc:
            if exc.status_code != 401 or not refresh_token:
                raise HTTPException(status_code=401, detail="Session expired. Please sign in again.")

    if user is None and refresh_token:
        try:
            refreshed = await supa.refresh_session(refresh_token)
            token = refreshed["access_token"]
            user = refreshed.get("user") or await supa.get_user(token)
            refreshed_uid = user.get("id", "") if isinstance(user, dict) else ""
            prior_method = read_auth_method(request, settings, refreshed_uid)
            set_session_cookies(
                response,
                refreshed,
                request,
                auth_method=prior_method,
                settings=settings,
            )
        except (SupabaseError, KeyError) as exc:
            clear_session_cookies(response)
            raise HTTPException(status_code=401, detail="Session expired. Please sign in again.") from exc

    if not user or not token:
        raise HTTPException(status_code=401, detail="Authentication required.")

    try:
        profile = await ensure_profile_for_user(
            settings=settings, supa=supa, user=user, access_token=token
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    auth_method = read_auth_method(request, settings, user.get("id", ""))
    return AuthContext(
        user=user,
        profile=profile,
        access_token=token,
        role=profile.get("role", "tenant"),
        auth_method=auth_method,
    )


async def require_owner(ctx: AuthContext = Depends(get_current_auth)) -> AuthContext:
    if ctx.role != "owner":
        raise HTTPException(status_code=403, detail="Owner access required.")
    return ctx


async def require_tenant(ctx: AuthContext = Depends(get_current_auth)) -> AuthContext:
    if ctx.role != "tenant":
        raise HTTPException(status_code=403, detail="Tenant access required.")
    return ctx
