"""Application configuration and integration readiness checks."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent
load_dotenv(BASE_DIR / ".env")


def _csv_set(value: str, *, lower: bool = False) -> set[str]:
    items = [item.strip() for item in value.split(",") if item.strip()]
    return {item.lower() if lower else item for item in items}


def normalize_phone(raw: str) -> str:
    """Normalize phone inputs into E.164 format (defaulting 10-digit numbers to +91)."""
    cleaned = "".join(ch for ch in raw.strip() if ch.isdigit() or ch == "+")
    if not cleaned:
        return ""
    if cleaned.startswith("+"):
        return cleaned
    digits = "".join(ch for ch in cleaned if ch.isdigit())
    if len(digits) == 10:
        return f"+91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return f"+{digits}"
    return f"+{digits}"


@dataclass(frozen=True)
class Settings:
    """Runtime settings loaded from environment variables."""

    supabase_url: str = field(default_factory=lambda: os.getenv("SUPABASE_URL", "").rstrip("/"))
    supabase_publishable_key: str = field(
        default_factory=lambda: os.getenv("SUPABASE_PUBLISHABLE_KEY")
        or os.getenv("SUPABASE_ANON_KEY", "")
    )
    supabase_anon_key: str = field(
        default_factory=lambda: os.getenv("SUPABASE_ANON_KEY")
        or os.getenv("SUPABASE_PUBLISHABLE_KEY", "")
    )
    supabase_service_role_key: str = field(
        default_factory=lambda: os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
    )

    owner_emails: set[str] = field(
        default_factory=lambda: _csv_set(
            os.getenv("OWNER_EMAILS", "nrusinha205@gmail.com"), lower=True
        )
    )
    owner_phones: set[str] = field(
        default_factory=lambda: {
            normalize_phone(p)
            for p in _csv_set(os.getenv("OWNER_PHONES", ""))
            if normalize_phone(p)
        }
    )

    ai_gateway_api_key: str = field(default_factory=lambda: os.getenv("AI_GATEWAY_API_KEY", ""))
    vercel_oidc_token: str = field(default_factory=lambda: os.getenv("VERCEL_OIDC_TOKEN", ""))
    ai_gateway_model: str = field(
        default_factory=lambda: os.getenv("AI_GATEWAY_MODEL", "google/gemini-2.5-flash")
    )
    gemini_api_key: str = field(default_factory=lambda: os.getenv("GEMINI_API_KEY", ""))
    gemini_model: str = field(
        default_factory=lambda: os.getenv("GEMINI_MODEL", "gemini-2.5-flash")
    )

    resend_api_key: str = field(default_factory=lambda: os.getenv("RESEND_API_KEY", ""))
    resend_from_email: str = field(
        default_factory=lambda: os.getenv("RESEND_FROM_EMAIL", "Tenura <onboarding@resend.dev>")
    )

    smtp_host: str = field(default_factory=lambda: os.getenv("SMTP_HOST", ""))
    smtp_port: int = field(default_factory=lambda: int(os.getenv("SMTP_PORT", "587") or "587"))
    smtp_user: str = field(default_factory=lambda: os.getenv("SMTP_USER", ""))
    smtp_pass: str = field(default_factory=lambda: os.getenv("SMTP_PASS", ""))
    smtp_from_email: str = field(default_factory=lambda: os.getenv("SMTP_FROM_EMAIL", ""))

    twilio_account_sid: str = field(default_factory=lambda: os.getenv("TWILIO_ACCOUNT_SID", ""))
    twilio_auth_token: str = field(default_factory=lambda: os.getenv("TWILIO_AUTH_TOKEN", ""))
    twilio_verify_service_sid: str = field(
        default_factory=lambda: os.getenv("TWILIO_VERIFY_SERVICE_SID", "")
    )
    twilio_from_number: str = field(default_factory=lambda: os.getenv("TWILIO_FROM_NUMBER", ""))
    twilio_whatsapp_from: str = field(
        default_factory=lambda: os.getenv("TWILIO_WHATSAPP_FROM", "")
    )

    msg91_auth_key: str = field(default_factory=lambda: os.getenv("MSG91_AUTH_KEY", ""))
    msg91_template_id: str = field(default_factory=lambda: os.getenv("MSG91_TEMPLATE_ID", ""))

    android_sms_gateway_url: str = field(
        default_factory=lambda: os.getenv(
            "ANDROID_SMS_GATEWAY_URL", "https://api.sms-gate.app/3rdparty/v1/messages"
        ).rstrip("/")
    )
    android_sms_username: str = field(
        default_factory=lambda: os.getenv("ANDROID_SMS_USERNAME", "")
    )
    android_sms_password: str = field(
        default_factory=lambda: os.getenv("ANDROID_SMS_PASSWORD", "")
    )
    android_sms_sim_slot: str = field(
        default_factory=lambda: os.getenv("ANDROID_SMS_SIM_SLOT", "")
    )

    whatsapp_cloud_token: str = field(
        default_factory=lambda: os.getenv("WHATSAPP_CLOUD_TOKEN", "")
    )
    whatsapp_phone_number_id: str = field(
        default_factory=lambda: os.getenv("WHATSAPP_PHONE_NUMBER_ID", "")
    )

    enable_phone_otp: bool = field(
        default_factory=lambda: os.getenv("ENABLE_PHONE_OTP", "false").lower() == "true"
    )

    app_secret: str = field(
        default_factory=lambda: os.getenv(
            "APP_SECRET", "tenura-local-development-secret-key-2026-min-32-bytes"
        )
    )

    @property
    def has_supabase(self) -> bool:
        return bool(self.supabase_url and self.supabase_api_key)

    @property
    def supabase_api_key(self) -> str:
        return self.supabase_publishable_key or self.supabase_anon_key

    @property
    def has_email_delivery(self) -> bool:
        return bool(self.resend_api_key or (self.smtp_host and self.smtp_user and self.smtp_pass))

    @property
    def has_android_sms_gateway(self) -> bool:
        return bool(
            self.android_sms_gateway_url
            and self.android_sms_username
            and self.android_sms_password
        )

    @property
    def has_sms_otp_provider(self) -> bool:
        has_twilio = bool(
            self.twilio_account_sid
            and self.twilio_auth_token
            and (self.twilio_verify_service_sid or self.twilio_from_number)
        )
        has_msg91 = bool(self.msg91_auth_key and self.msg91_template_id)
        return self.has_android_sms_gateway or has_twilio or has_msg91

    @property
    def has_whatsapp_api(self) -> bool:
        has_cloud = bool(self.whatsapp_cloud_token and self.whatsapp_phone_number_id)
        has_twilio_wa = bool(
            self.twilio_account_sid and self.twilio_auth_token and self.twilio_whatsapp_from
        )
        return has_cloud or has_twilio_wa

    def ai_token(self, header_oidc: str | None = None) -> str:
        return self.ai_gateway_api_key or header_oidc or self.vercel_oidc_token or ""

    def integration_status(self, header_oidc: str | None = None) -> dict:
        return {
            "supabase": self.has_supabase,
            "supabase_service_role": bool(self.supabase_service_role_key),
            "email_otp": self.has_supabase,
            "phone_otp_enabled": self.enable_phone_otp,
            "custom_email_delivery": self.has_email_delivery,
            "sms_otp_direct": self.has_sms_otp_provider,
            "android_sms_gateway": self.has_android_sms_gateway,
            "whatsapp_api": self.has_whatsapp_api,
            "ai_gateway": bool(self.ai_token(header_oidc) or self.gemini_api_key),
            "ai_model": self.ai_gateway_model if self.ai_token(header_oidc) else self.gemini_model,
        }


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
