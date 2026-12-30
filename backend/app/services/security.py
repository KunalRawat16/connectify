from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token

from app.config import get_settings

settings = get_settings()


class InvalidTokenError(Exception):
    """Raised when a Connectify JWT or Google ID token fails verification."""


def hash_password(plain_password: str) -> str:
    """Hash a plaintext password using bcrypt with a random salt."""
    password_bytes = plain_password.encode("utf-8")
    hashed = bcrypt.hashpw(password_bytes, bcrypt.gensalt(rounds=12))
    return hashed.decode("utf-8")


def verify_password(plain_password: str, password_hash: str) -> bool:
    """Verify a plaintext password against a stored bcrypt hash in constant time."""
    try:
        return bcrypt.checkpw(plain_password.encode("utf-8"), password_hash.encode("utf-8"))
    except ValueError:
        return False


def create_access_token(subject: str, extra_claims: dict[str, Any] | None = None) -> str:
    """Issue a signed JWT access token for an authenticated user."""
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    payload: dict[str, Any] = {
        "sub": subject,
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate a Connectify JWT access token."""
    try:
        return jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            options={"require": ["sub", "exp"]},
        )
    except jwt.PyJWTError as exc:
        raise InvalidTokenError("Invalid or expired authentication token.") from exc


def verify_google_id_token(credential: str) -> dict[str, Any]:
    """Verify a Google Identity Services ID token against the configured Web Client ID."""
    if not settings.GOOGLE_CLIENT_ID:
        raise InvalidTokenError("Google Sign-In is not configured on the server.")

    try:
        id_info = google_id_token.verify_oauth2_token(
            credential,
            google_requests.Request(),
            settings.GOOGLE_CLIENT_ID,
        )
    except ValueError as exc:
        raise InvalidTokenError("Invalid Google authentication credential.") from exc

    if id_info.get("iss") not in {"accounts.google.com", "https://accounts.google.com"}:
        raise InvalidTokenError("Invalid Google token issuer.")

    if not id_info.get("email_verified"):
        raise InvalidTokenError("Google account email is not verified.")

    if not id_info.get("sub") or not id_info.get("email"):
        raise InvalidTokenError("Google token is missing required user claims.")

    return id_info
