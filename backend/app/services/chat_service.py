import uuid
from datetime import datetime, timezone

from fastapi import HTTPException, status
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.models.conversation import Conversation, ConversationMember, Message
from app.models.user import User
from app.services.upload_storage import STORED_FILENAME_PATTERN, UPLOAD_DIR
from app.schemas.chat import (
    ConversationPreviewMessage,
    ConversationResponse,
    GroupMemberProfile,
    MarkReadResponse,
    MessageDeleteResponse,
    MessageListResponse,
    MessageResponse,
)
from app.schemas.user import UserPublicProfile


def _make_direct_key(user_a: uuid.UUID, user_b: uuid.UUID) -> str:
    ordered = sorted([str(user_a), str(user_b)])
    return f"{ordered[0]}:{ordered[1]}"


def _normalize_dt(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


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


def _require_group_admin(
    db: Session,
    conversation_id: uuid.UUID,
    user_id: uuid.UUID,
) -> tuple[Conversation, ConversationMember]:
    conversation, member = _require_membership(db, conversation_id, user_id)
    if not conversation.is_group:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This action is only supported for group conversations.",
        )
    if member.role != "admin" and conversation.created_by != user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only group admins can perform this action.",
        )
    return conversation, member


def _serialize_message(message: Message) -> MessageResponse:
    sender = message.sender
    return MessageResponse(
        id=message.id,
        conversation_id=message.conversation_id,
        sender_id=message.sender_id,
        sender_display_name=sender.display_name if sender else None,
        sender_username=sender.username if sender else None,
        sender_avatar_url=sender.avatar_url if sender else None,
        content=message.content,
        message_type=message.message_type,
        attachment_url=message.attachment_url,
        attachment_name=message.attachment_name,
        attachment_mime_type=message.attachment_mime_type,
        attachment_size=message.attachment_size,
        created_at=message.created_at,
        delivered_at=message.delivered_at,
        edited_at=message.edited_at,
    )


def _serialize_preview_message(message: Message | None) -> ConversationPreviewMessage | None:
    if not message:
        return None
    return ConversationPreviewMessage(
        id=message.id,
        sender_id=message.sender_id,
        sender_display_name=message.sender.display_name if message.sender else None,
        content=message.content,
        message_type=message.message_type,
        attachment_name=message.attachment_name,
        created_at=message.created_at,
        delivered_at=message.delivered_at,
    )


def _compute_unread_count(
    db: Session,
    conversation_id: uuid.UUID,
    member: ConversationMember | None,
    user_id: uuid.UUID,
) -> int:
    unread_filters = [
        Message.conversation_id == conversation_id,
        Message.sender_id != user_id,
    ]
    if member and member.last_read_at is not None:
        unread_filters.append(Message.created_at > member.last_read_at)
    return db.scalar(select(func.count(Message.id)).where(*unread_filters)) or 0


def _serialize_conversation(
    db: Session,
    conversation: Conversation,
    current_user_id: uuid.UUID,
) -> ConversationResponse:
    my_member: ConversationMember | None = None
    other_member: ConversationMember | None = None
    other_last_read_candidates: list[datetime] = []
    member_profiles: list[GroupMemberProfile] = []

    for member in conversation.members:
        if member.user_id == current_user_id:
            my_member = member
        else:
            if other_member is None:
                other_member = member
            if member.last_read_at is not None:
                norm = _normalize_dt(member.last_read_at)
                if norm is not None:
                    other_last_read_candidates.append(norm)

        if member.user:
            member_profiles.append(
                GroupMemberProfile(
                    id=member.user.id,
                    username=member.user.username,
                    display_name=member.user.display_name,
                    avatar_url=member.user.avatar_url,
                    is_online=member.user.is_online,
                    last_seen=member.user.last_seen,
                    role=member.role,
                    last_read_at=member.last_read_at,
                )
            )

    member_profiles.sort(key=lambda m: (0 if m.role == "admin" else 1, m.display_name.lower()))

    last_msg = db.scalar(
        select(Message)
        .options(selectinload(Message.sender))
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc())
        .limit(1)
    )

    unread_count = _compute_unread_count(db, conversation.id, my_member, current_user_id)

    other_user_profile = (
        UserPublicProfile.model_validate(other_member.user)
        if not conversation.is_group and other_member and other_member.user
        else None
    )

    other_last_read_at = (
        max(other_last_read_candidates)
        if other_last_read_candidates
        else (other_member.last_read_at if other_member else None)
    )

    preview_msg = _serialize_preview_message(last_msg)

    return ConversationResponse(
        id=conversation.id,
        is_group=conversation.is_group,
        name=conversation.name,
        created_by=conversation.created_by,
        created_at=conversation.created_at,
        updated_at=conversation.updated_at,
        other_user=other_user_profile,
        other_last_read_at=other_last_read_at,
        member_count=len(member_profiles) if member_profiles else len(conversation.members),
        members=member_profiles,
        last_message=preview_msg,
        unread_count=unread_count,
    )


