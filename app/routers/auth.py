"""Authentication router supporting separated Sign In / Register, Email & Phone OTP, 4-digit PIN login, and magic-link exchange."""

from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from app.config import Settings, get_settings, normalize_phone
from app.dependencies import (
    ACCESS_COOKIE,
    AuthContext,
    clear_session_cookies,
    ensure_profile_for_user,
    get_current_auth,
    get_supabase,
    set_session_cookies,
)
from app.services.otp_service import OTPError, send_real_otp, verify_real_otp
from app.services.pin_service import (
    PINError,
    get_pin_status,
    remove_user_pin,
    set_user_pin,
    validate_pin_format,
    verify_user_pin_with_lockout,
)
from app.services.supabase_rest import SupabaseClient, SupabaseError

router = APIRouter(prefix="/api/auth", tags=["auth"])


class SendOTPRequest(BaseModel):
    channel: Literal["email", "phone"]
    identifier: str = Field(..., min_length=3, max_length=160)
    full_name: str | None = Field(default=None, max_length=120)
    intent: Literal["login", "register"] | None = None


class VerifyOTPRequest(BaseModel):
    channel: Literal["email", "phone"]
    identifier: str = Field(..., min_length=3, max_length=160)
    code: str = Field(..., min_length=4, max_length=12)
    challenge_token: str | None = None
    full_name: str | None = Field(default=None, max_length=120)
    intent: Literal["login", "register"] | None = None
    pin: str | None = Field(default=None, max_length=8)


class PinLoginRequest(BaseModel):
    channel: Literal["email", "phone"] = "email"
    identifier: str = Field(..., min_length=3, max_length=160)
    pin: str = Field(..., min_length=4, max_length=4)


class SetPinRequest(BaseModel):
    pin: str = Field(..., min_length=4, max_length=4)
    confirm_pin: str = Field(..., min_length=4, max_length=4)
    current_pin: str | None = Field(default=None, max_length=8)


class MagicLinkExchangeRequest(BaseModel):
    access_token: str | None = None
    refresh_token: str | None = None
    expires_in: int | None = 3600
    token_hash: str | None = None
    otp_type: str | None = "email"


async def _find_profile_by_identifier(
    settings: Settings, supa: SupabaseClient, channel: str, identifier: str
) -> dict | None:
    """Look up an existing user profile by normalized email or phone using service role."""
    if not settings.supabase_service_role_key:
        return None
    if channel == "email":
        email = identifier.strip().lower()
        rows = await supa.select(
            "profiles",
            service_role=True,
            params={"email": f"ilike.{email}", "limit": "1"},
        )
        return rows[0] if rows else None

    phone = normalize_phone(identifier)
    rows = await supa.select(
        "profiles",
        service_role=True,
        params={"phone": f"eq.{phone}", "limit": "1"},
    )
    return rows[0] if rows else None


@router.get("/config")
async def auth_capabilities(
    request: Request,
    settings: Settings = Depends(get_settings),
) -> dict:
    """Public capability flags so the UI knows which real messaging/AI services are active."""
    header_oidc = request.headers.get("x-vercel-oidc-token")
    return {
        "integrations": settings.integration_status(header_oidc),
        "otp_channels": ["email", "phone"] if settings.enable_phone_otp else ["email"],
        "pin_login_enabled": bool(settings.supabase_service_role_key),
    }


