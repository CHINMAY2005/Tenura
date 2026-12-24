"""Tenura FastAPI application entrypoint."""

from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.routers import auth, files, owner, tenant

BASE_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = BASE_DIR / "static"

app = FastAPI(
    title="Tenura — Property & Tenant Management Platform",
    version="0.1.0",
    docs_url="/api/docs",
    redoc_url=None,
)


@app.middleware("http")
async def disable_stale_asset_cache(request: Request, call_next):
    """Prevent browsers from serving stale SPA HTML, JS modules, or CSS after updates."""
    response = await call_next(request)
    path = request.url.path
    if not path.startswith("/api/"):
        if (
            path.endswith((".js", ".css", ".html"))
            or path in ("/", "/login", "/signin", "/register", "/setup-pin", "/tenant", "/owner", "/auth/callback")
        ):
            response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
            response.headers["Pragma"] = "no-cache"
            response.headers["Expires"] = "0"
    return response


app.include_router(auth.router)
app.include_router(tenant.router)
app.include_router(owner.router)
app.include_router(files.router)

app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


@app.get("/api/health")
async def health_check() -> dict[str, str]:
    return {"status": "ok", "service": "tenura"}


def _serve_spa() -> FileResponse:
    return FileResponse(str(STATIC_DIR / "index.html"))


@app.get("/")
@app.get("/login")
@app.get("/signin")
@app.get("/register")
@app.get("/setup-pin")
@app.get("/tenant")
@app.get("/owner")
@app.get("/auth/callback")
async def spa_entry() -> FileResponse:
    return _serve_spa()
