<div align="center">

# Tenura

**Multi-house rental operations, UPI rent verification, identity vaults, and resident communication — in one calm workspace.**

![Python](https://img.shields.io/badge/Python-3.12%2B-13221c?style=flat-square)
![FastAPI](https://img.shields.io/badge/FastAPI-0.168-2d6a4f?style=flat-square)
![Supabase](https://img.shields.io/badge/Supabase-Postgres%20%2B%20Auth%20%2B%20Storage-2d6a4f?style=flat-square)
![Vercel](https://img.shields.io/badge/Deploy-Vercel-c46a3b?style=flat-square)
![AI](https://img.shields.io/badge/AI-Gateway%20%2B%20Gemini%202.5%20Flash-b45309?style=flat-square)
![Tests](https://img.shields.io/badge/Tests-17%20Passed-2d6a4f?style=flat-square)

</div>

---

Tenura is a full-stack property and tenant management platform built for landlords managing multiple houses and tenants who want effortless rent payments, transparent utility billing, verified family & ID records, and responsive complaint tracking.

Role-based authentication dynamically routes every signed-in user to either the **Owner Command Center (`/owner`)** or the **Tenant Resident Portal (`/tenant`)**.

---

## Highlights

- **Dedicated Pages & Interactive Landing Experience**: Clean `/` landing page featuring a custom, zero-dependency **interactive 3D architectural house model** (rotates smoothly with mouse movement, supports 360° drag orbit) over subtle ambient particles.
- **OTP-First Registration & 4-Digit Quick Login PIN**: First-time accounts must verify via OTP on `/register`, then immediately create a salted `scrypt` 4-digit PIN on `/setup-pin`. Returning users sign in fast on `/signin`, edit their PIN in Profile Settings, or recover anytime via **Forgot PIN → OTP via SMS or Email**.
- **UPI QR Payments + AI Screenshot Verification**: Displays the owner's uploaded bank QR code (or a live dynamic exact-amount UPI QR), scans uploaded payment screenshots with **AI Vision** (extracting amount, date, time, UTR, and UPI app), recalculates remaining rent automatically, and shares receipts via **Email** (attachment / `mailto:`) and **WhatsApp** (Cloud API / Twilio / `wa.me`).
- **AI Summarisation**: Instant summaries for both tenant residency digests and owner portfolio status, with **Vercel AI Gateway** primary and **Google AI Studio (`gemini-2.5-flash`)** fallback plus a structured non-blocking fallback.
- **Multi-House Billing, Dependants & Private ID Vault**: Manage multiple houses, base rent, electricity & water bills, family dependants, move-in dates (`residing_since`), private government ID proof documents, maintenance complaints, and broadcast/property/individual announcements.

---

## Feature Overview

### 1. Authentication & Security Flow

| Route | Purpose |
| --- | --- |
| `/` | Editorial landing page with interactive 3D house model and ambient particle canvas |
| `/signin` | Dedicated **4-digit PIN sign-in** with show/hide toggle and **Forgot PIN? Login through OTP via SMS or email** |
| `/register` | Strictly **OTP-only first-time registration** (server rejects any PIN sent prior to OTP verification) |
| `/setup-pin` | Mandatory post-registration 4-digit PIN creation (also serves as reset screen after Forgot PIN OTP login) |

- **Password / PIN Security**: 4-digit PINs are hashed with salted memory-hard `scrypt`, verified in constant time, and protected by a persistent **5-attempt / 15-minute lockout** in a `service_role`-only `public.user_security` table.
- **Session Hardening**: HttpOnly `SameSite=Lax` Supabase JWT cookies with silent refresh plus an HMAC-signed `tenura_auth_amr` cookie (`otp` vs `pin`) so changing a PIN from a PIN-authenticated session requires the **Current 4-Digit PIN**, while OTP-verified sessions can reset directly.
- **OTP Channels**: Supports **Email OTP** (Gmail SMTP / Resend / Supabase Auth) and **Phone SMS OTP** via **Android SMS Gateway** (free using your own SIM), **Twilio**, or **MSG91**.

### 2. Tenant Resident Portal (`/tenant`)

- **Overview & AI Digest**: Remaining rent balance, total monthly bill, dependants count, open complaints, residency record, and one-click AI summary.
- **Pay Monthly Rent**: Toggle between the owner's bank QR image and an auto-generated exact-amount UPI QR, copy UPI ID/phone, upload payment screenshot, auto-extract payment details via AI Vision, submit payment to update remaining rent, and re-share via Email or WhatsApp.
- **Dependants**: Add, edit, and remove family members residing inside the property.
- **ID Proofs**: Upload (`JPG`, `PNG`, `WEBP`, `PDF`) and remove government ID proofs stored in a private Supabase Storage bucket with signed URLs.
- **Complaints & Announcements**: Raise maintenance requests with category/priority, track owner responses, and view broadcast, house-specific, or individual notices with AI summarisation.
- **My Profile**: Upload profile picture, edit contact/emergency details, view `Residing Since` duration, and **create/edit/remove 4-digit Login PIN**.

### 3. Owner Command Center (`/owner`)

- **Portfolio Overview**: Live KPIs across properties, billed vs. collected rent, remaining dues, open complaints, pending IDs, and AI executive digest.
- **Houses & Units**: Full CRUD for multiple houses/units and default monthly base rents.
- **Tenants & Pre-Assignments**: Assign houses, edit move-in (`residing_since`) dates, view each tenant's dependants, and pre-assign upcoming tenants so they auto-link upon first OTP registration.
- **Monthly Rent Bills**: Generate missing bills for any month in one click and edit `base_rent`, `electricity_bill`, `water_bill`, and `other_charges` with automatic `total_due` and `remaining_amount` computation.
- **Payments History**: Review uploaded UPI screenshots alongside AI-extracted amounts, dates, times, and UTRs; verify or flag payments.
- **Tenant ID Proofs & Complaints Desk**: Inspect/verify/reject private ID documents, respond to complaints, update status, and run AI complaint summaries.
- **Announcements**: Publish **broadcast** (all tenants), **property** (single house), or **individual** (single tenant) notices.
- **Profile & Bank Settings**: Configure owner contact info, bank account name, UPI ID, UPI phone, WhatsApp number, upload bank QR image, **edit Owner 4-digit Login PIN**, check live integration statuses, and trigger a **Send Test WhatsApp Message** check.

### 4. UI & Motion Polish

- **Custom 3D House Renderer** (`static/js/house-3d.js`): Pure HTML5 Canvas software 3D engine (DPR-scaled, normal-shaded lighting, coplanar decal binding for zero-flicker windows/doors/pavers, mouse-tracking rotation, drag-to-orbit 360°, double-click reset).
- **Ambient Particles** (`static/js/particles.js`): Subtle terracotta, sage, gold, and pine motes with proximity links and gentle cursor repulsion.
- **3D Card-Flip Navigation**: Two-faced CSS Grid `rotateX(180deg)` flip buttons on the Owner sidebar and Tenant tabs, staggered mount flip-ins, and `section-flip-in` panel transitions.
- **Typography & Accessibility**: `Fraunces` display serif wordmark, `Plus Jakarta Sans` UI body, `JetBrains Mono` currency/UTR figures, and full `prefers-reduced-motion` support.
- **Anti-Stale Caching**: `Cache-Control: no-store` middleware for SPA HTML/JS/CSS plus versioned ES module imports.

---

## Architecture

```mermaid
flowchart LR
  U["Browser (Owner / Tenant / Visitor)"] --> V["FastAPI App (Vercel / Local)"]
  V --> S["Vanilla ES Modules + 3D Canvas + Particles"]
  V --> SB["Supabase (Postgres + RLS + Auth + Storage)"]
  V --> AI["Vercel AI Gateway -> Gemini 2.5 Flash"]
  V --> MSG["SMTP / Resend / Android SMS Gateway / WhatsApp Cloud API"]
```

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Python 3.12+, FastAPI, Uvicorn, HTTPX, Pydantic |
| Frontend | Vanilla HTML5, CSS3 (custom design system), ES Modules, Canvas 2D/3D |
| Database & Auth | Supabase Postgres (with RLS & generated columns), Supabase Auth, Supabase Storage |
| AI Vision & Summaries | Vercel AI Gateway (OIDC / API Key) + Google AI Studio (`gemini-2.5-flash`) fallback |
| QR Generation | `qrcode` + `Pillow` (dynamic `upi://pay` PNG rendering) |
| Messaging | Gmail SMTP / Resend (Email OTP + attachments), Android SMS Gateway / Twilio / MSG91 (SMS OTP), Meta WhatsApp Cloud API / Twilio / `wa.me` |
| Deployment | Vercel Python Runtime (zero-config FastAPI + `vercel.json`) |

---

## Project Structure

```text
Tenura/
├── app/
│   ├── main.py                 # FastAPI app, cache-control middleware, SPA routes
│   ├── config.py               # Environment settings & integration flags
│   ├── dependencies.py         # HttpOnly JWT cookies, HMAC AMR cookie, role guards
│   ├── routers/
│   │   ├── auth.py             # OTP, PIN login/set/delete, magic-link exchange, /me
│   │   ├── tenant.py           # Tenant dashboard, payments, dependants, IDs, complaints
│   │   ├── owner.py            # Houses, billing, payments, IDs, notices, settings, WhatsApp test
│   │   └── files.py            # Dynamic UPI QR generator & protected file proxies
│   └── services/
│       ├── ai_service.py       # AI Vision receipt scan & workspace summarisation
│       ├── otp_service.py      # Email & Phone OTP (SMTP/Resend/Android SMS/Twilio/MSG91/Supabase)
│       ├── pin_service.py      # Salted scrypt PIN hashing, verify & 5-attempt lockout
│       ├── qr_service.py       # Dynamic UPI payment QR PNG generation
│       ├── share_service.py    # Email attachments, WhatsApp Cloud API, error formatting, deep links
│       └── supabase_rest.py    # Async Supabase REST, Auth, RPC & Storage client
├── static/
│   ├── index.html              # SPA shell + background particle canvas
│   ├── css/styles.css          # Editorial theme, auth pages, flip-card sidebar/tabs, responsive layout
│   └── js/
│       ├── api.js              # Fetch wrapper, toast, modal, INR/date formatters
│       ├── app.js              # Client router, session bootstrap & mandatory /setup-pin gate
│       ├── landing.js          # Minimal landing page hosting the interactive 3D house
│       ├── auth-pages.js       # Separate Sign In, Register (OTP-only), and Setup PIN pages
│       ├── house-3d.js         # Zero-dependency interactive 3D architectural house renderer
│       ├── particles.js        # Ambient background particle effect renderer
│       ├── tenant-dashboard.js # Tenant Resident Portal
│       └── owner-dashboard.js  # Owner Command Center
├── tests/
│   ├── test_api_contracts.py   # Route, RBAC, PIN, cache header & payment balance tests
│   └── test_services.py        # QR, phone, OTP HMAC, AI, Android SMS, PIN & WhatsApp tests
├── .env.example                # Safe environment variable template
├── pyproject.toml              # Project metadata & runtime dependencies
├── requirements.txt            # Pinned Python dependencies
└── vercel.json                 # Vercel Function maxDuration & bundle exclusions
```

---

## Local Setup

### Prerequisites
- Python **3.12+**
- A [Supabase](https://supabase.com) project with the Tenura schema & storage buckets (`avatars`, `owner-assets`, private `id-proofs`, private `payment-screenshots`)

### Install & Run (Windows PowerShell)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
# Edit .env with your Supabase, AI, SMTP, and optional SMS/WhatsApp credentials
.\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000
```

### Install & Run (macOS / Linux)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --reload --port 8000
```

Open `http://127.0.0.1:8000` (API docs available at `/api/docs`, health check at `/api/health`).

---

## Environment Variables

Copy `.env.example` to `.env` locally (never commit `.env`) and configure the same values in your Vercel Project Settings.

| Variable | Required | Description |
| --- | --- | --- |
| `SUPABASE_URL` | Yes | Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` / `SUPABASE_ANON_KEY` | Yes | Public Supabase client key |
| `SUPABASE_SERVICE_ROLE_KEY` | Recommended | Required for 4-digit PIN auth (`user_security`), pre-assignment sync, custom SMTP/SMS OTP, and owner/tenant provisioning |
| `OWNER_EMAILS` | Yes | Comma-separated email address(es) granted the `owner` role |
| `OWNER_PHONES` | Optional | Comma-separated E.164 phone number(s) granted the `owner` role |
| `APP_SECRET` | Yes (prod) | Random 32+ byte secret used to sign OTP challenge tokens and `tenura_auth_amr` cookies |
| `AI_GATEWAY_API_KEY` | Optional | Vercel AI Gateway key (on Vercel, `VERCEL_OIDC_TOKEN` is injected automatically if enabled) |
| `AI_GATEWAY_MODEL` | Optional | Default `google/gemini-2.5-flash` |
| `GEMINI_API_KEY` | Optional | Direct Google AI Studio fallback key (`gemini-2.5-flash`) |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM_EMAIL` | Optional | SMTP credentials for 6-digit Email OTP delivery and screenshot email attachments |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Optional | Alternative email delivery provider (Resend) |
| `ENABLE_PHONE_OTP` | Optional | `false` by default (Email OTP only). Set `true` once an SMS provider is configured |
| `ANDROID_SMS_GATEWAY_URL`, `ANDROID_SMS_USERNAME`, `ANDROID_SMS_PASSWORD`, `ANDROID_SMS_SIM_SLOT` | Optional | Free phone SMS OTP using your own SIM via [Android SMS Gateway](https://sms-gate.app) (`capcom6/android-sms-gateway`) |
| `TWILIO_*` / `MSG91_*` | Optional | Commercial SMS OTP / Twilio WhatsApp providers |
| `WHATSAPP_CLOUD_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | Optional | Meta WhatsApp Cloud API delivery (falls back cleanly to `wa.me` share links) |

### Provider Tips

- **6-digit Email OTP via Supabase**: In Supabase Dashboard → **Authentication → Email Templates → Magic Link**, replace `{{ .ConfirmationURL }}` with `{{ .Token }}` to deliver 6-digit codes directly.
- **Android SMS Gateway (Free SMS OTP)**: Install **SMS Gateway for Android** on your phone, enable **Cloud Server**, copy the generated username/password into `ANDROID_SMS_USERNAME` / `ANDROID_SMS_PASSWORD`, and set `ENABLE_PHONE_OTP=true`.
- **WhatsApp Cloud API (`#131030` allowlist error)**: While using Meta's test sender number, add and verify the owner's recipient number under **Meta Developers → Your App → WhatsApp → API Setup → To → Manage phone number list**. Use **Send Test WhatsApp Message** inside **Owner Dashboard → Profile & Bank Settings** to verify.

---

## Deployment on Vercel

Tenura uses Vercel's zero-config FastAPI Python runtime configured via `vercel.json`:

```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "functions": {
    "app/main.py": {
      "maxDuration": 60,
      "excludeFiles": "{tests/**,.venv/**}"
    }
  }
}
```

1. Push this repository to GitHub.
2. Import the repository into **Vercel** (auto-detects FastAPI from `app/main.py` and `pyproject.toml` / `requirements.txt`).
3. Add all required environment variables from the table above under **Project Settings → Environment Variables** (`Production` and `Preview`).
4. In **Supabase → Authentication → URL Configuration**, add your production Vercel domain (`https://<your-app>.vercel.app/auth/callback`) to **Redirect URLs**.
5. Deploy — every push to `main` automatically deploys to production.

---

## Key API Endpoints

| Area | Endpoints |
| --- | --- |
| Health & Config | `GET /api/health`, `GET /api/auth/config` |
| Auth & PIN | `POST /api/auth/send-otp`, `POST /api/auth/verify-otp`, `POST /api/auth/login-pin`, `GET /api/auth/pin/status`, `POST /api/auth/pin/set`, `DELETE /api/auth/pin`, `POST /api/auth/exchange`, `GET /api/auth/me`, `POST /api/auth/logout` |
| Tenant | `GET /api/tenant/dashboard`, `PATCH /api/tenant/profile`, `POST /api/tenant/profile/avatar`, CRUD `/api/tenant/dependents`, CRUD `/api/tenant/id-documents`, `POST /api/tenant/payments/scan`, `POST /api/tenant/payments/submit`, `POST /api/tenant/payments/{id}/share`, `POST /api/tenant/complaints`, `POST /api/tenant/ai-summary` |
| Owner | `GET /api/owner/dashboard`, CRUD `/api/owner/properties`, `/api/owner/invitations`, `PATCH /api/owner/tenants/{id}`, `/api/owner/bills`, `POST /api/owner/bills/generate-month`, `PATCH /api/owner/payments/{id}`, `PATCH /api/owner/id-documents/{id}`, `PATCH /api/owner/complaints/{id}`, CRUD `/api/owner/announcements`, `PUT /api/owner/settings`, `POST /api/owner/settings/qr`, `POST /api/owner/settings/test-whatsapp`, `POST /api/owner/ai-summary` |
| Files / QR | `GET /api/files/upi-qr` |

---

## Running Tests

```powershell
.\.venv\Scripts\python.exe -m pytest -v
```

Covers health & route contracts, cache-control headers, OTP-only registration enforcement, PIN `scrypt` hashing & current-PIN verification, HMAC `amr` cookies, role isolation guards, dynamic UPI QR PNG generation, AI Vision/summary parsing & graceful fallback, Android SMS Gateway dispatch, WhatsApp error formatting, and payment balance updates.

---

## Security Notes

- `.env` and `.venv/` are strictly excluded via `.gitignore`.
- Tenant government ID proofs and payment screenshots are stored in **private** Supabase Storage buckets and served only via authorized signed URLs.
- `public.user_security` (PIN hashes & lockout counters) has RLS enabled with privileges revoked from `anon` and `authenticated` roles (`service_role` only).
- All user-supplied values rendered in the frontend are HTML-escaped via `esc()`.

---

## License

Private / All rights reserved by the repository owner. Add a `LICENSE` file if you plan to open-source Tenura.
