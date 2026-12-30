import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { notifyUnauthorized } from '../api/client';
import { useAuth } from './AuthContext';

const WS_BASE_URL = (import.meta.env.VITE_WS_BASE_URL || 'ws://localhost:8000').replace(/\/$/, '');

const WebSocketContext = createContext(null);

export function WebSocketProvider({ children }) {
  const { token, isAuthenticated } = useAuth();
  const [status, setStatus] = useState('disconnected');
  const [onlineUserIds, setOnlineUserIds] = useState(() => new Set());

  const socketRef = useRef(null);
  const listenersRef = useRef(new Set());
  const reconnectAttemptRef = useRef(0);
  const reconnectTimerRef = useRef(null);
  const pingTimerRef = useRef(null);

  const subscribe = useCallback((listener) => {
    listenersRef.current.add(listener);
    return () => {
      listenersRef.current.delete(listener);
    };
  }, []);

  const sendEvent = useCallback((payload) => {
    const ws = socketRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !token) {
      clearTimeout(reconnectTimerRef.current);
      clearInterval(pingTimerRef.current);
      if (socketRef.current) {
        socketRef.current.close(1000, 'Signed out');
        socketRef.current = null;
      }
      reconnectAttemptRef.current = 0;
      setStatus('disconnected');
      setOnlineUserIds(new Set());
      return undefined;
    }

    let isDisposed = false;

    function connect() {
      if (isDisposed) return;

      setStatus(reconnectAttemptRef.current > 0 ? 'reconnecting' : 'connecting');
      const ws = new WebSocket(`${WS_BASE_URL}/ws?token=${encodeURIComponent(token)}`);
      socketRef.current = ws;

      ws.onopen = () => {
        if (isDisposed) {
          ws.close(1000);
          return;
        }
        reconnectAttemptRef.current = 0;
        setStatus('connected');

        clearInterval(pingTimerRef.current);
        pingTimerRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 25000);
      };

      ws.onmessage = (event) => {
        let data;
        try {
          data = JSON.parse(event.data);
        } catch {
          return;
        }
        if (data?.type === 'presence_snapshot' && Array.isArray(data.online_user_ids)) {
          setOnlineUserIds(new Set(data.online_user_ids));
        } else if (data?.type === 'user_presence' && data.user_id) {
          setOnlineUserIds((prev) => {
            const next = new Set(prev);
            if (data.is_online) {
              next.add(data.user_id);
            } else {
              next.delete(data.user_id);
            }
            return next;
          });
        }
        listenersRef.current.forEach((listener) => {
          try {
            listener(data);
          } catch {
            // Isolate listener errors
          }
        });
      };

      ws.onclose = (event) => {
        clearInterval(pingTimerRef.current);
        if (socketRef.current === ws) {
          socketRef.current = null;
        }
        if (isDisposed || event.code === 1008 || event.code === 1000) {
          setStatus('disconnected');
          if (!isDisposed && event.code === 1008) {
            notifyUnauthorized('Your session has expired. Please sign in again.');
          }
          return;
        }

        const attempt = reconnectAttemptRef.current;
        const delayMs = Math.min(1000 * 2 ** attempt, 15000);
        reconnectAttemptRef.current = attempt + 1;
        setStatus('reconnecting');
        reconnectTimerRef.current = setTimeout(connect, delayMs);
      };

      ws.onerror = () => {
        // onclose handles reconnect backoff
      };
    }

    connect();

    return () => {
      isDisposed = true;
      clearTimeout(reconnectTimerRef.current);
      clearInterval(pingTimerRef.current);
      if (socketRef.current) {
        socketRef.current.close(1000, 'Cleanup');
        socketRef.current = null;
      }
    };
  }, [isAuthenticated, token]);

  const value = useMemo(
    () => ({
      status,
      onlineUserIds,
      sendEvent,
      subscribe,
    }),
    [status, onlineUserIds, sendEvent, subscribe],
  );

  return <WebSocketContext.Provider value={value}>{children}</WebSocketContext.Provider>;
}

export function useWebSocket() {
  const ctx = useContext(WebSocketContext);
  if (!ctx) {
    throw new Error('useWebSocket must be used within a WebSocketProvider.');
  }
  return ctx;
}