def _load_conversation_full(db: Session, conversation_id: uuid.UUID) -> Conversation | None:
    return db.scalar(
        select(Conversation)
        .options(selectinload(Conversation.members).selectinload(ConversationMember.user))
        .where(Conversation.id == conversation_id)
    )


def _serialize_for_members(
    db: Session,
    conversation: Conversation,
    member_ids: list[uuid.UUID],
) -> dict[uuid.UUID, ConversationResponse]:
    return {uid: _serialize_conversation(db, conversation, uid) for uid in member_ids}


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
                    role="member",
                    joined_at=now,
                    last_read_at=now,
                ),
                ConversationMember(
                    conversation_id=conversation.id,
                    user_id=recipient.id,
                    role="member",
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


def create_group_conversation(
    db: Session,
    current_user: User,
    name: str,
    member_ids: list[uuid.UUID],
) -> tuple[dict[uuid.UUID, ConversationResponse], MessageResponse, list[uuid.UUID]]:
    """Create a new group conversation with at least one other member and an initial system event."""
    other_ids = list(dict.fromkeys(uid for uid in member_ids if uid != current_user.id))
    if not other_ids:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Select at least one other user to create a group conversation.",
        )

    found_users = list(db.scalars(select(User).where(User.id.in_(other_ids))).all())
    if len(found_users) != len(other_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected users do not exist.",
        )

    now = datetime.now(timezone.utc)
    conversation = Conversation(
        name=name.strip(),
        is_group=True,
        direct_key=None,
        created_by=current_user.id,
        created_at=now,
        updated_at=now,
    )
    db.add(conversation)
    db.flush()

    members_to_add = [
        ConversationMember(
            conversation_id=conversation.id,
            user_id=current_user.id,
            role="admin",
            joined_at=now,
            last_read_at=now,
        )
    ]
    for uid in other_ids:
        members_to_add.append(
            ConversationMember(
                conversation_id=conversation.id,
                user_id=uid,
                role="member",
                joined_at=now,
            )
        )
    db.add_all(members_to_add)

    system_msg = Message(
        conversation_id=conversation.id,
        sender_id=current_user.id,
        content=f'{current_user.display_name} created group "{conversation.name}"',
        message_type="system",
        created_at=now,
        delivered_at=now,
    )
    db.add(system_msg)
    db.commit()

    full_conv = _load_conversation_full(db, conversation.id)
    loaded_msg = db.scalar(
        select(Message).options(selectinload(Message.sender)).where(Message.id == system_msg.id)
    )
    all_member_ids = [current_user.id, *other_ids]
    assert full_conv is not None and loaded_msg is not None
    return (
        _serialize_for_members(db, full_conv, all_member_ids),
        _serialize_message(loaded_msg),
        all_member_ids,
    )


def get_conversation_detail(
    db: Session,
    conversation_id: uuid.UUID,
    current_user_id: uuid.UUID,
) -> ConversationResponse:
    """Return full details for one conversation after verifying membership."""
    _require_membership(db, conversation_id, current_user_id)
    full_conv = _load_conversation_full(db, conversation_id)
    if not full_conv:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Conversation not found.")
    return _serialize_conversation(db, full_conv, current_user_id)


def update_group_conversation(
    db: Session,
    conversation_id: uuid.UUID,
    current_user: User,
    name: str,
) -> tuple[dict[uuid.UUID, ConversationResponse], MessageResponse, list[uuid.UUID]]:
    """Rename a group conversation (admin only) and record a system message."""
    conversation, _ = _require_group_admin(db, conversation_id, current_user.id)
    cleaned_name = name.strip()
    now = datetime.now(timezone.utc)
    conversation.name = cleaned_name
    conversation.updated_at = now

    system_msg = Message(
        conversation_id=conversation.id,
        sender_id=current_user.id,
        content=f'{current_user.display_name} renamed the group to "{cleaned_name}"',
        message_type="system",
        created_at=now,
        delivered_at=now,
    )
    db.add(system_msg)
    db.commit()

    full_conv = _load_conversation_full(db, conversation.id)
    loaded_msg = db.scalar(
        select(Message).options(selectinload(Message.sender)).where(Message.id == system_msg.id)
    )
    assert full_conv is not None and loaded_msg is not None
    member_ids = [m.user_id for m in full_conv.members]
    return (
        _serialize_for_members(db, full_conv, member_ids),
        _serialize_message(loaded_msg),
        member_ids,
    )


