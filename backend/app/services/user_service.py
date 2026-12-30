import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.models.user import User
from app.schemas.auth import UserResponse
from app.schemas.user import UserProfileUpdate, UserPublicProfile, UserSearchResponse


def _escape_like_pattern(value: str) -> str:
    """Escape SQL LIKE/ILIKE wildcards so literal characters like '_' or '%' match safely."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def update_current_user_profile(
    db: Session,
    user: User,
    payload: UserProfileUpdate,
) -> UserResponse:
    """Update editable profile fields for the authenticated user."""
    fields_to_update = payload.model_fields_set

    if "username" in fields_to_update and payload.username is not None:
        if payload.username != user.username:
            existing = db.scalar(
                select(User.id).where(User.username == payload.username, User.id != user.id)
            )
            if existing:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail="This username is already taken.",
                )
            user.username = payload.username

    if "display_name" in fields_to_update and payload.display_name is not None:
        user.display_name = payload.display_name

    if "bio" in fields_to_update:
        user.bio = payload.bio

    if "avatar_url" in fields_to_update:
        user.avatar_url = payload.avatar_url

    if "is_online" in fields_to_update and payload.is_online is not None:
        user.is_online = payload.is_online

    user.last_seen = datetime.now(timezone.utc)

    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Username is already in use.",
        ) from exc

    db.refresh(user)
    return UserResponse.model_validate(user)


def search_users(
    db: Session,
    current_user_id: uuid.UUID,
    search: str = "",
    online_only: bool = False,
    limit: int = 20,
    offset: int = 0,
) -> UserSearchResponse:
    """Search registered users by username or display name with prefix relevance and pagination."""
    filters = [User.id != current_user_id]
    if online_only:
        filters.append(User.is_online.is_(True))

    cleaned = search.strip()
    if cleaned.startswith("@"):
        cleaned = cleaned[1:].strip()

    order_clauses = []

    if cleaned:
        escaped = _escape_like_pattern(cleaned)
        contains_pattern = f"%{escaped}%"
        prefix_pattern = f"{escaped}%"

        filters.append(
            or_(
                User.username.ilike(contains_pattern, escape="\\"),
                User.display_name.ilike(contains_pattern, escape="\\"),
            )
        )

        # Prioritize exact/prefix username or display name matches first
        relevance_rank = case(
            (User.username.ilike(prefix_pattern, escape="\\"), 0),
            (User.display_name.ilike(prefix_pattern, escape="\\"), 1),
            else_=2,
        )
        order_clauses.append(relevance_rank.asc())

    order_clauses.extend([User.is_online.desc(), User.display_name.asc()])

    total = db.scalar(select(func.count(User.id)).where(*filters)) or 0

    stmt = (
        select(User)
        .where(*filters)
        .order_by(*order_clauses)
        .offset(offset)
        .limit(limit)
    )
    users = db.scalars(stmt).all()

    return UserSearchResponse(
        items=[UserPublicProfile.model_validate(u) for u in users],
        total=total,
        limit=limit,
        offset=offset,
    )


def get_user_public_profile(db: Session, user_id: uuid.UUID) -> UserPublicProfile:
    """Fetch a single user's public profile by ID."""
    user = db.scalar(select(User).where(User.id == user_id))
    if not user:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found.",
        )
    return UserPublicProfile.model_validate(user)
