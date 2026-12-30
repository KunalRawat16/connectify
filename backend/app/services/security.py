from datetime import datetime, timedelta, timezone
from typing import Any

import bcrypt
import jwt
import requests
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
        "type": "access",
        "iat": int(now.timestamp()),
        "exp": int(expire.timestamp()),
    }
    if extra_claims:
        payload.update(extra_claims)
    return jwt.encode(payload, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)


def decode_access_token(token: str) -> dict[str, Any]:
    """Decode and validate a Connectify JWT access token."""
    try:
        payload = jwt.decode(
            token,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            options={"require": ["sub", "exp"]},
        )
    except jwt.PyJWTError as exc:
        raise InvalidTokenError("Invalid or expired authentication token.") from exc

    token_type = payload.get("type")
    if token_type is not None and token_type != "access":
        raise InvalidTokenError("Invalid authentication token type.")

    return payload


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


def verify_google_access_token(access_token: str) -> dict[str, Any]:
    """Verify a Google OAuth2 access token against GOOGLE_CLIENT_ID and fetch verified userinfo."""
    if not settings.GOOGLE_CLIENT_ID:
        raise InvalidTokenError("Google Sign-In is not configured on the server.")

    try:
        tokeninfo_resp = requests.get(
            "https://oauth2.googleapis.com/tokeninfo",
            params={"access_token": access_token},
            timeout=10,
        )
    except requests.RequestException as exc:
        raise InvalidTokenError("Unable to reach Google to verify your session.") from exc

    if tokeninfo_resp.status_code != 200:
        raise InvalidTokenError("Invalid or expired Google access token.")

    token_info = tokeninfo_resp.json()
    audience = token_info.get("aud") or token_info.get("azp")
    if audience != settings.GOOGLE_CLIENT_ID:
        raise InvalidTokenError("Google access token was not issued for this application.")

    try:
        userinfo_resp = requests.get(
            "https://www.googleapis.com/oauth2/v3/userinfo",
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=10,
        )
    except requests.RequestException as exc:
        raise InvalidTokenError("Unable to fetch Google account profile.") from exc

    if userinfo_resp.status_code != 200:
        raise InvalidTokenError("Could not retrieve Google account profile.")

    user_info = userinfo_resp.json()
    if not user_info.get("email_verified"):
        raise InvalidTokenError("Google account email is not verified.")

    if not user_info.get("sub") or not user_info.get("email"):
        raise InvalidTokenError("Google profile is missing required user claims.")

    return user_info
