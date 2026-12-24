"""Secure 4-digit PIN hashing, storage, lockout protection, and verification service."""

from __future__ import annotations

import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from app.services.supabase_rest import SupabaseClient, SupabaseError

PIN_REGEX = re.compile(r"^\d{4}$")
MAX_FAILED_ATTEMPTS = 5
LOCKOUT_MINUTES = 15


class PINError(Exception):
    """Raised when PIN validation, setup, or verification fails."""

    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code


def validate_pin_format(pin: str) -> str:
    clean = (pin or "").strip()
    if not PIN_REGEX.fullmatch(clean):
        raise PINError("PIN must be exactly 4 digits (0-9).", 400)
    return clean


def hash_pin(pin: str) -> str:
    """Hash a 4-digit PIN using salted memory-hard scrypt."""
    clean = validate_pin_format(pin)
    salt = secrets.token_bytes(16)
    digest = hashlib.scrypt(
        clean.encode("utf-8"),
        salt=salt,
        n=2**14,
        r=8,
        p=1,
        dklen=32,
    )
    return f"scrypt${salt.hex()}${digest.hex()}"


def verify_pin_hash(pin: str, stored_hash: str) -> bool:
    """Constant-time verification against a stored scrypt hash."""
    try:
        algo, salt_hex, digest_hex = stored_hash.split("$", 2)
        if algo != "scrypt":
            return False
        salt = bytes.fromhex(salt_hex)
        expected = bytes.fromhex(digest_hex)
        actual = hashlib.scrypt(
            pin.encode("utf-8"),
            salt=salt,
            n=2**14,
            r=8,
            p=1,
            dklen=len(expected),
        )
        return hmac.compare_digest(expected, actual)
    except Exception:
        return False


def _parse_iso(val: str | None) -> datetime | None:
    if not val:
        return None
    try:
        normalized = val.replace("Z", "+00:00")
        return datetime.fromisoformat(normalized)
    except ValueError:
        return None


async def get_pin_status(supa: SupabaseClient, user_id: str) -> dict[str, Any]:
    rows = await supa.select(
        "user_security",
        service_role=True,
        params={
            "user_id": f"eq.{user_id}",
            "select": "pin_hash,pin_updated_at,locked_until,failed_attempts",
        },
    )
    if not rows or not rows[0].get("pin_hash"):
        return {"has_pin": False, "pin_updated_at": None, "locked_until": None}
    row = rows[0]
    return {
        "has_pin": True,
        "pin_updated_at": row.get("pin_updated_at"),
        "locked_until": row.get("locked_until"),
    }


async def set_user_pin(supa: SupabaseClient, user_id: str, pin: str) -> dict[str, Any]:
    pin_hashed = hash_pin(pin)
    now_iso = datetime.now(timezone.utc).isoformat()
    await supa.insert(
        "user_security",
        {
            "user_id": user_id,
            "pin_hash": pin_hashed,
            "failed_attempts": 0,
            "locked_until": None,
            "pin_updated_at": now_iso,
        },
        service_role=True,
        upsert=True,
        on_conflict="user_id",
    )
    return {"has_pin": True, "pin_updated_at": now_iso}


async def remove_user_pin(supa: SupabaseClient, user_id: str) -> None:
    await supa.delete(
        "user_security",
        {"user_id": f"eq.{user_id}"},
        service_role=True,
    )


async def verify_user_pin_with_lockout(
    supa: SupabaseClient, user_id: str, pin: str
) -> None:
    """Verify PIN with persistent 5-attempt / 15-minute lockout enforcement."""
    clean_pin = validate_pin_format(pin)
    rows = await supa.select(
        "user_security",
        service_role=True,
        params={"user_id": f"eq.{user_id}", "select": "pin_hash,failed_attempts,locked_until"},
    )
    if not rows or not rows[0].get("pin_hash"):
        raise PINError(
            "No 4-digit PIN is set for this account yet. Click 'Forgot PIN? Login through OTP via SMS or email' below to verify with OTP and create your PIN.",
            400,
        )

    rec = rows[0]
    now = datetime.now(timezone.utc)
    locked_until = _parse_iso(rec.get("locked_until"))
    if locked_until and locked_until > now:
        mins_left = max(1, int((locked_until - now).total_seconds() // 60) + 1)
        raise PINError(
            f"PIN login is temporarily locked after too many wrong attempts. Try again in {mins_left} min or sign in with OTP.",
            429,
        )

    if not verify_pin_hash(clean_pin, rec.get("pin_hash", "")):
        attempts = int(rec.get("failed_attempts") or 0) + 1
        updates: dict[str, Any] = {"failed_attempts": attempts}
        if attempts >= MAX_FAILED_ATTEMPTS:
            lock_time = now + timedelta(minutes=LOCKOUT_MINUTES)
            updates["locked_until"] = lock_time.isoformat()
            await supa.update(
                "user_security",
                {"user_id": f"eq.{user_id}"},
                updates,
                service_role=True,
            )
            raise PINError(
                f"Incorrect PIN. Account PIN login locked for {LOCKOUT_MINUTES} minutes. You can still sign in with OTP.",
                429,
            )
        await supa.update(
            "user_security",
            {"user_id": f"eq.{user_id}"},
            updates,
            service_role=True,
        )
        remaining = MAX_FAILED_ATTEMPTS - attempts
        raise PINError(f"Incorrect 4-digit PIN. {remaining} attempt(s) left before lockout.", 401)

    # Reset failed attempts on success
    try:
        await supa.update(
            "user_security",
            {"user_id": f"eq.{user_id}"},
            {"failed_attempts": 0, "locked_until": None},
            service_role=True,
        )
    except SupabaseError:
        pass
