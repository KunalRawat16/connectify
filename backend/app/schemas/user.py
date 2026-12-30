import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.schemas.auth import USERNAME_PATTERN

HTTPS_URL_PATTERN = re.compile(r"^https://[^\s/$.?#].[^\s]*$", re.IGNORECASE)
LOCAL_HTTP_URL_PATTERN = re.compile(r"^http://(localhost|127\.0\.0\.1)(:\d+)?/[^\s]*$", re.IGNORECASE)
UPLOAD_PATH_PATTERN = re.compile(r"^/api/uploads/[a-f0-9]{32}(?:\.[a-z0-9]{1,10})?$")


class UserProfileUpdate(BaseModel):
    """Partial update payload for the authenticated user's profile."""

    display_name: str | None = Field(default=None, min_length=1, max_length=100)
    username: str | None = Field(default=None, min_length=3, max_length=30)
    bio: str | None = Field(default=None, max_length=300)
    avatar_url: str | None = Field(default=None, max_length=500)
    is_online: bool | None = None

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Display name cannot be empty.")
        return cleaned

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip().lower()
        if not USERNAME_PATTERN.match(cleaned):
            raise ValueError(
                "Username must be 3-30 characters and contain only letters, numbers, '.', '_', or '-'."
            )
        return cleaned

    @field_validator("bio")
    @classmethod
    def normalize_bio(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not (
            HTTPS_URL_PATTERN.match(cleaned)
            or UPLOAD_PATH_PATTERN.match(cleaned)
            or LOCAL_HTTP_URL_PATTERN.match(cleaned)
        ):
            raise ValueError("Avatar URL must start with https:// or be an uploaded photo.")
        return cleaned


class UserPublicProfile(BaseModel):
    """Public profile fields exposed when viewing or searching other users."""

    id: uuid.UUID
    username: str
    display_name: str
    avatar_url: str | None = None
    bio: str | None = None
    is_online: bool
    last_seen: datetime

    model_config = ConfigDict(from_attributes=True)


class UserSearchResponse(BaseModel):
    """Paginated search result for registered Connectify users."""

    items: list[UserPublicProfile]
    total: int
    limit: int
    offset: int
