import uuid
from datetime import datetime

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies import get_current_user
from app.models.user import User
from app.schemas.chat import (
    ConversationResponse,
    DirectConversationCreate,
    GroupConversationCreate,
    GroupConversationUpdate,
    GroupMembersAddRequest,
    MarkReadResponse,
    MessageCreate,
    MessageDeleteResponse,
    MessageListResponse,
    MessageResponse,
)
from app.services.chat_service import (
    add_group_members,
    create_group_conversation,
    create_message,
    delete_message,
    get_conversation_detail,
    get_conversation_member_ids,
    get_conversation_messages,
    get_or_create_direct_conversation,
    list_user_conversations,
    mark_conversation_read,
    remove_group_member,
    update_group_conversation,
)
from app.websocket.manager import manager

router = APIRouter(
    prefix="/api/conversations",
    tags=["Conversations & Messaging"],
    dependencies=[Depends(get_current_user)],
)


async def _broadcast_group_update(
    serialized_by_user: dict[uuid.UUID, ConversationResponse],
    system_message: MessageResponse | None,
    recipient_ids: list[uuid.UUID],
) -> None:
    for uid in recipient_ids:
        conv_payload = serialized_by_user.get(uid)
        if conv_payload:
            await manager.send_to_user(
                uid,
                {
                    "type": "conversation_updated",
                    "conversation": conv_payload.model_dump(mode="json"),
                },
            )
    if system_message is not None:
        await manager.send_to_users(
            recipient_ids,
            {
                "type": "new_message",
                "message": system_message.model_dump(mode="json"),
            },
        )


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


@router.post("/group", response_model=ConversationResponse, status_code=status.HTTP_201_CREATED)
async def create_group(
    payload: GroupConversationCreate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    """Create a named group conversation and notify all members in real time."""
    serialized_by_user, system_msg, member_ids = create_group_conversation(
        db,
        current_user=current_user,
        name=payload.name,
        member_ids=payload.member_ids,
    )
    other_ids = [uid for uid in member_ids if uid != current_user.id]
    await _broadcast_group_update(serialized_by_user, system_msg, other_ids)
    return serialized_by_user[current_user.id]


@router.get("/{conversation_id}", response_model=ConversationResponse)
def get_conversation(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    """Retrieve a single conversation's details and member list."""
    return get_conversation_detail(db, conversation_id, current_user.id)


@router.patch("/{conversation_id}", response_model=ConversationResponse)
async def rename_group(
    conversation_id: uuid.UUID,
    payload: GroupConversationUpdate,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    """Rename a group conversation (admin only)."""
    serialized_by_user, system_msg, member_ids = update_group_conversation(
        db,
        conversation_id=conversation_id,
        current_user=current_user,
        name=payload.name,
    )
    await _broadcast_group_update(serialized_by_user, system_msg, member_ids)
    return serialized_by_user[current_user.id]


@router.post("/{conversation_id}/members", response_model=ConversationResponse)
async def add_members(
    conversation_id: uuid.UUID,
    payload: GroupMembersAddRequest,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse:
    """Add members to a group conversation (admin only)."""
    serialized_by_user, system_msg, member_ids = add_group_members(
        db,
        conversation_id=conversation_id,
        current_user=current_user,
        member_ids=payload.member_ids,
    )
    await _broadcast_group_update(serialized_by_user, system_msg, member_ids)
    return serialized_by_user[current_user.id]


@router.delete("/{conversation_id}/members/{user_id}", response_model=ConversationResponse | None)
async def remove_member_or_leave(
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> ConversationResponse | Response:
    """Leave a group or (for admins) remove another member."""
    serialized_by_user, system_msg, remaining_ids = remove_group_member(
        db,
        conversation_id=conversation_id,
        current_user=current_user,
        target_user_id=user_id,
    )

    await manager.send_to_user(
        user_id,
        {
            "type": "conversation_removed",
            "conversation_id": str(conversation_id),
        },
    )

    if remaining_ids:
        await _broadcast_group_update(serialized_by_user, system_msg, remaining_ids)

    if current_user.id in serialized_by_user:
        return serialized_by_user[current_user.id]
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get("/{conversation_id}/messages", response_model=MessageListResponse)
def list_messages(
    conversation_id: uuid.UUID,
    limit: int = Query(default=50, ge=1, le=100),
    before: datetime | None = Query(default=None),
    before_id: uuid.UUID | None = Query(default=None),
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
        before_id=before_id,
    )


@router.post(
    "/{conversation_id}/messages",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
)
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


@router.delete(
    "/{conversation_id}/messages/{message_id}",
    response_model=MessageDeleteResponse,
)
async def delete_chat_message(
    conversation_id: uuid.UUID,
    message_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MessageDeleteResponse:
    """Delete a message sent by the authenticated user and notify conversation participants."""
    responses_by_user, member_ids = delete_message(
        db,
        conversation_id=conversation_id,
        message_id=message_id,
        current_user_id=current_user.id,
    )
    for uid in member_ids:
        payload = responses_by_user.get(uid)
        if payload:
            await manager.send_to_user(
                uid,
                {
                    "type": "message_deleted",
                    **payload.model_dump(mode="json"),
                },
            )
    return responses_by_user[current_user.id]


@router.post("/{conversation_id}/read", response_model=MarkReadResponse)
async def mark_read(
    conversation_id: uuid.UUID,
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> MarkReadResponse:
    """Mark all messages in the conversation as read and notify participants."""
    receipt, member_ids = mark_conversation_read(db, conversation_id, current_user.id)
    await manager.send_to_users(
        member_ids,
        {
            "type": "read_receipt",
            **receipt.model_dump(mode="json"),
        },
    )
    return receipt
