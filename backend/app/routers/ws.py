import asyncio
import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect, status
from sqlalchemy import select

from app.database import SessionLocal
from app.models.user import User
from app.services.chat_service import (
    create_message,
    get_conversation_member_ids,
    mark_conversation_read,
    mark_message_delivered,
    mark_pending_messages_delivered,
)
from app.services.security import InvalidTokenError, decode_access_token
from app.websocket.manager import manager

router = APIRouter(tags=["WebSockets"])


def _set_user_presence(user_id: uuid.UUID, is_online: bool) -> datetime:
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.id == user_id))
        if user:
            user.is_online = is_online
            user.last_seen = now
            db.commit()
    return now


@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket) -> None:
    """Authenticated WebSocket channel for real-time messaging, delivery receipts, typing, and presence."""
    token = websocket.query_params.get("token")
    if not token:
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Missing token")
        return

    try:
        payload = decode_access_token(token)
        user_id = uuid.UUID(str(payload["sub"]))
    except (InvalidTokenError, ValueError):
        await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="Invalid token")
        return

    with SessionLocal() as db:
        user_record = db.scalar(select(User).where(User.id == user_id))
        if not user_record:
            await websocket.close(code=status.WS_1008_POLICY_VIOLATION, reason="User not found")
            return
        user_display_name = user_record.display_name

    was_offline = await manager.connect(user_id, websocket)
    if was_offline:
        last_seen = _set_user_presence(user_id, True)
        await manager.broadcast(
            {
                "type": "user_presence",
                "user_id": str(user_id),
                "is_online": True,
                "last_seen": last_seen.isoformat(),
            },
            exclude_user_id=user_id,
        )

    # Send current online user snapshot to the newly connected socket
    online_ids = await manager.get_online_user_ids()
    await websocket.send_json(
        {
            "type": "presence_snapshot",
            "online_user_ids": [str(uid) for uid in online_ids if uid != user_id],
        }
    )

    # Flush any messages sent while this user was offline and notify their senders
    with SessionLocal() as db:
        delivered_batches = mark_pending_messages_delivered(db, user_id)

    for conv_id, sender_id, message_ids, delivered_at in delivered_batches:
        await manager.send_to_user(
            sender_id,
            {
                "type": "delivery_receipt",
                "conversation_id": str(conv_id),
                "message_ids": [str(mid) for mid in message_ids],
                "delivered_at": delivered_at.isoformat(),
            },
        )

    try:
        last_heartbeat_db_sync = datetime.now(timezone.utc)
        while True:
            # Close stale silent sockets if no heartbeat ping/event arrives within 65s
            data = await asyncio.wait_for(websocket.receive_json(), timeout=65.0)
            if not isinstance(data, dict):
                await websocket.send_json({"type": "error", "detail": "Invalid event payload."})
                continue

            event_type = data.get("type")

            if event_type == "ping":
                now = datetime.now(timezone.utc)
                if (now - last_heartbeat_db_sync).total_seconds() >= 60:
                    _set_user_presence(user_id, True)
                    last_heartbeat_db_sync = now
                await websocket.send_json({"type": "pong"})
                continue

            if event_type == "send_message":
                raw_conv_id = data.get("conversation_id")
                content = data.get("content", "")
                message_type = data.get("message_type", "text")
                attachment_url = data.get("attachment_url")
                attachment_name = data.get("attachment_name")
                attachment_mime_type = data.get("attachment_mime_type")
                attachment_size = data.get("attachment_size")
                client_temp_id = data.get("client_temp_id")

                try:
                    conversation_id = uuid.UUID(str(raw_conv_id))
                    with SessionLocal() as db:
                        member_ids = get_conversation_member_ids(db, conversation_id, user_id)
                        delivered_now = any(
                            uid != user_id and manager.is_user_connected(uid)
                            for uid in member_ids
                        )
                        message, member_ids = create_message(
                            db,
                            conversation_id=conversation_id,
                            sender_id=user_id,
                            content=str(content),
                            delivered_now=delivered_now,
                            message_type=str(message_type),
                            attachment_url=attachment_url,
                            attachment_name=attachment_name,
                            attachment_mime_type=attachment_mime_type,
                            attachment_size=attachment_size,
                        )
                except ValueError:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "detail": "Invalid conversation_id.",
                            "client_temp_id": client_temp_id,
                        }
                    )
                    continue
                except HTTPException as exc:
                    await websocket.send_json(
                        {
                            "type": "error",
                            "detail": exc.detail,
                            "client_temp_id": client_temp_id,
                        }
                    )
                    continue

                await manager.send_to_users(
                    member_ids,
                    {
                        "type": "new_message",
                        "message": message.model_dump(mode="json"),
                        "client_temp_id": client_temp_id,
                    },
                )

            elif event_type == "ack_delivered":
                raw_msg_id = data.get("message_id")
                try:
                    message_id = uuid.UUID(str(raw_msg_id))
                    with SessionLocal() as db:
                        result = mark_message_delivered(db, message_id, user_id)
                except ValueError:
                    continue

                if result:
                    conv_id, sender_id, delivered_at = result
                    await manager.send_to_user(
                        sender_id,
                        {
                            "type": "delivery_receipt",
                            "conversation_id": str(conv_id),
                            "message_ids": [str(message_id)],
                            "delivered_at": delivered_at.isoformat(),
                        },
                    )

            elif event_type == "typing":
                raw_conv_id = data.get("conversation_id")
                is_typing = bool(data.get("is_typing", False))
                try:
                    conversation_id = uuid.UUID(str(raw_conv_id))
                    with SessionLocal() as db:
                        member_ids = get_conversation_member_ids(db, conversation_id, user_id)
                except (ValueError, HTTPException):
                    continue

                await manager.send_to_users(
                    member_ids,
                    {
                        "type": "typing",
                        "conversation_id": str(conversation_id),
                        "user_id": str(user_id),
                        "user_name": user_display_name,
                        "is_typing": is_typing,
                    },
                    exclude_user_id=user_id,
                )

            elif event_type == "mark_read":
                raw_conv_id = data.get("conversation_id")
                try:
                    conversation_id = uuid.UUID(str(raw_conv_id))
                    with SessionLocal() as db:
                        receipt, member_ids = mark_conversation_read(db, conversation_id, user_id)
                except (ValueError, HTTPException):
                    continue

                await manager.send_to_users(
                    member_ids,
                    {
                        "type": "read_receipt",
                        **receipt.model_dump(mode="json"),
                    },
                    exclude_user_id=user_id,
                )

            else:
                await websocket.send_json(
                    {"type": "error", "detail": f"Unsupported event type: {event_type}"}
                )

    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        became_offline = await manager.disconnect(user_id, websocket)
        if became_offline:
            last_seen = _set_user_presence(user_id, False)
            await manager.broadcast(
                {
                    "type": "user_presence",
                    "user_id": str(user_id),
                    "is_online": False,
                    "last_seen": last_seen.isoformat(),
                },
                exclude_user_id=user_id,
            )
