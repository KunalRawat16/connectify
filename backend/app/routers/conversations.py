import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.chat import (
    ConversationResponse,
    DirectConversationCreate,
    MarkReadResponse,
    MessageCreate,
    MessageListResponse,
    MessageResponse,
)
from app.services.chat_service import (
    create_message,
    get_conversation_member_ids,
    get_conversation_messages,
    get_or_create_direct_conversation,
    list_user_conversations,
    mark_conversation_read,
)
from app.websocket.manager import manager

router = APIRouter(prefix="/api/conversations", tags=["Conversations & Messaging"])


@router.get("", response_model=list[ConversationResponse])
def list_conversations(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> list[ConversationResponse]:
    """List the authenticated user's conversations sorted by recent activity."""
    return list_user_conversations(db, current_user.id)


@router.post("", response_model=ConversationResponse, status_code=status.HTTP_200_OK)
def create_or_get_direct_conversation(
    payload: DirectConversationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    """Create or retrieve a 1-on-1 conversation with the specified recipient."""
    return get_or_create_direct_conversation(db, current_user, payload.recipient_id)


@router.get("/{conversation_id}/messages", response_model=MessageListResponse)
def list_messages(
    conversation_id: uuid.UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before: datetime | None = Query(default=None),
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageListResponse:
    """Fetch paginated message history for a conversation."""
    return get_conversation_messages(
        db,
        conversation_id=conversation_id,
        current_user_id=current_user.id,
        limit=limit,
        before=before,
    )


@router.post("/{conversation_id}/messages", response_model=MessageResponse, status_code=status.HTTP_201_CREATED)
async def post_message(
    conversation_id: uuid.UUID,
    payload: MessageCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageResponse:
    """Persist a message via REST and broadcast it over WebSockets."""
    member_ids = get_conversation_member_ids(db, conversation_id, current_user.id)
    delivered_now = any(
        uid != current_user.id and manager.is_user_connected(uid) for uid in member_ids
    )
    message, member_ids = create_message(
        db,
        conversation_id=conversation_id,
        sender_id=current_user.id,
        content=payload.content,
        delivered_now=delivered_now,
        message_type=payload.message_type,
        attachment_url=payload.attachment_url,
        attachment_name=payload.attachment_name,
        attachment_mime_type=payload.attachment_mime_type,
        attachment_size=payload.attachment_size,
    )
    await manager.send_to_users(
        member_ids,
        {
            "type": "new_message",
            "message": message.model_dump(mode="json"),
        },
    )
    return message


@router.post("/{conversation_id}/read", response_model=MarkReadResponse)
async def mark_read(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MarkReadResponse:
    """Mark all messages in the conversation as read and notify the other participant."""
    receipt, member_ids = mark_conversation_read(db, conversation_id, current_user.id)
    await manager.send_to_users(
        member_ids,
        {
            "type": "read_receipt",
            **receipt.model_dump(mode="json"),
        },
    )
    return receipt