def add_group_members(
    db: Session,
    conversation_id: uuid.UUID,
    current_user: User,
    member_ids: list[uuid.UUID],
) -> tuple[dict[uuid.UUID, ConversationResponse], MessageResponse | None, list[uuid.UUID]]:
    """Add new users to a group conversation (admin only)."""
    conversation, _ = _require_group_admin(db, conversation_id, current_user.id)
    existing_ids = set(
        db.scalars(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conversation.id
            )
        ).all()
    )
    new_ids = list(dict.fromkeys(uid for uid in member_ids if uid not in existing_ids))
    if not new_ids:
        full_conv = _load_conversation_full(db, conversation.id)
        assert full_conv is not None
        all_ids = [m.user_id for m in full_conv.members]
        return _serialize_for_members(db, full_conv, all_ids), None, all_ids

    new_users = list(db.scalars(select(User).where(User.id.in_(new_ids))).all())
    if len(new_users) != len(new_ids):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="One or more selected users do not exist.",
        )

    now = datetime.now(timezone.utc)
    for uid in new_ids:
        db.add(
            ConversationMember(
                conversation_id=conversation.id,
                user_id=uid,
                role="member",
                joined_at=now,
            )
        )

    names = ", ".join(u.display_name for u in new_users)
    conversation.updated_at = now
    system_msg = Message(
        conversation_id=conversation.id,
        sender_id=current_user.id,
        content=f"{current_user.display_name} added {names}",
        message_type="system",
        created_at=now,
        delivered_at=now,
    )
    db.add(system_msg)
    db.commit()

    full_conv = _load_conversation_full(db, conversation.id)
    loaded_msg = db.scalar(
        select(Message).options(selectinload(Message.sender)).where(Message.id == system_msg.id)
    )
    assert full_conv is not None and loaded_msg is not None
    all_ids = [m.user_id for m in full_conv.members]
    return (
        _serialize_for_members(db, full_conv, all_ids),
        _serialize_message(loaded_msg),
        all_ids,
    )


