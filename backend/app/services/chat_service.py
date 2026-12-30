import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.conversation import Conversation, ConversationMember, Message
from app.models.user import User
from app.schemas.chat import (
    ConversationPreviewMessage,
    ConversationResponse,
    MarkReadResponse,
    MessageListResponse,
    MessageResponse,
)
from app.schemas.user import UserPublicProfile


def _make_direct_key(user_a: uuid.UUID, user_b: uuid.UUID) -> str:
    ordered = sorted([str(user_a), str(user_b)])
    return f"{ordered[0]}:{ordered[1]}"


def _require_membership(
    db: Session,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> tuple[Conversation, ConversationMember]:
    conversation = db.scalar(select(Conversation).where(Conversation.id == conversation_id))
    if not conversation:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Conversation not found.",
        )

    member = db.scalar(
        select(ConversationMember).where(
            ConversationMember.conversation_id == conversation_id,
            ConversationMember.user_id == user_id,
        )
    )
    if not member:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You are not a member of this conversation.",
        )

    return conversation, member


def _serialize_conversation(
    db: Session,
    conversation: Conversation,
    current_user_id: uuid.UUID,
) -> ConversationResponse:
    my_member: ConversationMember | None = None
    other_member: ConversationMember | None = None

    for member in conversation.members:
        if member.user_id == current_user_id:
            my_member = member
        elif other_member is None:
            other_member = member

    last_msg = db.scalar(
        select(Message)
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc())
        .limit(1)
    )

    unread_filters = [
        Message.conversation_id == conversation.id,
        Message.sender_id != current_user_id,
    ]
    if my_member and my_member.last_read_at is not None:
        unread_filters.append(Message.created_at > my_member.last_read_at)

    unread_count = db.scalar(select(func.count(Message.id)).where(*unread_filters)) or 0

    other_user_profile = (
        UserPublicProfile.model_validate(other_member.user)
        if other_member and other_member.user
        else None
    )

    return ConversationResponse(
        id=conversation.id,
        is_group=conversation.is_group,
        name=conversation.name,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        other_user=other_user_profile,
        other_last_read_at=other_member.last_read_at if other_member else None,
        last_message=ConversationPreviewMessage.model_validate(last_msg) if last_msg else None,
        unread_count=unread_count,
    )


def get_or_create_direct_conversation(
    db: Session,
    current_user: User,
    recipient_id: uuid.UUID,
) -> ConversationResponse:
    """Get an existing 1-on-1 conversation or create one atomically."""
    if recipient_id == current_user.id:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot start a conversation with yourself.",
        )

    recipient = db.scalar(select(User).where(User.id == recipient_id))
    if not recipient:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Recipient user not found.",
        )

    direct_key = _make_direct_key(current_user.id, recipient.id)
    stmt = (
        select(Conversation)
        .options(selectinload(Conversation.members).selectinload(ConversationMember.user))
        .where(Conversation.direct_key == direct_key)
    )
    conversation = db.scalar(stmt)

    if not conversation:
        now = datetime.now(timezone.utc)
        conversation = Conversation(
            is_group=False,
            direct_key=direct_key,
            created_by=current_user.id,
            created_at=now,
            updated_at=now,
        )
        db.add(conversation)
        db.flush()
        db.add_all(
            [
                ConversationMember(
                    conversation_id=conversation.id,
                    user_id=current_user.id,
                    joined_at=now,
                    last_read_at=now,
                ),
                ConversationMember(
                    conversation_id=conversation.id,
                    user_id=recipient.id,
                    joined_at=now,
                ),
            ]
        )
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
        conversation = db.scalar(stmt)

    if not conversation:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to initialize conversation.",
        )

    return _serialize_conversation(db, conversation, current_user.id)


def list_user_conversations(db: Session, current_user_id: uuid.UUID) -> list[ConversationResponse]:
    """Return all conversations the user participates in, ordered by recent activity."""
    stmt = (
        select(Conversation)
        .join(ConversationMember, ConversationMember.conversation_id == Conversation.id)
        .options(selectinload(Conversation.members).selectinload(ConversationMember.user))
        .where(ConversationMember.user_id == current_user_id)
        .order_by(Conversation.updated_at.desc())
    )
    conversations = db.scalars(stmt).unique().all()
    return [_serialize_conversation(db, conv, current_user_id) for conv in conversations]


def get_conversation_messages(
    db: Session,
    conversation_id: uuid.UUID,
    current_user_id: uuid.UUID,
    limit: int = 50,
    before: datetime | None = None,
) -> MessageListResponse:
    """Fetch paginated message history ordered oldest-to-newest."""
    _require_membership(db, conversation_id, current_user_id)

    filters = [Message.conversation_id == conversation_id]
    if before is not None:
        filters.append(Message.created_at < before)

    rows = db.scalars(
        select(Message)
        .where(*filters)
        .order_by(Message.created_at.desc())
        .limit(limit + 1)
    ).all()

    has_more = len(rows) > limit
    page_rows = list(reversed(rows[:limit]))
    items = [MessageResponse.model_validate(msg) for msg in page_rows]
    next_cursor = items[0].created_at if has_more and items else None

    return MessageListResponse(
        items=items,
        has_more=has_more,
        next_cursor=next_cursor,
    )


