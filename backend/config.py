"""Application configuration with environment and Google Secret Manager support."""

from __future__ import annotations

import logging
import os
from functools import lru_cache
from typing import Literal

from pydantic import AliasChoices, Field
from pydantic_settings import BaseSettings, SettingsConfigDict

logger = logging.getLogger(__name__)


def _fetch_gcp_secret(project_id: str, secret_id: str) -> str | None:
    """Fetch the latest secret version from Google Cloud Secret Manager."""
    if not project_id:
        return None
    try:
        from google.cloud import secretmanager

        client = secretmanager.SecretManagerServiceClient()
        name = f"projects/{project_id}/secrets/{secret_id}/versions/latest"
        response = client.access_secret_version(request={"name": name})
        return response.payload.data.decode("utf-8").strip()
    except Exception as exc:  # noqa: BLE001
        logger.warning("Secret Manager lookup failed for %s: %s", secret_id, exc)
        return None


class Settings(BaseSettings):
    """Typed runtime settings loaded from environment variables or Secret Manager."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        populate_by_name=True,
    )

    app_env: str = Field(default="development")
    port: int = Field(default=8080)
    static_dir: str = Field(default="frontend/dist")
    allowed_origins: str = Field(default="http://localhost:5173,http://localhost:8080")

    # Gemini models (configurable via env)
    gemini_api_key: str = Field(default="")
    gemini_fast_model: str = Field(default="gemini-3.5-flash-lite")
    gemini_reasoning_model: str = Field(default="gemini-4-hydrogen")
    gemini_embedding_model: str = Field(default="gemini-embedding-2")

    # Google Cloud
    google_cloud_project: str = Field(default="")
    storage_backend: Literal["auto", "memory", "firestore"] = Field(default="auto")
    use_firestore: bool = Field(default=False)
    use_secret_manager: bool = Field(default=False)
    firebase_service_account_json: str = Field(
        default="",
        validation_alias=AliasChoices(
            "FIREBASE_SERVICE_ACCOUNT_JSON",
            "GOOGLE_APPLICATION_CREDENTIALS_JSON",
        ),
    )

    # Security & Rate Limiting
    hmac_secret: str = Field(
        default="dev-only-change-me-in-production-32bytes",
        validation_alias=AliasChoices("APP_SECRET_KEY", "HMAC_SECRET", "hmac_secret"),
    )
    rate_limit_requests: int = Field(default=60)
    rate_limit_window_seconds: int = Field(default=60)
    agent_timeout_seconds: float = Field(default=20.0)
    seed_demo: bool = Field(default=False)

    @property
    def is_firestore(self) -> bool:
        """Return True when Firestore persistence is explicitly enabled or configured."""
        if self.storage_backend == "memory":
            return False
        if self.storage_backend == "firestore" or self.use_firestore:
            return True
        return bool(self.firebase_service_account_json.strip())

    @property
    def effective_storage_backend(self) -> Literal["memory", "firestore"]:
        """Return normalized active storage backend name."""
        return "firestore" if self.is_firestore else "memory"

    def resolve_secrets(self) -> None:
        """Load, strip, validate, and export secrets for Google GenAI and ADK."""
        self.google_cloud_project = self.google_cloud_project.strip()
        self.gemini_api_key = self.gemini_api_key.strip()
        self.hmac_secret = self.hmac_secret.strip()
        self.firebase_service_account_json = self.firebase_service_account_json.strip()

        if self.use_secret_manager and self.google_cloud_project:
            if not self.gemini_api_key:
                secret_key = _fetch_gcp_secret(self.google_cloud_project, "GEMINI_API_KEY")
                if secret_key:
                    self.gemini_api_key = secret_key.strip()
            if not self.hmac_secret or self.hmac_secret.startswith("dev-only-"):
                secret_hmac = _fetch_gcp_secret(
                    self.google_cloud_project, "APP_SECRET_KEY"
                ) or _fetch_gcp_secret(self.google_cloud_project, "HMAC_SECRET")
                if secret_hmac:
                    self.hmac_secret = secret_hmac.strip()

        if self.gemini_api_key:
            os.environ.setdefault("GOOGLE_API_KEY", self.gemini_api_key)
            os.environ.setdefault("GOOGLE_GENAI_USE_VERTEXAI", "FALSE")

        if self.is_firestore and (
            not self.hmac_secret or self.hmac_secret.startswith("dev-only-")
        ):
            raise ValueError(
                "APP_SECRET_KEY (or HMAC_SECRET) must be set to a non-default secret "
                "when STORAGE_BACKEND=firestore."
            )

    @property
    def cors_origins(self) -> list[str]:
        """Parse comma-separated CORS origins."""
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    settings = Settings()
    settings.resolve_secrets()
    return settings
