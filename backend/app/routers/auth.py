from fastapi import APIRouter, Depends, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.auth import (
    AuthResponse,
    GoogleAuthRequest,
    LoginRequest,
    RegisterRequest,
    UserResponse,
)
from app.services.auth_service import (
    authenticate_user,
    authenticate_with_google,
    mark_user_offline,
    register_user,
)
from app.websocket.manager import manager

router = APIRouter(prefix="/api/auth", tags=["Authentication"])


@router.post("/register", response_model=AuthResponse, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterRequest, db: Session = Depends(get_db)) -> AuthResponse:
    """Register a new local user with email, username, display name, and bcrypt-hashed password."""
    return register_user(db, payload)


@router.post("/login", response_model=AuthResponse)
def login(payload: LoginRequest, db: Session = Depends(get_db)) -> AuthResponse:
    """Authenticate an existing user with email/username and password."""
    return authenticate_user(db, payload)


@router.post("/google", response_model=AuthResponse)
def google_login(payload: GoogleAuthRequest, db: Session = Depends(get_db)) -> AuthResponse:
    """Authenticate or register a user using a verified Google ID token or access token."""
    return authenticate_with_google(
        db,
        credential=payload.credential,
        access_token=payload.access_token,
    )


@router.get("/me", response_model=UserResponse)
def read_current_user(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Return the authenticated user's profile."""
    return UserResponse.model_validate(current_user)


@router.post("/logout", status_code=status.HTTP_204_NO_CONTENT)
async def logout(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> None:
    """Mark the current user offline on logout and broadcast presence."""
    mark_user_offline(db, current_user)
    await manager.broadcast(
        {
            "type": "user_presence",
            "user_id": str(current_user.id),
            "is_online": False,
            "last_seen": current_user.last_seen.isoformat(),
        },
        exclude_user_id=current_user.id,
    )
