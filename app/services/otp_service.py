"""Real OTP dispatch and verification across Email (Supabase / Resend / SMTP) and Phone (Twilio / MSG91 / Supabase)."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import secrets
import smtplib
import time
from email.message import EmailMessage
from typing import Any

import httpx
import jwt

from app.config import Settings, normalize_phone
from app.services.supabase_rest import SupabaseClient, SupabaseError

# Track consumed or over-attempted challenge IDs in-process to prevent replay/brute-force
_CONSUMED_CHALLENGES: set[str] = set()
_ATTEMPT_COUNTS: dict[str, int] = {}


class OTPError(Exception):
    """Raised when sending or verifying a real OTP fails."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def _otp_hmac(secret: str, jti: str, identifier: str, code: str) -> str:
    msg = f"{jti}:{identifier}:{code}".encode("utf-8")
    return hmac.new(secret.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def _create_challenge_token(settings: Settings, identifier: str, channel: str, code: str) -> str:
    jti = secrets.token_hex(12)
    now = int(time.time())
    payload = {
        "jti": jti,
        "sub": identifier,
        "ch": channel,
        "h": _otp_hmac(settings.app_secret, jti, identifier, code),
        "iat": now,
        "exp": now + 600,
    }
    return jwt.encode(payload, settings.app_secret, algorithm="HS256")


def _verify_challenge_token(
    settings: Settings, token: str, identifier: str, channel: str, code: str
) -> None:
    try:
        payload = jwt.decode(token, settings.app_secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError as exc:
        raise OTPError("OTP has expired. Please request a fresh code.", 400) from exc
    except jwt.PyJWTError as exc:
        raise OTPError("Invalid OTP challenge session. Please request a new OTP.", 400) from exc

    jti = payload.get("jti", "")
    if jti in _CONSUMED_CHALLENGES:
        raise OTPError("This OTP code was already used. Request a new code.", 400)
    if payload.get("sub") != identifier or payload.get("ch") != channel:
        raise OTPError("OTP does not match the provided contact details.", 400)

    attempts = _ATTEMPT_COUNTS.get(jti, 0) + 1
    _ATTEMPT_COUNTS[jti] = attempts
    if attempts > 5:
        _CONSUMED_CHALLENGES.add(jti)
        raise OTPError("Too many incorrect OTP attempts. Request a new OTP.", 429)

    expected = _otp_hmac(settings.app_secret, jti, identifier, code)
    if not hmac.compare_digest(expected, payload.get("h", "")):
        raise OTPError("Incorrect OTP code. Please check and try again.", 400)

    _CONSUMED_CHALLENGES.add(jti)


async def _send_email_otp_via_resend(settings: Settings, email: str, code: str) -> None:
    html = (
        f"<div style='font-family:Inter,Arial,sans-serif;padding:24px;color:#14241E'>"
        f"<h2 style='margin:0 0 8px'>Tenura Verification Code</h2>"
        f"<p style='margin:0 0 16px;color:#475569'>Use this one-time password to sign in or register:</p>"
        f"<div style='font-size:32px;letter-spacing:6px;font-weight:700;background:#FAF8F5;"
        f"border:1px solid #E2DDD5;border-radius:10px;padding:16px 24px;display:inline-block'>{code}</div>"
        f"<p style='margin:16px 0 0;font-size:13px;color:#64748B'>This code expires in 10 minutes.</p>"
        f"</div>"
    )
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://api.resend.com/emails",
            headers={
                "Authorization": f"Bearer {settings.resend_api_key}",
                "Content-Type": "application/json",
            },
            json={
                "from": settings.resend_from_email,
                "to": [email],
                "subject": f"{code} is your Tenura login OTP",
                "html": html,
                "text": f"Your Tenura verification OTP is {code}. It expires in 10 minutes.",
            },
        )
    if resp.status_code >= 400:
        raise OTPError(f"Resend failed to send OTP email: {resp.text}", 502)


def _send_email_otp_via_smtp(settings: Settings, email: str, code: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = f"{code} is your Tenura login OTP"
    msg["From"] = settings.smtp_from_email or settings.smtp_user
    msg["To"] = email
    msg.set_content(f"Your Tenura verification OTP is {code}. It expires in 10 minutes.")
    msg.add_alternative(
        f"<p>Your Tenura one-time verification code is:</p>"
        f"<h1 style='letter-spacing:6px'>{code}</h1>"
        f"<p>This code expires in 10 minutes.</p>",
        subtype="html",
    )
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15) as server:
        server.starttls()
        server.login(settings.smtp_user, settings.smtp_pass)
        server.send_message(msg)


async def _send_sms_via_twilio_verify(settings: Settings, phone: str) -> None:
    url = f"https://verify.twilio.com/v2/Services/{settings.twilio_verify_service_sid}/Verifications"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            url,
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            data={"To": phone, "Channel": "sms"},
        )
    if resp.status_code >= 400:
        raise OTPError(f"Twilio Verify failed: {resp.text}", 502)


