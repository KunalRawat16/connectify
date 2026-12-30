import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Loader2,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { conversationsApi } from '../api/client';
import { ChatWindow } from '../components/ChatWindow';
import { UserAvatar } from '../components/UserAvatar';
import { UserDirectory } from '../components/UserDirectory';
import { useAuth } from '../context/AuthContext';
import { useWebSocket } from '../context/WebSocketContext';
import { useMinuteTick } from '../hooks/useMinuteTick';
import { formatExactDateTime, formatLastSeen, formatSidebarTime, parseServerDate } from '../utils/date';

export function DashboardPage() {
  const { user, logout } = useAuth();
  const { status: wsStatus, onlineUserIds, sendEvent, subscribe } = useWebSocket();

  const [sidebarTab, setSidebarTab] = useState('chats');
  const [conversations, setConversations] = useState([]);
  const [isLoadingConversations, setIsLoadingConversations] = useState(true);
  const [activeConversationId, setActiveConversationId] = useState(null);
  const [startingUserId, setStartingUserId] = useState(null);

  const [messagesByConv, setMessagesByConv] = useState({});
  const [unreadDividerByConv, setUnreadDividerByConv] = useState({});
  const [paginationByConv, setPaginationByConv] = useState({});
  const [isLoadingMessages, setIsLoadingMessages] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [typingByConv, setTypingByConv] = useState({});
  const [toastNotification, setToastNotification] = useState(null);

  useMinuteTick(true);

  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;

  const prevWsStatusRef = useRef(wsStatus);
  const onlineUserIdsRef = useRef(onlineUserIds);
  onlineUserIdsRef.current = onlineUserIds;
  const toastTimerRef = useRef(null);
  const typingTimersRef = useRef({});

  const loadConversations = useCallback(async () => {
    try {
      const list = await conversationsApi.list();
      const snapshotSet = onlineUserIdsRef.current;
      setConversations(
        list.map((conv) =>
          conv.other_user && snapshotSet.has(conv.other_user.id)
            ? { ...conv, other_user: { ...conv.other_user, is_online: true } }
            : conv,
        ),
      );
    } catch {
      // Keep existing state on transient errors
    } finally {
      setIsLoadingConversations(false);
    }
  }, []);

  useEffect(() => {
    loadConversations();
  }, [loadConversations]);

  // Re-sync conversations and active message thread whenever WebSocket reconnects
  useEffect(() => {
    const prevStatus = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;

    if (wsStatus === 'connected' && prevStatus === 'reconnecting') {
      loadConversations();
      const openConvId = activeConversationIdRef.current;
      if (openConvId) {
        conversationsApi
          .getMessages(openConvId, { limit: 50 })
          .then((data) => {
            setMessagesByConv((prev) => ({
              ...prev,
              [openConvId]: data.items || [],
            }));
          })
          .catch(() => {});
      }
    }
  }, [wsStatus, loadConversations]);

  const markConversationAsRead = useCallback(
    async (conversationId) => {
      setConversations((prev) =>
        prev.map((conv) =>
          conv.id === conversationId ? { ...conv, unread_count: 0 } : conv,
        ),
      );
      const sentOverWs = sendEvent({ type: 'mark_read', conversation_id: conversationId });
      if (!sentOverWs) {
        try {
          await conversationsApi.markRead(conversationId);
        } catch {
          // Ignore transient failure
        }
      }
    },
    [sendEvent],
  );

  const handleSelectConversation = useCallback((conv) => {
    const unread = conv.unread_count || 0;
    setUnreadDividerByConv((prev) => ({ ...prev, [conv.id]: unread }));
    setActiveConversationId(conv.id);
  }, []);

  // Load message history when switching active conversation
  useEffect(() => {
    if (!activeConversationId) return;
    let active = true;

    async function fetchMessages() {
      setIsLoadingMessages(true);
      try {
        const data = await conversationsApi.getMessages(activeConversationId, { limit: 50 });
        if (!active) return;

        setMessagesByConv((prev) => ({
          ...prev,
          [activeConversationId]: data.items || [],
        }));
        setPaginationByConv((prev) => ({
          ...prev,
          [activeConversationId]: {
            hasMore: Boolean(data.has_more),
            nextCursor: data.next_cursor || null,
          },
        }));

        await markConversationAsRead(activeConversationId);
      } catch {
        // Handled cleanly if fetch fails
      } finally {
        if (active) {
          setIsLoadingMessages(false);
        }
      }
    }

    fetchMessages();
    return () => {
      active = false;
    };
  }, [activeConversationId, markConversationAsRead]);

  // Mark open conversation as seen when user returns to this browser tab
  useEffect(() => {
    function handleVisibilityOrFocus() {
      if (document.visibilityState !== 'visible') return;
      const openConvId = activeConversationIdRef.current;
      if (!openConvId) return;
      const openConv = conversationsRef.current.find((c) => c.id === openConvId);
      if (openConv && (openConv.unread_count || 0) > 0) {
        markConversationAsRead(openConvId);
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [markConversationAsRead]);

  // Subscribe to real-time WebSocket events
  useEffect(() => {
    const unsubscribe = subscribe((event) => {
      if (!event?.type) return;

      if (event.type === 'new_message' && event.message) {
        const incoming = event.message;
        const convId = incoming.conversation_id;
        const tempId = event.client_temp_id;
        const isFromOther = incoming.sender_id !== user?.id;
        const isCurrentlyOpen = activeConversationIdRef.current === convId;
        const isTabVisible = document.visibilityState === 'visible';
        const shouldMarkSeenNow = isFromOther && isCurrentlyOpen && isTabVisible;

        setMessagesByConv((prev) => {
          const existing = prev[convId] || [];
          if (tempId && existing.some((m) => m.id === tempId)) {
            return {
              ...prev,
              [convId]: existing.map((m) => (m.id === tempId ? incoming : m)),
            };
          }
          if (existing.some((m) => m.id === incoming.id)) {
            return prev;
          }
          return {
            ...prev,
            [convId]: [...existing, incoming],
          };
        });

        setConversations((prev) => {
          const exists = prev.some((c) => c.id === convId);
          if (!exists) {
            loadConversations();
            return prev;
          }

          const updated = prev.map((conv) => {
            if (conv.id !== convId) return conv;
            return {
              ...conv,
              updated_at: incoming.created_at,
              last_message: {
                id: incoming.id,
                sender_id: incoming.sender_id,
                content: incoming.content,
                message_type: incoming.message_type,
                attachment_name: incoming.attachment_name || null,
                created_at: incoming.created_at,
                delivered_at: incoming.delivered_at || null,
              },
              unread_count:
                isFromOther && !shouldMarkSeenNow ? (conv.unread_count || 0) + 1 : 0,
            };
          });

          return [...updated].sort(
            (a, b) =>
              (parseServerDate(b.updated_at)?.getTime() || 0) -
              (parseServerDate(a.updated_at)?.getTime() || 0),
          );
        });

        if (shouldMarkSeenNow) {
          markConversationAsRead(convId);
        }

        if (isFromOther) {
          sendEvent({ type: 'ack_delivered', message_id: incoming.id });
          clearTimeout(typingTimersRef.current[convId]);
          setTypingByConv((prev) => ({ ...prev, [convId]: false }));

          if (!shouldMarkSeenNow) {
            const matchedConv = conversationsRef.current.find((c) => c.id === convId);
            const fallbackPreview =
              incoming.message_type === 'image'
                ? 'Sent a photo'
                : incoming.attachment_name
                  ? `Sent ${incoming.attachment_name}`
                  : 'Sent an attachment';
            setToastNotification({
              conversationId: convId,
              senderName: matchedConv?.other_user?.display_name || 'New message',
              content: incoming.content || fallbackPreview,
            });
            clearTimeout(toastTimerRef.current);
            toastTimerRef.current = setTimeout(() => setToastNotification(null), 5000);
          }
        }
      } else if (event.type === 'delivery_receipt') {
        const convId = event.conversation_id;
        const deliveredIds = new Set(event.message_ids || []);
        if (!convId || deliveredIds.size === 0) return;

        setMessagesByConv((prev) => {
          const list = prev[convId];
          if (!list) return prev;
          return {
            ...prev,
            [convId]: list.map((msg) =>
              deliveredIds.has(msg.id)
                ? { ...msg, delivered_at: event.delivered_at || msg.delivered_at }
                : msg,
            ),
          };
        });

        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.id !== convId || !conv.last_message) return conv;
            if (!deliveredIds.has(conv.last_message.id)) return conv;
            return {
              ...conv,
              last_message: {
                ...conv.last_message,
                delivered_at: event.delivered_at || conv.last_message.delivered_at,
              },
            };
          }),
        );
      } else if (event.type === 'error' && event.client_temp_id) {
        const failedTempId = event.client_temp_id;
        setMessagesByConv((prev) => {
          const next = { ...prev };
          for (const [cid, list] of Object.entries(next)) {
            if (list.some((m) => m.id === failedTempId)) {
              next[cid] = list.map((m) =>
                m.id === failedTempId
                  ? {
                      ...m,
                      pending: false,
                      failed: true,
                      errorDetail: event.detail || 'Delivery failed',
                    }
                  : m,
              );
            }
          }
          return next;
        });
      } else if (event.type === 'presence_snapshot' && Array.isArray(event.online_user_ids)) {
        const onlineSet = new Set(event.online_user_ids);
        setConversations((prev) =>
          prev.map((conv) => {
            if (!conv.other_user) return conv;
            const isOnlineNow = onlineSet.has(conv.other_user.id);
            if (!isOnlineNow) {
              clearTimeout(typingTimersRef.current[conv.id]);
              setTypingByConv((t) => ({ ...t, [conv.id]: false }));
            }
            return {
              ...conv,
              other_user: {
                ...conv.other_user,
                is_online: isOnlineNow,
              },
            };
          }),
        );
      } else if (event.type === 'user_presence') {
        const wentOffline = !event.is_online;
        setConversations((prev) =>
          prev.map((conv) => {
            if (conv.other_user?.id !== event.user_id) return conv;
            if (wentOffline) {
              clearTimeout(typingTimersRef.current[conv.id]);
              setTypingByConv((t) => ({ ...t, [conv.id]: false }));
            }
            return {
              ...conv,
              other_user: {
                ...conv.other_user,
                is_online: Boolean(event.is_online),
                last_seen: event.last_seen || conv.other_user.last_seen,
              },
            };
          }),
        );
      } else if (event.type === 'typing') {
        const convId = event.conversation_id;
        if (!convId || event.user_id === user?.id) return;

        clearTimeout(typingTimersRef.current[convId]);
        const active = Boolean(event.is_typing);
        setTypingByConv((prev) => ({ ...prev, [convId]: active }));

        if (active) {
          typingTimersRef.current[convId] = setTimeout(() => {
            setTypingByConv((prev) => ({ ...prev, [convId]: false }));
          }, 4000);
        }
      } else if (event.type === 'read_receipt') {
        if (event.user_id === user?.id) {
          // Sync unread reset across all open tabs for the same user
          setConversations((prev) =>
            prev.map((conv) =>
              conv.id === event.conversation_id ? { ...conv, unread_count: 0 } : conv,
            ),
          );
          setToastNotification((prev) =>
            prev?.conversationId === event.conversation_id ? null : prev,
          );
          return;
        }
        setConversations((prev) =>
          prev.map((conv) =>
            conv.id === event.conversation_id
              ? { ...conv, other_last_read_at: event.last_read_at }
              : conv,
          ),
        );
      }
    });

    return () => {
      unsubscribe();
      clearTimeout(toastTimerRef.current);
      Object.values(typingTimersRef.current).forEach(clearTimeout);
    };
  }, [subscribe, user?.id, loadConversations, markConversationAsRead, sendEvent]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConversationId) || null,
    [conversations, activeConversationId],
  );

  const totalUnread = useMemo(
    () => conversations.reduce((sum, conv) => sum + (conv.unread_count || 0), 0),
    [conversations],
  );

  useEffect(() => {
    document.title =
      totalUnread > 0 ? `(${totalUnread}) Connectify – Real-Time Chat` : 'Connectify – Real-Time Chat';
    return () => {
      document.title = 'Connectify – Real-Time Chat';
    };
  }, [totalUnread]);

  async function handleStartDirectChat(person) {
    setStartingUserId(person.id);
    try {
      const conv = await conversationsApi.createDirect(person.id);
      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conv.id);
        return exists ? prev : [conv, ...prev];
      });
      setActiveConversationId(conv.id);
      setSidebarTab('chats');
    } finally {
      setStartingUserId(null);
    }
  }

  async function handleLoadOlderMessages() {
    if (!activeConversationId || isLoadingOlder) return;
    const pagination = paginationByConv[activeConversationId];
    if (!pagination?.hasMore || !pagination.nextCursor) return;

    setIsLoadingOlder(true);
    try {
      const data = await conversationsApi.getMessages(activeConversationId, {
        limit: 50,
        before: pagination.nextCursor,
      });
      setMessagesByConv((prev) => ({
        ...prev,
        [activeConversationId]: [...(data.items || []), ...(prev[activeConversationId] || [])],
      }));
      setPaginationByConv((prev) => ({
        ...prev,
        [activeConversationId]: {
          hasMore: Boolean(data.has_more),
          nextCursor: data.next_cursor || null,
        },
      }));
    } finally {
      setIsLoadingOlder(false);
    }
  }

  async function handleSendMessage(payload, existingTempId = null) {
    if (!activeConversationId) return;

    const msgPayload =
      typeof payload === 'string'
        ? {
            content: payload,
            message_type: 'text',
            attachment_url: null,
            attachment_name: null,
            attachment_mime_type: null,
            attachment_size: null,
          }
        : {
            content: payload.content || '',
            message_type: payload.message_type || 'text',
            attachment_url: payload.attachment_url || null,
            attachment_name: payload.attachment_name || null,
            attachment_mime_type: payload.attachment_mime_type || null,
            attachment_size: payload.attachment_size ?? null,
          };

    setUnreadDividerByConv((prev) =>
      prev[activeConversationId] ? { ...prev, [activeConversationId]: 0 } : prev,
    );

    const clientTempId =
      existingTempId || `temp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const optimisticMsg = {
      id: clientTempId,
      conversation_id: activeConversationId,
      sender_id: user.id,
      ...msgPayload,
      created_at: new Date().toISOString(),
      pending: true,
      failed: false,
      errorDetail: '',
    };

    setMessagesByConv((prev) => {
      const existingList = prev[activeConversationId] || [];
      if (existingTempId && existingList.some((m) => m.id === existingTempId)) {
        return {
          ...prev,
          [activeConversationId]: existingList.map((m) =>
            m.id === existingTempId ? optimisticMsg : m,
          ),
        };
      }
      return {
        ...prev,
        [activeConversationId]: [...existingList, optimisticMsg],
      };
    });

    const sentOverWs = sendEvent({
      type: 'send_message',
      conversation_id: activeConversationId,
      ...msgPayload,
      client_temp_id: clientTempId,
    });

    if (!sentOverWs) {
      try {
        const persisted = await conversationsApi.sendMessage(activeConversationId, msgPayload);
        setMessagesByConv((prev) => ({
          ...prev,
          [activeConversationId]: (prev[activeConversationId] || []).map((m) =>
            m.id === clientTempId ? persisted : m,
          ),
        }));
      } catch (err) {
        setMessagesByConv((prev) => ({
          ...prev,
          [activeConversationId]: (prev[activeConversationId] || []).map((m) =>
            m.id === clientTempId
              ? {
                  ...m,
                  pending: false,
                  failed: true,
                  errorDetail: err.message || 'Delivery failed',
                }
              : m,
          ),
        }));
      }
    }
  }

  function handleRetryMessage(failedMsg) {
    if (!failedMsg) return;
    handleSendMessage(
      {
        content: failedMsg.content || '',
        message_type: failedMsg.message_type || 'text',
        attachment_url: failedMsg.attachment_url || null,
        attachment_name: failedMsg.attachment_name || null,
        attachment_mime_type: failedMsg.attachment_mime_type || null,
        attachment_size: failedMsg.attachment_size ?? null,
      },
      failedMsg.id,
    );
  }

  const handleTypingChange = useCallback(
    (isTyping) => {
      if (!activeConversationId) return;
      sendEvent({
        type: 'typing',
        conversation_id: activeConversationId,
        is_typing: isTyping,
      });
    },
    [activeConversationId, sendEvent],
  );

  return (
    <div className="flex h-screen flex-col bg-slate-950 text-slate-100">
      {/* Top Navbar */}
      <header className="shrink-0 border-b border-slate-800 bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-600/20">
              <MessageSquare className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <span className="text-lg font-bold tracking-tight text-white">Connectify</span>

            <span
              className={`hidden sm:inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                wsStatus === 'connected'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {wsStatus === 'connected' ? (
                <Wifi className="h-3 w-3" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3 w-3" aria-hidden="true" />
              )}
              <span>
                {wsStatus === 'connected'
                  ? 'Live'
                  : wsStatus === 'reconnecting'
                    ? 'Reconnecting…'
                    : wsStatus === 'connecting'
                      ? 'Connecting…'
                      : 'Offline'}
              </span>
            </span>
          </div>

          <div className="flex items-center gap-2.5">
            <Link
              to="/profile"
              className="inline-flex min-h-10 items-center gap-2.5 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-sm font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 transition-colors"
            >
              <UserAvatar
                displayName={user?.display_name}
                username={user?.username}
                avatarUrl={user?.avatar_url}
                isOnline={user?.is_online}
                size="sm"
                showStatus
              />
              <span className="hidden sm:inline">{user?.display_name}</span>
              <span className="sm:hidden">Profile</span>
            </Link>

            <button
              type="button"
              onClick={logout}
              className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 transition-colors"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split-Pane Chat Workspace */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 min-h-0 overflow-hidden sm:px-6 sm:py-4">
        <div className="flex flex-1 min-h-0 overflow-hidden sm:rounded-2xl sm:border sm:border-slate-800 bg-slate-900/60 shadow-2xl">
          {/* Left Sidebar (Chats & People Search) */}
          <aside
            className={`${
              activeConversation ? 'hidden lg:flex' : 'flex'
            } w-full lg:w-[360px] shrink-0 flex-col border-r border-slate-800 bg-slate-900/90`}
          >
            <div className="grid grid-cols-2 gap-1 border-b border-slate-800 p-2">
              <button
                type="button"
                onClick={() => setSidebarTab('chats')}
                className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                  sidebarTab === 'chats'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <MessageSquare className="h-4 w-4" aria-hidden="true" />
                <span>Chats</span>
                {totalUnread > 0 && (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                    {totalUnread > 99 ? '99+' : totalUnread}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => setSidebarTab('people')}
                className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                  sidebarTab === 'people'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-200'
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Find people</span>
              </button>
            </div>

            {sidebarTab === 'chats' ? (
              <div className="flex-1 overflow-y-auto p-2.5 space-y-1">
                {isLoadingConversations ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-400">
                    <Loader2 className="h-4 w-4 animate-spin text-indigo-400" aria-hidden="true" />
                    <span>Loading conversations…</span>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-10 text-center">
                    <MessageSquarePlus
                      className="mx-auto h-8 w-8 text-indigo-400"
                      aria-hidden="true"
                    />
                    <p className="mt-3 text-sm font-medium text-slate-200">
                      No conversations yet
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      Find a registered user to start your first 1-on-1 chat.
                    </p>
                    <button
                      type="button"
                      onClick={() => setSidebarTab('people')}
                      className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
                    >
                      <Users className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Find people</span>
                    </button>
                  </div>
                ) : (
                  conversations.map((conv) => {
                    const other = conv.other_user;
                    const isActive = conv.id === activeConversationId;
                    const isTyping = Boolean(typingByConv[conv.id]);
                    const lastMsg = conv.last_message;
                    const isOwnLastMsg = Boolean(lastMsg && lastMsg.sender_id === user?.id);
                    const lastMsgDate = parseServerDate(lastMsg?.created_at);
                    const otherReadDate = parseServerDate(conv.other_last_read_at);
                    const isLastSeen =
                      isOwnLastMsg &&
                      Boolean(otherReadDate && lastMsgDate && otherReadDate >= lastMsgDate);
                    const isLastDelivered = isOwnLastMsg && Boolean(lastMsg?.delivered_at);
                    const previewPrefix = isOwnLastMsg ? 'You: ' : '';

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => handleSelectConversation(conv)}
                        aria-label={
                          conv.unread_count > 0
                            ? `${other?.display_name || 'Chat'}, ${conv.unread_count} unread`
                            : other?.display_name || 'Chat'
                        }
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                          isActive
                            ? 'bg-indigo-600/20 ring-1 ring-indigo-500/40'
                            : 'hover:bg-slate-800/60'
                        }`}
                      >
                        <UserAvatar
                          displayName={other?.display_name}
                          username={other?.username}
                          avatarUrl={other?.avatar_url}
                          isOnline={other?.is_online}
                          size="md"
                          showStatus
                        />

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-white">
                                {other?.display_name || 'Unknown user'}
                              </p>
                              <span
                                title={
                                  other?.is_online
                                    ? 'Online now'
                                    : formatExactDateTime(other?.last_seen) ||
                                      formatLastSeen(other?.last_seen)
                                }
                                className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                  other?.is_online
                                    ? 'bg-emerald-500/15 text-emerald-300'
                                    : 'bg-slate-800 text-slate-400'
                                }`}
                              >
                                {other?.is_online ? 'Online' : 'Offline'}
                              </span>
                            </div>
                            <time
                              dateTime={
                                parseServerDate(lastMsg?.created_at || conv.updated_at)?.toISOString()
                              }
                              title={formatExactDateTime(lastMsg?.created_at || conv.updated_at)}
                              className={`shrink-0 text-[11px] ${
                                conv.unread_count > 0
                                  ? 'font-semibold text-indigo-400'
                                  : 'text-slate-400'
                              }`}
                            >
                              {formatSidebarTime(lastMsg?.created_at || conv.updated_at)}
                            </time>
                          </div>

                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p
                              className={`flex min-w-0 items-center gap-1 truncate text-xs ${
                                conv.unread_count > 0
                                  ? 'font-medium text-slate-200'
                                  : 'text-slate-400'
                              }`}
                            >
                              {isTyping ? (
                                <span className="font-medium text-indigo-400">typing…</span>
                              ) : lastMsg ? (
                                <>
                                  {isOwnLastMsg && (
                                    <span
                                      aria-label={
                                        isLastSeen
                                          ? 'Seen'
                                          : isLastDelivered
                                            ? 'Delivered'
                                            : 'Sent'
                                      }
                                      className="shrink-0"
                                    >
                                      {isLastSeen ? (
                                        <CheckCheck
                                          className="h-3.5 w-3.5 text-sky-400"
                                          aria-hidden="true"
                                        />
                                      ) : isLastDelivered ? (
                                        <CheckCheck
                                          className="h-3.5 w-3.5 text-slate-400"
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <Check
                                          className="h-3.5 w-3.5 text-slate-400"
                                          aria-hidden="true"
                                        />
                                      )}
                                    </span>
                                  )}
                                  <span className="truncate">
                                    {`${previewPrefix}${
                                      lastMsg.content ||
                                      (lastMsg.message_type === 'image'
                                        ? 'Photo'
                                        : lastMsg.attachment_name || 'Attachment')
                                    }`}
                                  </span>
                                </>
                              ) : (
                                <span>
                                  {other?.is_online
                                    ? 'No messages yet'
                                    : formatLastSeen(other?.last_seen)}
                                </span>
                              )}
                            </p>
                            {conv.unread_count > 0 && (
                              <span className="shrink-0 rounded-full bg-indigo-500 px-1.5 py-0.5 text-[11px] font-bold leading-none text-white">
                                {conv.unread_count > 99 ? '99+' : conv.unread_count}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            ) : (
              <div className="flex-1 min-h-0">
                <UserDirectory
                  onStartChat={handleStartDirectChat}
                  startingUserId={startingUserId}
                />
              </div>
            )}
          </aside>

          {/* Right Active Chat Pane */}
          <main
            className={`${
              activeConversation ? 'flex' : 'hidden lg:flex'
            } flex-1 min-w-0 flex-col`}
          >
            {activeConversation ? (
              <ChatWindow
                conversation={activeConversation}
                currentUser={user}
                messages={messagesByConv[activeConversation.id] || []}
                initialUnreadCount={unreadDividerByConv[activeConversation.id] || 0}
                hasMore={Boolean(paginationByConv[activeConversation.id]?.hasMore)}
                isLoadingMessages={isLoadingMessages}
                isLoadingOlder={isLoadingOlder}
                isOtherTyping={Boolean(typingByConv[activeConversation.id])}
                onLoadOlder={handleLoadOlderMessages}
                onSendMessage={handleSendMessage}
                onRetryMessage={handleRetryMessage}
                onTypingChange={handleTypingChange}
                onBack={() => setActiveConversationId(null)}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600/15 ring-1 ring-indigo-500/30">
                  <MessageSquare className="h-8 w-8 text-indigo-400" aria-hidden="true" />
                </div>
                <h1 className="mt-4 text-xl font-semibold text-white">
                  Your 1-on-1 messages
                </h1>
                <p className="mt-1.5 max-w-sm text-sm text-slate-400">
                  Select an existing conversation on the left, or search registered users to start
                  a real-time direct chat.
                </p>
                <button
                  type="button"
                  onClick={() => setSidebarTab('people')}
                  className="mt-5 inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
                >
                  <Users className="h-4 w-4" aria-hidden="true" />
                  <span>Find people to message</span>
                </button>
              </div>
            )}
          </main>
        </div>
      </div>

      {toastNotification && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex max-w-sm items-start gap-3 rounded-2xl border border-indigo-500/40 bg-slate-900/95 p-4 shadow-2xl backdrop-blur"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600/20 text-indigo-300">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-white">
              {toastNotification.senderName}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-300">
              {toastNotification.content}
            </p>
            <button
              type="button"
              onClick={() => {
                setActiveConversationId(toastNotification.conversationId);
                setSidebarTab('chats');
                setToastNotification(null);
              }}
              className="mt-2 text-xs font-semibold text-indigo-400 hover:text-indigo-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 rounded"
            >
              Open chat
            </button>
          </div>
          <button
            type="button"
            onClick={() => setToastNotification(null)}
            aria-label="Dismiss notification"
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
