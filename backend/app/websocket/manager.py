import asyncio
import uuid
from collections import defaultdict
from collections.abc import Iterable
from typing import Any

from fastapi import WebSocket


class ConnectionManager:
    """Tracks active WebSocket connections per user across multiple browser tabs."""

    def __init__(self) -> None:
        self._connections: dict[uuid.UUID, set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, user_id: uuid.UUID, websocket: WebSocket) -> bool:
        """Accept a WebSocket and register it for user_id. Returns True if first connection."""
        await websocket.accept()
        async with self._lock:
            was_offline = len(self._connections[user_id]) == 0
            self._connections[user_id].add(websocket)
            return was_offline

    async def disconnect(self, user_id: uuid.UUID, websocket: WebSocket) -> bool:
        """Unregister a WebSocket. Returns True if user now has zero active connections."""
        async with self._lock:
            sockets = self._connections.get(user_id)
            if not sockets:
                return True
            sockets.discard(websocket)
            if not sockets:
                self._connections.pop(user_id, None)
                return True
            return False

    async def _send_json_safe(self, user_id: uuid.UUID, websocket: WebSocket, payload: dict[str, Any]) -> None:
        try:
            await websocket.send_json(payload)
        except Exception:
            await self.disconnect(user_id, websocket)

    def is_user_connected(self, user_id: uuid.UUID) -> bool:
        """Check if a user currently has at least one active WebSocket connection."""
        return bool(self._connections.get(user_id))

    async def get_online_user_ids(self) -> list[uuid.UUID]:
        """Return a snapshot of all user IDs with at least one active connection."""
        async with self._lock:
            return [uid for uid, sockets in self._connections.items() if sockets]

    async def send_to_user(self, user_id: uuid.UUID, payload: dict[str, Any]) -> None:
        """Send a JSON event to every active socket belonging to user_id."""
        async with self._lock:
            sockets = list(self._connections.get(user_id, ()))
        for ws in sockets:
            await self._send_json_safe(user_id, ws, payload)

    async def send_to_users(
        self,
        user_ids: Iterable[uuid.UUID],
        payload: dict[str, Any],
        exclude_user_id: uuid.UUID | None = None,
    ) -> None:
        """Send a JSON event to a set of user IDs."""
        for uid in set(user_ids):
            if exclude_user_id is not None and uid == exclude_user_id:
                continue
            await self.send_to_user(uid, payload)

    async def broadcast(
        self,
        payload: dict[str, Any],
        exclude_user_id: uuid.UUID | None = None,
    ) -> None:
        """Broadcast a JSON event to all currently connected users."""
        async with self._lock:
            targets = [
                (uid, list(sockets))
                for uid, sockets in self._connections.items()
                if uid != exclude_user_id
            ]
        for uid, sockets in targets:
            for ws in sockets:
                await self._send_json_safe(uid, ws, payload)


manager = ConnectionManager()
