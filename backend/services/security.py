"""Security utilities: upload validation, image blurring, HMAC tokens, PINs, rate limiting."""

from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import time
from collections import defaultdict, deque

from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
from PIL import Image, ImageFilter, UnidentifiedImageError

MAX_UPLOAD_BYTES = 2 * 1024 * 1024  # 2 MB hard cap

_MAGIC_SIGNATURES: dict[str, tuple[bytes, ...]] = {
    "image/jpeg": (b"\xff\xd8\xff",),
    "image/png": (b"\x89PNG\r\n\x1a\n",),
    "image/webp": (b"RIFF",),
}


class UploadValidationError(ValueError):
    """Raised when an uploaded image fails MIME, size, or magic-byte checks."""


def sanitize_text(text: str) -> str:
    """Strip control characters and normalize excessive whitespace."""
    cleaned = re.sub(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]", "", text)
    return re.sub(r"\s+", " ", cleaned).strip()


def validate_and_decode_image(image_b64: str, declared_mime: str | None) -> tuple[bytes, str]:
    """Validate base64 image payload against MIME type, size limit, and magic bytes.

    Returns the decoded raw image bytes and verified MIME type.
    """
    if not declared_mime or declared_mime not in _MAGIC_SIGNATURES:
        raise UploadValidationError("Unsupported or missing image MIME type.")

    payload = image_b64.strip()
    if payload.startswith("data:"):
        header, _, payload = payload.partition(",")
        if f"data:{declared_mime};base64" not in header.lower():
            raise UploadValidationError("Data URI header does not match declared MIME type.")

    try:
        raw_bytes = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise UploadValidationError("Invalid base64 image payload.") from exc

    if len(raw_bytes) == 0:
        raise UploadValidationError("Empty image payload.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise UploadValidationError("Image exceeds 2 MB maximum size limit.")

    signatures = _MAGIC_SIGNATURES[declared_mime]
    if not any(raw_bytes.startswith(sig) for sig in signatures):
        raise UploadValidationError("File magic bytes do not match declared MIME type.")
    if declared_mime == "image/webp" and raw_bytes[8:12] != b"WEBP":
        raise UploadValidationError("Invalid WebP container signature.")

    try:
        with Image.open(io.BytesIO(raw_bytes)) as img:
            img.verify()
    except (UnidentifiedImageError, OSError, ValueError) as exc:
        raise UploadValidationError("Corrupted or unreadable image file.") from exc

    return raw_bytes, declared_mime


def normalize_private_webp(raw_bytes: bytes, max_size: int = 1024) -> str:
    """Convert validated image bytes into a compact private WebP data URI."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        rgb.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
        buf = io.BytesIO()
        rgb.save(buf, format="WEBP", quality=82, method=4)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{encoded}"


def generate_blurred_webp_thumbnail(
    raw_bytes: bytes,
    max_size: int = 480,
    blur_radius: float = 18.0,
) -> str:
    """Generate a server-side Gaussian-blurred WebP thumbnail for public found items."""
    with Image.open(io.BytesIO(raw_bytes)) as img:
        rgb = img.convert("RGB")
        rgb.thumbnail((max_size, max_size), Image.Resampling.LANCZOS)
        blurred = rgb.filter(ImageFilter.GaussianBlur(radius=blur_radius))
        buf = io.BytesIO()
        blurred.save(buf, format="WEBP", quality=72, method=4)
    encoded = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/webp;base64,{encoded}"


def create_reporter_token(
    item_id: str,
    secret: str,
    nonce: str | None = None,
) -> str:
    """Create a signed HMAC-SHA256 reporter token bound to an item ID."""
    tok_nonce = nonce if nonce is not None else secrets.token_hex(8)
    message = f"{item_id}:{tok_nonce}".encode()
    sig = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return f"{item_id}.{tok_nonce}.{sig}"


def verify_reporter_token(token: str, item_id: str, secret: str) -> bool:
    """Verify a reporter token against an item ID in constant time."""
    parts = token.split(".")
    if len(parts) != 3:
        return False
    tok_item_id, nonce, provided_sig = parts
    if not hmac.compare_digest(tok_item_id, item_id):
        return False
    message = f"{tok_item_id}:{nonce}".encode()
    expected_sig = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).hexdigest()
    return hmac.compare_digest(provided_sig, expected_sig)


def hash_token(token: str) -> str:
    """Return SHA-256 hex digest of a token for safe storage and lookup."""
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def generate_handoff_pin() -> str:
    """Generate a cryptographically random 6-digit recovery PIN."""
    return f"{secrets.randbelow(1_000_000):06d}"


def hash_pin(pin: str, secret: str) -> str:
    """Compute keyed HMAC-SHA256 hash of a 6-digit PIN (never store plaintext PINs)."""
    return hmac.new(secret.encode("utf-8"), pin.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_pin(pin: str, expected_hash: str, secret: str) -> bool:
    """Verify a 6-digit PIN against its stored keyed hash in constant time."""
    actual = hash_pin(pin, secret)
    return hmac.compare_digest(actual, expected_hash)


class InMemoryRateLimiter:
    """Sliding-window rate limiter keyed by client IP or token."""

    def __init__(self, max_requests: int = 60, window_seconds: int = 60) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._buckets: dict[str, deque[float]] = defaultdict(deque)

    def allow(self, key: str) -> bool:
        """Return True if the request is within budget, False if rate-limited."""
        now = time.monotonic()
        cutoff = now - self.window_seconds
        bucket = self._buckets[key]
        while bucket and bucket[0] < cutoff:
            bucket.popleft()
        if len(bucket) >= self.max_requests:
            return False
        bucket.append(now)
        return True


_GOOGLE_AUTH_REQUEST = google_requests.Request()


def _resolve_firebase_project_id() -> str | None:
    for env_key in ("VITE_FIREBASE_PROJECT_ID", "GOOGLE_CLOUD_PROJECT", "GCP_PROJECT"):
        val = os.environ.get(env_key, "").strip()
        if val:
            return val
    sa_json = os.environ.get("FIREBASE_SERVICE_ACCOUNT_JSON", "").strip()
    if sa_json:
        try:
            parsed = json.loads(sa_json)
            if isinstance(parsed, dict) and parsed.get("project_id"):
                return str(parsed["project_id"]).strip()
        except ValueError:
            pass
    return None


def verify_firebase_bearer_token(authorization: str | None) -> str | None:
    """Verify a Firebase Auth ID token and return its verified lowercase email, or None."""
    if not authorization or not authorization.lower().startswith("bearer "):
        return None
    raw_token = authorization.split(" ", 1)[1].strip()
    if not raw_token:
        return None
    project_id = _resolve_firebase_project_id()
    if not project_id:
        return None
    try:
        decoded = google_id_token.verify_firebase_token(
            raw_token,
            _GOOGLE_AUTH_REQUEST,
            audience=project_id,
        )
    except Exception:
        return None
    if not decoded or not decoded.get("email_verified"):
        return None
    email = str(decoded.get("email", "")).strip().lower()
    return email or None
