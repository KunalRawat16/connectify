import re
import secrets
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.user import User
from app.schemas.auth import AuthResponse, LoginRequest, RegisterRequest, UserResponse
from app.services.security import (
    InvalidTokenError,
    create_access_token,
    hash_password,
    verify_google_access_token,
    verify_google_id_token,
    verify_password,
)


def _build_auth_response(user: User) -> AuthResponse:
    token = create_access_token(
        subject=str(user.id),
        extra_claims={"username": user.username, "auth_provider": user.auth_provider},
    )
    return AuthResponse(
        access_token=token,
        user=UserResponse.model_validate(user),
    )


def _generate_unique_username(db: Session, email: str, display_name: str) -> str:
    raw_base = email.split("@")[0] or display_name or "user"
    sanitized = re.sub(r"[^a-z0-9_.-]", "", raw_base.lower())[:22]
    if len(sanitized) < 3:
        sanitized = f"user_{sanitized}" if sanitized else "connectify_user"

    candidate = sanitized
    for _ in range(10):
        exists = db.scalar(select(User.id).where(User.username == candidate))
        if not exists:
            return candidate
        suffix = secrets.token_hex(2)
        candidate = f"{sanitized[:25]}_{suffix}"

    return f"user_{secrets.token_hex(5)}"


def register_user(db: Session, payload: RegisterRequest) -> AuthResponse:
    """Create a new local account with a bcrypt-hashed password and return a JWT."""
    existing_email = db.scalar(select(User).where(User.email == payload.email))
    if existing_email:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email already exists.",
        )

    existing_username = db.scalar(select(User).where(User.username == payload.username))
    if existing_username:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This username is already taken.",
        )

    now = datetime.now(timezone.utc)
    user = User(
        username=payload.username,
        email=payload.email,
        display_name=payload.display_name,
        password_hash=hash_password(payload.password),
        auth_provider="local",
        is_online=True,
        last_seen=now,
    )

    db.add(user)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="An account with this email or username already exists.",
        ) from exc

    db.refresh(user)
    return _build_auth_response(user)


def authenticate_user(db: Session, payload: LoginRequest) -> AuthResponse:
    """Authenticate an existing local user by email or username and return a JWT."""
    user = db.scalar(
        select(User).where(
            or_(User.email == payload.identifier, User.username == payload.identifier)
        )
    )

    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email/username or password.",
        )

    if not user.password_hash:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This account uses Google Sign-In. Please click Continue with Google.",
        )

    if not verify_password(payload.password, user.password_hash):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email/username or password.",
        )

    user.is_online = True
    user.last_seen = datetime.now(timezone.utc)
    db.commit()
    db.refresh(user)

    return _build_auth_response(user)


def authenticate_with_google(
    db: Session,
    credential: str | None = None,
    access_token: str | None = None,
) -> AuthResponse:
    """Verify a Google ID token or OAuth2 access token, provision/link the user, and return a JWT."""
    try:
        if credential:
            id_info = verify_google_id_token(credential)
        elif access_token:
            id_info = verify_google_access_token(access_token)
        else:
            raise InvalidTokenError("Missing Google authentication credential.")
    except InvalidTokenError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=str(exc),
        ) from exc

    google_sub = str(id_info["sub"])
    email = str(id_info["email"]).strip().lower()
    display_name = str(id_info.get("name") or email.split("@")[0]).strip()[:100]
    avatar_url = id_info.get("picture")
    now = datetime.now(timezone.utc)

    user = db.scalar(select(User).where(User.google_id == google_sub))

    if not user:
        user = db.scalar(select(User).where(User.email == email))
        if user:
            # Link verified Google account to the existing local account
            user.google_id = google_sub
            if user.auth_provider == "local":
                user.auth_provider = "both"
            if not user.avatar_url and avatar_url:
                user.avatar_url = avatar_url
        else:
            username = _generate_unique_username(db, email=email, display_name=display_name)
            user = User(
                username=username,
                email=email,
                display_name=display_name,
                password_hash=None,
                auth_provider="google",
                google_id=google_sub,
                avatar_url=avatar_url,
                is_online=True,
                last_seen=now,
            )
            db.add(user)

    user.is_online = True
    user.last_seen = now

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Could not complete Google sign-in due to an account conflict.",
        ) from exc

    db.refresh(user)
    return _build_auth_response(user)


def mark_user_offline(db: Session, user: User) -> None:
    """Update user presence on explicit logout."""
    user.is_online = False
    user.last_seen = datetime.now(timezone.utc)
    db.commit()
