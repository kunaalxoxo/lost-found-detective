"""FastAPI application entrypoint serving API routes and built SPA assets."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend.agents.orchestrator import DetectiveOrchestrator
from backend.config import Settings, get_settings
from backend.dependencies import build_repository
from backend.routers import health, items, matches, notifications, verifications
from backend.services.security import InMemoryRateLimiter
from backend.services.seed import seed_demo_data


async def _ensure_initialized(app: FastAPI, settings: Settings) -> None:
    """Idempotently initialize app state for both ASGI lifespan and serverless runtimes."""
    if getattr(app.state, "initialized", False):
        return
    lock: asyncio.Lock = getattr(app.state, "init_lock", None)
    if lock is None:
        lock = asyncio.Lock()
        app.state.init_lock = lock
    async with lock:
        if getattr(app.state, "initialized", False):
            return
        repo = build_repository(settings)
        orchestrator = DetectiveOrchestrator(settings=settings, repo=repo)
        app.state.settings = settings
        app.state.repo = repo
        app.state.orchestrator = orchestrator
        app.state.rate_limiter = InMemoryRateLimiter(
            max_requests=settings.rate_limit_requests,
            window_seconds=settings.rate_limit_window_seconds,
        )
        app.state.otp_rate_limiter = InMemoryRateLimiter(
            max_requests=5,
            window_seconds=60,
        )
        if settings.seed_demo:
            app.state.demo_tokens = await seed_demo_data(repo, orchestrator, settings)
        else:
            cleanup_fn = getattr(repo, "cleanup_prelaunch_test_data", None)
            if cleanup_fn is not None:
                await cleanup_fn()
            app.state.demo_tokens = {}
        app.state.initialized = True


def create_app(custom_settings: Settings | None = None) -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = custom_settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        await _ensure_initialized(app, settings)
        yield

    app = FastAPI(
        title="Lost & Found Detective",
        version="0.1.0",
        lifespan=lifespan,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["GET", "POST", "PATCH", "OPTIONS"],
        allow_headers=["Content-Type", "X-Reporter-Token", "Authorization"],
    )

    @app.middleware("http")
    async def ensure_state_and_security_headers(request: Request, call_next) -> Response:
        if not getattr(app.state, "initialized", False):
            await _ensure_initialized(app, settings)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["X-Frame-Options"] = "DENY"
        response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
        response.headers["Permissions-Policy"] = "geolocation=(self), camera=(), microphone=()"
        response.headers["Cross-Origin-Opener-Policy"] = "same-origin-allow-popups"
        return response

    app.include_router(health.router)
    app.include_router(items.router)
    app.include_router(matches.router)
    app.include_router(verifications.router)
    app.include_router(notifications.router)

    static_path = Path(settings.static_dir)
    if static_path.exists() and (static_path / "index.html").exists():
        assets_dir = static_path / "assets"
        if assets_dir.exists():
            app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        @app.get("/{full_path:path}", include_in_schema=False)
        async def serve_spa(full_path: str) -> FileResponse:
            if full_path == "api" or full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API endpoint not found.")
            resolved_root = static_path.resolve()
            candidate = (static_path / full_path).resolve()
            if full_path and candidate.is_relative_to(resolved_root) and candidate.is_file():
                return FileResponse(candidate)
            return FileResponse(static_path / "index.html")

    return app


app = create_app()