async def _check_sms_via_twilio_verify(settings: Settings, phone: str, code: str) -> None:
    url = (
        f"https://verify.twilio.com/v2/Services/{settings.twilio_verify_service_sid}/VerificationCheck"
    )
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            url,
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            data={"To": phone, "Code": code},
        )
    if resp.status_code >= 400:
        raise OTPError(f"Twilio Verify check failed: {resp.text}", 400)
    data = resp.json()
    if data.get("status") != "approved":
        raise OTPError("Incorrect or expired SMS OTP code.", 400)


async def _send_sms_via_twilio_messages(settings: Settings, phone: str, code: str) -> None:
    url = f"https://api.twilio.com/2010-04-01/Accounts/{settings.twilio_account_sid}/Messages.json"
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            url,
            auth=(settings.twilio_account_sid, settings.twilio_auth_token),
            data={
                "To": phone,
                "From": settings.twilio_from_number,
                "Body": f"Your Tenura verification OTP is {code}. Valid for 10 minutes.",
            },
        )
    if resp.status_code >= 400:
        raise OTPError(f"Twilio SMS failed: {resp.text}", 502)


async def _send_sms_via_android_gateway(settings: Settings, phone: str, code: str) -> None:
    """Send SMS OTP using capcom6/android-sms-gateway (sms-gate.app cloud or local device server)."""
    payload: dict[str, Any] = {
        "textMessage": {
            "text": f"Your Tenura verification OTP is {code}. Valid for 10 minutes."
        },
        "phoneNumbers": [phone],
    }
    if settings.android_sms_sim_slot.strip().isdigit():
        payload["simSlot"] = int(settings.android_sms_sim_slot.strip())

    async with httpx.AsyncClient(timeout=20.0) as client:
        resp = await client.post(
            settings.android_sms_gateway_url,
            auth=(settings.android_sms_username, settings.android_sms_password),
            headers={"Content-Type": "application/json"},
            json=payload,
        )
    if resp.status_code >= 400:
        raise OTPError(f"Android SMS Gateway failed ({resp.status_code}): {resp.text[:250]}", 502)


async def _send_sms_via_msg91(settings: Settings, phone: str, code: str) -> None:
    mobile = phone.lstrip("+")
    async with httpx.AsyncClient(timeout=15.0) as client:
        resp = await client.post(
            "https://control.msg91.com/api/v5/otp",
            headers={"authkey": settings.msg91_auth_key, "Content-Type": "application/json"},
            json={
                "template_id": settings.msg91_template_id,
                "mobile": mobile,
                "otp": code,
            },
        )
    if resp.status_code >= 400:
        raise OTPError(f"MSG91 SMS OTP failed: {resp.text}", 502)