def remove_group_member(
    db: Session,
    conversation_id: uuid.UUID,
    current_user: User,
    target_user_id: uuid.UUID,
) -> tuple[dict[uuid.UUID, ConversationResponse], MessageResponse | None, list[uuid.UUID]]:
    """Leave a group or (for admins) remove another member."""
    conversation, caller_member = _require_membership(db, conversation_id, current_user.id)
    if not conversation.is_group:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Cannot remove members from a 1-on-1 conversation.",
        )

    is_self_leave = target_user_id == current_user.id
    if not is_self_leave and caller_member.role != "admin" and conversation.created_by != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only group admins can remove other members.",
        )

    target_member = db.scalar(
        select(ConversationMember)
        .options(selectinload(ConversationMember.user))
        .where(
            ConversationMember.conversation_id == conversation.id,
            ConversationMember.user_id == target_user_id,
        )
    )
    if not target_member:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Member not found in this group.",
        )

    target_name = target_member.user.display_name if target_member.user else "A member"
    db.delete(target_member)
    db.flush()

    remaining_members = list(
        db.scalars(
            select(ConversationMember)
            .where(ConversationMember.conversation_id == conversation.id)
            .order_by(ConversationMember.joined_at.asc())
        ).all()
    )

    if not remaining_members:
        db.delete(conversation)
        db.commit()
        return {}, None, []

    if not any(m.role == "admin" for m in remaining_members):
        remaining_members[0].role = "admin"

    now = datetime.now(timezone.utc)
    conversation.updated_at = now
    content = (
        f"{target_name} left the group"
        if is_self_leave
        else f"{current_user.display_name} removed {target_name}"
    )
    system_msg = Message(
        conversation_id=conversation.id,
        sender_id=current_user.id,
        content=content,
        message_type="system",
        created_at=now,
        delivered_at=now,
    )
    db.add(system_msg)
    db.commit()

    full_conv = _load_conversation_full(db, conversation.id)
    loaded_msg = db.scalar(
        select(Message).options(selectinload(Message.sender)).where(Message.id == system_msg.id)
    )
    assert full_conv is not None and loaded_msg is not None
    remaining_ids = [m.user_id for m in full_conv.members]
    return (
        _serialize_for_members(db, full_conv, remaining_ids),
        _serialize_message(loaded_msg),
        remaining_ids,
    )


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
    before_id: uuid.UUID | None = None,
) -> MessageListResponse:
    """Fetch paginated message history ordered oldest-to-newest using composite keyset cursors."""
    _require_membership(db, conversation_id, current_user_id)

    total_count = (
        db.scalar(
            select(func.count(Message.id)).where(Message.conversation_id == conversation_id)
        )
        or 0
    )

    filters = [Message.conversation_id == conversation_id]
    if before is not None and before_id is not None:
        filters.append(
            or_(
                Message.created_at < before,
                and_(Message.created_at == before, Message.id < before_id),
            )
        )
    elif before is not None:
        filters.append(Message.created_at < before)

    rows = db.scalars(
        select(Message)
        .options(selectinload(Message.sender))
        .where(*filters)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(limit + 1)
    ).all()

    has_more = len(rows) > limit
    page_rows = list(reversed(rows[:limit]))
    items = [_serialize_message(msg) for msg in page_rows]
    next_cursor = items[0].created_at if has_more and items else None
    next_before_id = items[0].id if has_more and items else None

    return MessageListResponse(
        items=items,
        has_more=has_more,
        next_cursor=next_cursor,
        next_before_id=next_before_id,
        total_count=total_count,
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

    loaded_msg = db.scalar(
        select(Message).options(selectinload(Message.sender)).where(Message.id == message.id)
    )
    assert loaded_msg is not None

    member_ids = list(
        db.scalars(
            select(ConversationMember.user_id).where(
                ConversationMember.conversation_id == conversation.id
            )
        ).all()
    )

    return _serialize_message(loaded_msg), member_ids


def _delete_orphaned_upload(db: Session, attachment_url: str | None) -> None:
    if not attachment_url or not attachment_url.startswith("/api/uploads/"):
        return
    still_referenced = db.scalar(
        select(Message.id).where(Message.attachment_url == attachment_url).limit(1)
    )
    if still_referenced:
        return
    stored_name = attachment_url.rsplit("/", 1)[-1]
    if not STORED_FILENAME_PATTERN.match(stored_name):
        return
    target = (UPLOAD_DIR / stored_name).resolve()
    if target.parent == UPLOAD_DIR.resolve():
        target.unlink(missing_ok=True)


def delete_message(
    db: Session,
    conversation_id: uuid.UUID,
    message_id: uuid.UUID,
    current_user_id: uuid.UUID,
) -> tuple[dict[uuid.UUID, MessageDeleteResponse], list[uuid.UUID]]:
    """Delete a message sent by current_user_id and compute updated preview/unread state."""
    conversation, _ = _require_membership(db, conversation_id, current_user_id)

    message = db.scalar(
        select(Message).where(
            Message.id == message_id,
            Message.conversation_id == conversation.id,
        )
    )
    if not message:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Message not found.",
        )
    if message.message_type == "system":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="System messages cannot be deleted.",
        )
    if message.sender_id != current_user_id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You can only delete your own messages.",
        )

    attachment_url = message.attachment_url
    db.delete(message)
    db.flush()

    latest_msg = db.scalar(
        select(Message)
        .options(selectinload(Message.sender))
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc())
        .limit(1)
    )
    conversation.updated_at = latest_msg.created_at if latest_msg else conversation.created_at
    db.commit()

    _delete_orphaned_upload(db, attachment_url)

    preview_msg = _serialize_preview_message(latest_msg)
    members = list(
        db.scalars(
            select(ConversationMember).where(
                ConversationMember.conversation_id == conversation.id
            )
        ).all()
    )
    member_ids = [m.user_id for m in members]
    responses = {
        m.user_id: MessageDeleteResponse(
            conversation_id=conversation.id,
            message_id=message_id,
            last_message=preview_msg,
            updated_at=conversation.updated_at,
            unread_count=_compute_unread_count(db, conversation.id, m, m.user_id),
        )
        for m in members
    }
    return responses, member_ids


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