def create_message(
    db: Session,
    conversation_id: uuid.UUID,
    sender_id: uuid.UUID,
    content: str = "",
    delivered_now: bool = False,
    message_type: str = "text",
    attachment_url: str | None = None,
    attachment_name: str | None = None,
    attachment_mime_type: str | None = None,
    attachment_size: int | None = None,
) -> tuple[MessageResponse, list[uuid.UUID]]:
    """Persist a new text or attachment message and return it with participant user IDs."""
    cleaned = (content or "").strip()
    if not cleaned and not attachment_url:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Message must include text content or an attachment.",
        )
    if len(cleaned) > 4000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Message content must not exceed 4000 characters.",
        )
    if message_type not in {"text", "image", "file"}:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid message_type.",
        )

    conversation, sender_member = _require_membership(db, conversation_id, sender_id)
    now = datetime.now(timezone.utc)

    message = Message(
        conversation_id=conversation.id,
        sender_id=sender_id,
        content=cleaned,
        message_type=message_type,
        attachment_url=attachment_url,
        attachment_name=attachment_name,
        attachment_mime_type=attachment_mime_type,
        attachment_size=attachment_size,
        created_at=now,
        delivered_at=now if delivered_now else None,
    )
    conversation.updated_at = now
    sender_member.last_read_at = now

    db.add(message)
    db.commit()
    db.refresh(message)

    member_ids = list(
        db.scalars(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conversation.id
            )
        ).all()
    )

    return MessageResponse.model_validate(message), member_ids


def mark_message_delivered(
    db: Session,
    message_id: uuid.UUID,
    recipient_user_id: uuid.UUID,
) -> tuple[uuid.UUID, uuid.UUID, datetime] | None:
    """Mark a single message delivered when received by a non-sender participant."""
    message = db.scalar(select(Message).where(Message.id == message_id))
    if not message or message.sender_id == recipient_user_id:
        return None

    is_member = db.scalar(
        select(ConversationMember.id).where(
            ConversationMember.conversation_id == message.conversation_id,
            ConversationMember.user_id == recipient_user_id,
        )
    )
    if not is_member:
        return None

    if message.delivered_at is None:
        now = datetime.now(timezone.utc)
        message.delivered_at = now
        db.commit()
        return message.conversation_id, message.sender_id, now

    return message.conversation_id, message.sender_id, message.delivered_at


def mark_pending_messages_delivered(
    db: Session,
    recipient_user_id: uuid.UUID,
) -> list[tuple[uuid.UUID, uuid.UUID, list[uuid.UUID], datetime]]:
    """Mark all undelivered messages for recipient_user_id as delivered on WebSocket connect."""
    conv_ids = list(
        db.scalars(
            select(ConversationMember.conversation_id).where(
                ConversationMember.user_id == recipient_user_id
            )
        ).all()
    )
    if not conv_ids:
        return []

    pending = list(
        db.scalars(
            select(Message).where(
                Message.conversation_id.in_(conv_ids),
                Message.sender_id != recipient_user_id,
                Message.delivered_at.is_(None),
            )
        ).all()
    )
    if not pending:
        return []

    now = datetime.now(timezone.utc)
    grouped: dict[tuple[uuid.UUID, uuid.UUID], list[uuid.UUID]] = {}
    for msg in pending:
        msg.delivered_at = now
        grouped.setdefault((msg.conversation_id, msg.sender_id), []).append(msg.id)

    db.commit()
    return [
        (conv_id, sender_id, msg_ids, now)
        for (conv_id, sender_id), msg_ids in grouped.items()
    ]


def mark_conversation_read(
    db: Session,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> tuple[MarkReadResponse, list[uuid.UUID]]:
    """Update the caller's last_read_at timestamp and ensure incoming messages are marked delivered."""
    conversation, member = _require_membership(db, conversation_id, user_id)
    now = datetime.now(timezone.utc)
    member.last_read_at = now

    undelivered = db.scalars(
        select(Message).where(
            Message.conversation_id == conversation.id,
            Message.sender_id != user_id,
            Message.delivered_at.is_(None),
        )
    ).all()
    for msg in undelivered:
        msg.delivered_at = now

    db.commit()

    member_ids = list(
        db.scalars(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conversation.id
            )
        ).all()
    )

    return (
        MarkReadResponse(
            conversation_id=conversation.id,
            user_id=user_id,
            last_read_at=now,
        ),
        member_ids,
    )


def get_conversation_member_ids(
    db: Session,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> list[uuid.UUID]:
    """Verify membership and return participant user IDs for a conversation."""
    _require_membership(db, conversation_id, user_id)
    return list(
        db.scalars(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conversation_id
            )
        ).all()
    )
