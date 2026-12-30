import uuid

from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.auth import UserResponse
from app.schemas.user import UserProfileUpdate, UserPublicProfile, UserSearchResponse
from app.services.user_service import (
    get_user_public_profile,
    search_users,
    update_current_user_profile,
)
from app.websocket.manager import manager

router = APIRouter(
    prefix="/api/users",
    tags=["Users & Profile"],
    dependencies=[Depends(get_current_user)],
)


@router.get("/me", response_model=UserResponse)
def get_my_profile(current_user: User = Depends(get_current_user)) -> UserResponse:
    """Return the authenticated user's complete profile."""
    return UserResponse.model_validate(current_user)


@router.patch("/me", response_model=UserResponse)
async def patch_my_profile(
    payload: UserProfileUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserResponse:
    """Update the authenticated user's profile details."""
    updated = update_current_user_profile(db, current_user, payload)
    if "is_online" in payload.model_fields_set and payload.is_online is not None:
        await manager.broadcast(
            {
                "type": "user_presence",
                "user_id": str(current_user.id),
                "is_online": updated.is_online,
                "last_seen": updated.last_seen.isoformat(),
            },
            exclude_user_id=current_user.id,
        )
    return updated


@router.get("", response_model=UserSearchResponse)
def list_users(
    search: str = Query(default="", max_length=100),
    online_only: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=50),
    offset: int = Query(default=0, ge=0),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserSearchResponse:
    """Search registered users by username or display name with pagination."""
    return search_users(
        db,
        current_user_id=current_user.id,
        search=search,
        online_only=online_only,
        limit=limit,
        offset=offset,
    )


@router.get("/{user_id}", response_model=UserPublicProfile)
def get_user_profile(
    user_id: uuid.UUID,
    _: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> UserPublicProfile:
    """Retrieve a user's public profile by UUID."""
    return get_user_public_profile(db, user_id)