async def send_real_otp(
    *,
    settings: Settings,
    supa: SupabaseClient,
    channel: str,
    identifier: str,
    full_name: str | None = None,
    redirect_to: str | None = None,
) -> dict[str, Any]:
    """Dispatch a real OTP via Email or Phone SMS."""
    if channel == "email":
        email = identifier.strip().lower()
        if "@" not in email or "." not in email.split("@")[-1]:
            raise OTPError("Please enter a valid email address.", 400)

        # Prefer custom Resend / SMTP 6-digit OTP when service role key is also present for session issuing
        if settings.supabase_service_role_key and settings.resend_api_key:
            code = f"{secrets.randbelow(1_000_000):06d}"
            await _send_email_otp_via_resend(settings, email, code)
            challenge_token = _create_challenge_token(settings, email, "email", code)
            return {
                "channel": "email",
                "identifier": email,
                "provider": "resend",
                "challenge_token": challenge_token,
                "message": f"6-digit OTP sent to {email} via Resend.",
            }
        if settings.supabase_service_role_key and settings.smtp_host and settings.smtp_user:
            code = f"{secrets.randbelow(1_000_000):06d}"
            await asyncio.to_thread(_send_email_otp_via_smtp, settings, email, code)
            challenge_token = _create_challenge_token(settings, email, "email", code)
            return {
                "channel": "email",
                "identifier": email,
                "provider": "smtp",
                "challenge_token": challenge_token,
                "message": f"6-digit OTP sent to {email} via SMTP.",
            }

        # Default: Native Supabase Auth Email OTP / Magic Link
        try:
            await supa.send_otp(email=email, full_name=full_name, redirect_to=redirect_to)
        except SupabaseError as exc:
            raise OTPError(exc.message, exc.status_code) from exc

        return {
            "channel": "email",
            "identifier": email,
            "provider": "supabase_email",
            "challenge_token": None,
            "message": (
                f"Verification email sent to {email}. Enter the 6-digit code from your email "
                "or click the verification link inside the message."
            ),
        }

    if channel == "phone":
        phone = normalize_phone(identifier)
        if len(phone) < 10:
            raise OTPError("Enter a valid phone number (e.g. +919876543210 or 10 digits).", 400)

        if settings.supabase_service_role_key and settings.has_android_sms_gateway:
            code = f"{secrets.randbelow(1_000_000):06d}"
            await _send_sms_via_android_gateway(settings, phone, code)
            challenge_token = _create_challenge_token(settings, phone, "phone", code)
            return {
                "channel": "phone",
                "identifier": phone,
                "provider": "android_sms_gateway",
                "challenge_token": challenge_token,
                "message": f"Real 6-digit SMS OTP sent to {phone} via Android SMS Gateway.",
            }

        if settings.supabase_service_role_key and settings.twilio_account_sid and settings.twilio_auth_token:
            if settings.twilio_verify_service_sid:
                await _send_sms_via_twilio_verify(settings, phone)
                return {
                    "channel": "phone",
                    "identifier": phone,
                    "provider": "twilio_verify",
                    "challenge_token": None,
                    "message": f"Real SMS OTP sent to {phone} via Twilio Verify.",
                }
            if settings.twilio_from_number:
                code = f"{secrets.randbelow(1_000_000):06d}"
                await _send_sms_via_twilio_messages(settings, phone, code)
                challenge_token = _create_challenge_token(settings, phone, "phone", code)
                return {
                    "channel": "phone",
                    "identifier": phone,
                    "provider": "twilio_sms",
                    "challenge_token": challenge_token,
                    "message": f"Real 6-digit SMS OTP sent to {phone} via Twilio.",
                }

        if settings.supabase_service_role_key and settings.msg91_auth_key and settings.msg91_template_id:
            code = f"{secrets.randbelow(1_000_000):06d}"
            await _send_sms_via_msg91(settings, phone, code)
            challenge_token = _create_challenge_token(settings, phone, "phone", code)
            return {
                "channel": "phone",
                "identifier": phone,
                "provider": "msg91",
                "challenge_token": challenge_token,
                "message": f"Real 6-digit SMS OTP sent to {phone} via MSG91.",
            }

        # Fallback: Try Supabase Auth native Phone OTP (works if Twilio/MessageBird/etc. is configured in Supabase Auth)
        try:
            await supa.send_otp(phone=phone, full_name=full_name)
        except SupabaseError as exc:
            msg = exc.message
            if "phone" in msg.lower() or "sms" in msg.lower() or "disabled" in msg.lower():
                raise OTPError(
                    "Phone SMS OTP is not yet active: configure Twilio/MessageBird in Supabase Auth Providers "
                    "OR set TWILIO_* / MSG91_* + SUPABASE_SERVICE_ROLE_KEY in .env. You can sign in right now with Email OTP.",
                    400,
                ) from exc
            raise OTPError(msg, exc.status_code) from exc

        return {
            "channel": "phone",
            "identifier": phone,
            "provider": "supabase_sms",
            "challenge_token": None,
            "message": f"Real SMS OTP sent to {phone}.",
        }

    raise OTPError("Unsupported OTP channel. Choose 'email' or 'phone'.", 400)


async def verify_real_otp(
    *,
    settings: Settings,
    supa: SupabaseClient,
    channel: str,
    identifier: str,
    code: str,
    challenge_token: str | None = None,
    full_name: str | None = None,
) -> dict[str, Any]:
    """Verify an OTP code and return a live Supabase Auth session."""
    clean_code = code.strip()
    if not clean_code:
        raise OTPError("Please enter the verification code.", 400)

    if channel == "email":
        email = identifier.strip().lower()
        if challenge_token:
            _verify_challenge_token(settings, challenge_token, email, "email", clean_code)
            return await supa.admin_issue_session(email=email, full_name=full_name)

        # Supabase Email OTP verification (handles both 6-digit email OTP and signup confirmation token)
        last_err: SupabaseError | None = None
        for otp_type in ("email", "signup", "magiclink"):
            try:
                return await supa.verify_otp(email=email, token=clean_code, otp_type=otp_type)
            except SupabaseError as exc:
                last_err = exc
        raise OTPError(last_err.message if last_err else "Invalid or expired OTP.", 400)

    if channel == "phone":
        phone = normalize_phone(identifier)
        if challenge_token:
            _verify_challenge_token(settings, challenge_token, phone, "phone", clean_code)
            return await supa.admin_issue_session(phone=phone, full_name=full_name)

        if settings.supabase_service_role_key and settings.twilio_verify_service_sid:
            await _check_sms_via_twilio_verify(settings, phone, clean_code)
            return await supa.admin_issue_session(phone=phone, full_name=full_name)

        try:
            return await supa.verify_otp(phone=phone, token=clean_code, otp_type="sms")
        except SupabaseError as exc:
            raise OTPError(exc.message, exc.status_code) from exc

    raise OTPError("Unsupported OTP channel.", 400)
