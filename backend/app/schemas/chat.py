import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from app.schemas.user import UserPublicProfile


class DirectConversationCreate(BaseModel):
    """Request to open or retrieve a 1-on-1 conversation with another user."""

    recipient_id: uuid.UUID


class MessageCreate(BaseModel):
    """Request payload for creating a text, image, or file chat message."""

    content: str = Field(default="", max_length=4000)
    message_type: Literal["text", "image", "file"] = "text"
    attachment_url: str | None = Field(default=None, max_length=500)
    attachment_name: str | None = Field(default=None, max_length=255)
    attachment_mime_type: str | None = Field(default=None, max_length=120)
    attachment_size: int | None = Field(default=None, ge=0)

    @field_validator("content")
    @classmethod
    def clean_content(cls, value: str) -> str:
        return value.strip()

    @model_validator(mode="after")
    def validate_text_or_attachment(self) -> "MessageCreate":
        if not self.content and not self.attachment_url:
            raise ValueError("Message must include text content or an attachment.")
        return self


class MessageResponse(BaseModel):
    """Serialized message returned by REST APIs and WebSocket broadcasts."""

    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID
    content: str
    message_type: str
    attachment_url: str | None = None
    attachment_name: str | None = None
    attachment_mime_type: str | None = None
    attachment_size: int | None = None
    created_at: datetime
    delivered_at: datetime | None = None
    edited_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class ConversationPreviewMessage(BaseModel):
    """Compact preview of the latest message in a conversation."""

    id: uuid.UUID
    sender_id: uuid.UUID
    content: str
    message_type: str
    attachment_name: str | None = None
    created_at: datetime
    delivered_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)


class ConversationResponse(BaseModel):
    """Conversation summary item for the sidebar and chat header."""

    id: uuid.UUID
    is_group: bool
    name: str | None = None
    created_at: datetime
    updated_at: datetime
    other_user: UserPublicProfile | None = None
    other_last_read_at: datetime | None = None
    last_message: ConversationPreviewMessage | None = None
    unread_count: int = 0


class MessageListResponse(BaseModel):
    """Paginated message history ordered chronologically (oldest to newest)."""

    items: list[MessageResponse]
    has_more: bool
    next_cursor: datetime | None = None


class MarkReadResponse(BaseModel):
    """Response confirming conversation messages were marked as read."""

    conversation_id: uuid.UUID
    user_id: uuid.UUID
    last_read_at: datetime