@router.post("/send-otp")
async def send_otp(
    body: SendOTPRequest,
    request: Request,
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    if body.channel == "phone" and not settings.enable_phone_otp:
        raise HTTPException(
            status_code=400,
            detail="Phone SMS OTP is disabled right now. Please sign in or register using Email OTP.",
        )

    # Enforce clear separation between Sign In and Register
    if body.intent in ("login", "register") and settings.supabase_service_role_key:
        existing = await _find_profile_by_identifier(
            settings, supa, body.channel, body.identifier
        )
        if body.intent == "login" and not existing:
            raise HTTPException(
                status_code=404,
                detail="No account found for this contact. Please switch to Register to create a new account.",
            )
        if body.intent == "register" and existing:
            raise HTTPException(
                status_code=409,
                detail="An account already exists with this contact. Please switch to Sign In (use your 4-digit PIN or OTP).",
            )

    if body.intent == "register" and not (body.full_name or "").strip():
        raise HTTPException(
            status_code=400,
            detail="Please enter your full name to register.",
        )

    origin = str(request.base_url).rstrip("/")
    redirect_to = f"{origin}/auth/callback"
    try:
        return await send_real_otp(
            settings=settings,
            supa=supa,
            channel=body.channel,
            identifier=body.identifier,
            full_name=body.full_name,
            redirect_to=redirect_to,
        )
    except OTPError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc


@router.post("/verify-otp")
async def verify_otp(
    body: VerifyOTPRequest,
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    if body.channel == "phone" and not settings.enable_phone_otp:
        raise HTTPException(
            status_code=400,
            detail="Phone SMS OTP is disabled right now. Please verify using Email OTP.",
        )

    if body.intent == "register" and body.pin and body.pin.strip():
        raise HTTPException(
            status_code=400,
            detail="First-time registration requires OTP verification only. You will create your 4-digit PIN immediately after signing in.",
        )

    optional_pin = None
    if body.pin and body.pin.strip():
        try:
            optional_pin = validate_pin_format(body.pin)
        except PINError as exc:
            raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    try:
        session = await verify_real_otp(
            settings=settings,
            supa=supa,
            channel=body.channel,
            identifier=body.identifier,
            code=body.code,
            challenge_token=body.challenge_token,
            full_name=body.full_name,
        )
    except OTPError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    access_token = session.get("access_token")
    user = session.get("user")
    if not access_token or not user:
        raise HTTPException(
            status_code=500, detail="Verification succeeded without an active session."
        )

    set_session_cookies(response, session, request, auth_method="otp", settings=settings)

    try:
        profile = await ensure_profile_for_user(
            settings=settings, supa=supa, user=user, access_token=access_token
        )
        if body.full_name and not profile.get("full_name"):
            updated = await supa.update(
                "profiles",
                {"id": f"eq.{user['id']}"},
                {"full_name": body.full_name.strip()},
                access_token=access_token,
            )
            if updated:
                profile = updated[0]

        has_pin = False
        if optional_pin and settings.supabase_service_role_key:
            await set_user_pin(supa, user["id"], optional_pin)
            has_pin = True
        elif settings.supabase_service_role_key:
            status = await get_pin_status(supa, user["id"])
            has_pin = bool(status.get("has_pin"))
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    role = profile.get("role", "tenant")
    requires_pin_setup = bool(settings.supabase_service_role_key and not has_pin)
    return {
        "authenticated": True,
        "role": role,
        "dashboard": "/owner" if role == "owner" else "/tenant",
        "has_pin": has_pin,
        "requires_pin_setup": requires_pin_setup,
        "auth_method": "otp",
        "user": {
            "id": user.get("id"),
            "email": user.get("email"),
            "phone": user.get("phone"),
        },
        "profile": profile,
    }


@router.post("/login-pin")
async def login_with_pin(
    body: PinLoginRequest,
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    """Fast login for both tenants and owner using their salted scrypt-hashed 4-digit PIN."""
    if not settings.supabase_service_role_key:
        raise HTTPException(
            status_code=503, detail="PIN login requires SUPABASE_SERVICE_ROLE_KEY on the server."
        )
    if body.channel == "phone" and not settings.enable_phone_otp:
        raise HTTPException(
            status_code=400,
            detail="Phone login is disabled right now. Please sign in with your email and 4-digit PIN.",
        )

    profile_row = await _find_profile_by_identifier(
        settings, supa, body.channel, body.identifier
    )
    if not profile_row:
        raise HTTPException(
            status_code=404,
            detail="No account found with this contact. Please Register first.",
        )

    try:
        await verify_user_pin_with_lockout(supa, profile_row["id"], body.pin)
    except PINError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    try:
        session = await supa.admin_issue_session(
            email=profile_row.get("email"),
            phone=profile_row.get("phone"),
            full_name=profile_row.get("full_name"),
        )
    except SupabaseError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc

    access_token = session.get("access_token")
    user = session.get("user")
    if not access_token or not user:
        raise HTTPException(status_code=500, detail="Could not issue session after PIN verification.")

    set_session_cookies(response, session, request, auth_method="pin", settings=settings)
    profile = await ensure_profile_for_user(
        settings=settings, supa=supa, user=user, access_token=access_token
    )
    role = profile.get("role", "tenant")
    return {
        "authenticated": True,
        "role": role,
        "dashboard": "/owner" if role == "owner" else "/tenant",
        "has_pin": True,
        "requires_pin_setup": False,
        "auth_method": "pin",
        "user": {
            "id": user.get("id"),
            "email": user.get("email"),
            "phone": user.get("phone"),
        },
        "profile": profile,
    }


@router.get("/pin/status")
async def pin_status(
    ctx: AuthContext = Depends(get_current_auth),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    if not settings.supabase_service_role_key:
        return {
            "has_pin": False,
            "pin_updated_at": None,
            "auth_method": ctx.auth_method,
            "requires_pin_setup": False,
        }
    status = await get_pin_status(supa, ctx.profile["id"])
    return {
        **status,
        "auth_method": ctx.auth_method,
        "requires_pin_setup": not bool(status.get("has_pin")),
    }


@router.post("/pin/set")
async def create_or_update_pin(
    body: SetPinRequest,
    ctx: AuthContext = Depends(get_current_auth),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    if not settings.supabase_service_role_key:
        raise HTTPException(
            status_code=503, detail="Setting a PIN requires SUPABASE_SERVICE_ROLE_KEY on the server."
        )
    if body.pin.strip() != body.confirm_pin.strip():
        raise HTTPException(status_code=400, detail="PIN and Confirm PIN do not match.")

    existing = await get_pin_status(supa, ctx.profile["id"])
    current_pin = (body.current_pin or "").strip()
    if existing.get("has_pin"):
        if current_pin:
            try:
                await verify_user_pin_with_lockout(supa, ctx.profile["id"], current_pin)
            except PINError as exc:
                raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
        elif ctx.auth_method == "pin":
            raise HTTPException(
                status_code=400,
                detail="Please enter your current 4-digit PIN to change it, or sign in via OTP to reset it.",
            )

    try:
        res = await set_user_pin(supa, ctx.profile["id"], body.pin)
    except PINError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message) from exc
    return {
        **res,
        "auth_method": ctx.auth_method,
        "requires_pin_setup": False,
        "message": (
            "Your 4-digit login PIN has been updated."
            if existing.get("has_pin")
            else "Your 4-digit login PIN is saved securely."
        ),
    }


@router.delete("/pin")
async def delete_pin(
    ctx: AuthContext = Depends(get_current_auth),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    if not settings.supabase_service_role_key:
        raise HTTPException(status_code=503, detail="PIN management unavailable.")
    await remove_user_pin(supa, ctx.profile["id"])
    return {"has_pin": False, "message": "4-digit quick login PIN removed."}


@router.post("/exchange")
async def exchange_magic_link(
    body: MagicLinkExchangeRequest,
    request: Request,
    response: Response,
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    """Exchange either magic-link hash tokens or query token_hash into an HttpOnly session cookie."""
    session: dict
    if body.token_hash:
        try:
            session = await supa.verify_otp(
                token="",
                token_hash=body.token_hash,
                otp_type=body.otp_type or "email",
            )
        except SupabaseError as exc:
            raise HTTPException(status_code=400, detail=exc.message) from exc
    elif body.access_token:
        try:
            user = await supa.get_user(body.access_token)
        except SupabaseError as exc:
            raise HTTPException(status_code=401, detail=exc.message) from exc
        session = {
            "access_token": body.access_token,
            "refresh_token": body.refresh_token or "",
            "expires_in": body.expires_in or 3600,
            "user": user,
        }
    else:
        raise HTTPException(status_code=400, detail="Missing authentication token.")

    access_token = session["access_token"]
    user = session["user"]
    set_session_cookies(response, session, request, auth_method="otp", settings=settings)
    profile = await ensure_profile_for_user(
        settings=settings, supa=supa, user=user, access_token=access_token
    )
    has_pin = False
    if settings.supabase_service_role_key:
        status = await get_pin_status(supa, user["id"])
        has_pin = bool(status.get("has_pin"))
    role = profile.get("role", "tenant")
    return {
        "authenticated": True,
        "role": role,
        "dashboard": "/owner" if role == "owner" else "/tenant",
        "has_pin": has_pin,
        "requires_pin_setup": bool(settings.supabase_service_role_key and not has_pin),
        "auth_method": "otp",
        "profile": profile,
    }


@router.get("/me")
async def current_session(
    ctx: AuthContext = Depends(get_current_auth),
    settings: Settings = Depends(get_settings),
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    has_pin = False
    if settings.supabase_service_role_key:
        try:
            status = await get_pin_status(supa, ctx.profile["id"])
            has_pin = bool(status.get("has_pin"))
        except SupabaseError:
            has_pin = False
    return {
        "authenticated": True,
        "role": ctx.role,
        "dashboard": "/owner" if ctx.role == "owner" else "/tenant",
        "has_pin": has_pin,
        "requires_pin_setup": bool(settings.supabase_service_role_key and not has_pin),
        "auth_method": ctx.auth_method,
        "user": {
            "id": ctx.user.get("id"),
            "email": ctx.user.get("email"),
            "phone": ctx.user.get("phone"),
        },
        "profile": ctx.profile,
    }


@router.post("/logout")
async def logout(
    request: Request,
    response: Response,
    supa: SupabaseClient = Depends(get_supabase),
) -> dict:
    token = request.cookies.get(ACCESS_COOKIE)
    if token:
        await supa.logout(token)
    clear_session_cookies(response)
    return {"ok": True}
