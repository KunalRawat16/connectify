import re
import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

USERNAME_PATTERN = re.compile(r"^[a-zA-Z0-9_.-]{3,30}$")
PASSWORD_UPPER_PATTERN = re.compile(r"[A-Z]")
PASSWORD_LOWER_PATTERN = re.compile(r"[a-z]")
PASSWORD_DIGIT_PATTERN = re.compile(r"\d")
PASSWORD_SPECIAL_PATTERN = re.compile(r"[\W_]")


class RegisterRequest(BaseModel):
    """Payload for local email/password user registration."""

    display_name: str = Field(..., min_length=1, max_length=100)
    username: str = Field(..., min_length=3, max_length=30)
    email: EmailStr
    password: str = Field(..., min_length=8, max_length=72)

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Display name cannot be empty.")
        return cleaned

    @field_validator("username")
    @classmethod
    def validate_username(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not USERNAME_PATTERN.match(cleaned):
            raise ValueError(
                "Username must be 3-30 characters and contain only letters, numbers, '.', '_', or '-'."
            )
        return cleaned

    @field_validator("email")
    @classmethod
    def normalize_email(cls, value: EmailStr) -> str:
        return str(value).strip().lower()

    @field_validator("password")
    @classmethod
    def validate_password_strength(cls, value: str) -> str:
        if len(value.encode("utf-8")) > 72:
            raise ValueError("Password must not exceed 72 bytes.")
        if not (
            PASSWORD_UPPER_PATTERN.search(value)
            and PASSWORD_LOWER_PATTERN.search(value)
            and PASSWORD_DIGIT_PATTERN.search(value)
            and PASSWORD_SPECIAL_PATTERN.search(value)
        ):
            raise ValueError(
                "Password must contain at least one uppercase letter, lowercase letter, number, and special character."
            )
        return value


class LoginRequest(BaseModel):
    """Payload for standard email/username + password login."""

    identifier: str = Field(..., min_length=1, max_length=255, description="Email address or username")
    password: str = Field(..., min_length=1, max_length=72)

    @field_validator("identifier")
    @classmethod
    def normalize_identifier(cls, value: str) -> str:
        cleaned = value.strip().lower()
        if not cleaned:
            raise ValueError("Email or username is required.")
        return cleaned


class GoogleAuthRequest(BaseModel):
    """Payload carrying either a Google ID token credential or an OAuth2 access token."""

    credential: str | None = Field(default=None, min_length=10)
    access_token: str | None = Field(default=None, min_length=10)

    @model_validator(mode="after")
    def validate_token_present(self) -> "GoogleAuthRequest":
        if not self.credential and not self.access_token:
            raise ValueError("Either credential or access_token must be provided.")
        return self


class UserResponse(BaseModel):
    """Publicly safe user representation returned by auth endpoints."""

    id: uuid.UUID
    username: str
    email: str
    display_name: str
    auth_provider: str
    avatar_url: str | None = None
    bio: str | None = None
    is_online: bool
    last_seen: datetime
    created_at: datetime

    model_config = ConfigDict(from_attributes=True)


class AuthResponse(BaseModel):
    """Authentication response with Connectify JWT access token and user profile."""

    access_token: str
    token_type: str = "bearer"
    user: UserResponse
