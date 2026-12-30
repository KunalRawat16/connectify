import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  Loader2,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  Plus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { conversationsApi } from '../api/client';
import { ChatWindow } from '../components/ChatWindow';
import { CreateGroupModal } from '../components/CreateGroupModal';
import { GroupInfoModal } from '../components/GroupInfoModal';
import { ThemeToggle } from '../components/ThemeToggle';
import { UserAvatar } from '../components/UserAvatar';
import { UserDirectory } from '../components/UserDirectory';
import { useAuth } from '../context/AuthContext';
import { useWebSocket } from '../context/WebSocketContext';
import { useMinuteTick } from '../hooks/useMinuteTick';
import { formatExactDateTime, formatLastSeen, formatSidebarTime, parseServerDate } from '../utils/date';

const MESSAGE_PAGE_SIZE = 30;

function mergeMessagesUnique(firstList, secondList) {
  const seen = new Set();
  const merged = [];
  for (const msg of [...firstList, ...secondList]) {
    if (!msg?.id || seen.has(msg.id)) continue;
    seen.add(msg.id);
    merged.push(msg);
  }
  return merged;
}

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
  const [loadOlderError, setLoadOlderError] = useState('');
  const [typingByConv, setTypingByConv] = useState({});
  const [toastNotification, setToastNotification] = useState(null);
  const [isCreateGroupOpen, setIsCreateGroupOpen] = useState(false);
  const [isGroupInfoOpen, setIsGroupInfoOpen] = useState(false);

  useMinuteTick(true);

  const activeConversationIdRef = useRef(activeConversationId);
  activeConversationIdRef.current = activeConversationId;

  const messagesByConvRef = useRef(messagesByConv);
  messagesByConvRef.current = messagesByConv;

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
        list.map((conv) => ({
          ...conv,
          other_user:
            conv.other_user && snapshotSet.has(conv.other_user.id)
              ? { ...conv.other_user, is_online: true }
              : conv.other_user,
          members: (conv.members || []).map((m) =>
            snapshotSet.has(m.id) ? { ...m, is_online: true } : m,
          ),
        })),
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
          .getMessages(openConvId, { limit: MESSAGE_PAGE_SIZE })
          .then((data) => {
            setMessagesByConv((prev) => ({
              ...prev,
              [openConvId]: mergeMessagesUnique(prev[openConvId] || [], data.items || []),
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

    if (
      typeof window !== 'undefined' &&
      window.innerWidth < 1024 &&
      window.history.state?.connectifyChatId !== conv.id
    ) {
      window.history.pushState({ connectifyChatId: conv.id }, '');
    }
  }, []);

  const handleCloseActiveConversation = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      window.innerWidth < 1024 &&
      window.history.state?.connectifyChatId
    ) {
      window.history.back();
      return;
    }
    setActiveConversationId(null);
  }, []);

  useEffect(() => {
    const handlePopState = (event) => {
      if (typeof window !== 'undefined' && window.innerWidth >= 1024) return;
      const nextChatId = event.state?.connectifyChatId || null;
      setActiveConversationId(nextChatId);
      if (!nextChatId) {
        setIsGroupInfoOpen(false);
      }
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Load message history when switching active conversation
  useEffect(() => {
    if (!activeConversationId) return;
    let active = true;

    async function fetchMessages() {
      setIsLoadingMessages(true);
      setLoadOlderError('');
      try {
        const data = await conversationsApi.getMessages(activeConversationId, {
          limit: MESSAGE_PAGE_SIZE,
        });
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
            nextBeforeId: data.next_before_id || null,
            totalCount: typeof data.total_count === 'number' ? data.total_count : null,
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

  const applyDeletedMessageUpdate = useCallback(
    ({ conversation_id: convId, message_id: deletedId, last_message, updated_at, unread_count }) => {
      if (!convId || !deletedId) return;

      setMessagesByConv((prev) => {
        const list = prev[convId];
        if (!list) return prev;
        return {
          ...prev,
          [convId]: list.filter((m) => m.id !== deletedId),
        };
      });

      setPaginationByConv((prev) => {
        const current = prev[convId];
        if (!current || typeof current.totalCount !== 'number') return prev;
        return {
          ...prev,
          [convId]: {
            ...current,
            totalCount: Math.max(0, current.totalCount - 1),
          },
        };
      });

      setConversations((prev) => {
        const updated = prev.map((conv) => {
          if (conv.id !== convId) return conv;
          return {
            ...conv,
            last_message: last_message ?? null,
            updated_at: updated_at || conv.updated_at,
            unread_count: typeof unread_count === 'number' ? unread_count : conv.unread_count,
          };
        });
        return [...updated].sort(
          (a, b) =>
            (parseServerDate(b.updated_at)?.getTime() || 0) -
            (parseServerDate(a.updated_at)?.getTime() || 0),
        );
      });

      setToastNotification((prev) => (prev?.conversationId === convId ? null : prev));
    },
    [],
  );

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

        const existingForConv = messagesByConvRef.current[convId] || [];
        const isBrandNewMessage =
          !existingForConv.some((m) => m.id === incoming.id) &&
          !(tempId && existingForConv.some((m) => m.id === tempId));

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

        if (isBrandNewMessage) {
          setPaginationByConv((prev) => {
            const current = prev[convId];
            if (!current || typeof current.totalCount !== 'number') return prev;
            return {
              ...prev,
              [convId]: { ...current, totalCount: current.totalCount + 1 },
            };
          });
        }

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
          setTypingByConv((prev) => {
            const convMap = prev[convId];
            if (!convMap || !convMap[incoming.sender_id]) return prev;
            const nextMap = { ...convMap };
            delete nextMap[incoming.sender_id];
            return { ...prev, [convId]: nextMap };
          });

          if (!shouldMarkSeenNow) {
            const matchedConv = conversationsRef.current.find((c) => c.id === convId);
            const fallbackPreview =
              incoming.message_type === 'image'
                ? 'Sent a photo'
                : incoming.attachment_name
                  ? `Sent ${incoming.attachment_name}`
                  : 'Sent an attachment';
            const title = matchedConv?.is_group
              ? `${incoming.sender_display_name || 'Member'} in ${matchedConv.name}`
              : matchedConv?.other_user?.display_name ||
                incoming.sender_display_name ||
                'New message';
            setToastNotification({
              conversationId: convId,
              senderName: title,
              content: incoming.content || fallbackPreview,
            });
            clearTimeout(toastTimerRef.current);
            toastTimerRef.current = setTimeout(() => setToastNotification(null), 5000);
          }
        }
      } else if (event.type === 'message_deleted') {
        applyDeletedMessageUpdate(event);
      } else if (event.type === 'conversation_updated' && event.conversation) {
        const updatedConv = event.conversation;
        setPaginationByConv((prev) => {
        const current = prev[convId];
        if (!current || typeof current.totalCount !== 'number') return prev;
        return {
          ...prev,
          [convId]: {
            ...current,
            totalCount: Math.max(0, current.totalCount - 1),
          },
        };
      });

      setConversations((prev) => {
          const exists = prev.some((c) => c.id === updatedConv.id);
          const next = exists
            ? prev.map((c) => (c.id === updatedConv.id ? updatedConv : c))
            : [updatedConv, ...prev];
          return [...next].sort(
            (a, b) =>
              (parseServerDate(b.updated_at)?.getTime() || 0) -
              (parseServerDate(a.updated_at)?.getTime() || 0),
          );
        });
      } else if (event.type === 'conversation_removed' && event.conversation_id) {
        const removedId = event.conversation_id;
        setConversations((prev) => prev.filter((c) => c.id !== removedId));
        if (activeConversationIdRef.current === removedId) {
          setActiveConversationId(null);
          setIsGroupInfoOpen(false);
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
            const nextOther = conv.other_user
              ? { ...conv.other_user, is_online: onlineSet.has(conv.other_user.id) }
              : null;
            const nextMembers = (conv.members || []).map((m) => ({
              ...m,
              is_online: m.id === user?.id ? true : onlineSet.has(m.id),
            }));
            return {
              ...conv,
              other_user: nextOther,
              members: nextMembers,
            };
          }),
        );
      } else if (event.type === 'user_presence') {
        const wentOffline = !event.is_online;
        setConversations((prev) =>
          prev.map((conv) => {
            const matchesOther = conv.other_user?.id === event.user_id;
            const matchesMember = (conv.members || []).some((m) => m.id === event.user_id);
            if (!matchesOther && !matchesMember) return conv;

            if (wentOffline) {
              const timerKey = `${conv.id}:${event.user_id}`;
              clearTimeout(typingTimersRef.current[timerKey]);
              setTypingByConv((t) => {
                const map = t[conv.id];
                if (!map || !map[event.user_id]) return t;
                const nextMap = { ...map };
                delete nextMap[event.user_id];
                return { ...t, [conv.id]: nextMap };
              });
            }

            return {
              ...conv,
              other_user: matchesOther
                ? {
                    ...conv.other_user,
                    is_online: Boolean(event.is_online),
                    last_seen: event.last_seen || conv.other_user.last_seen,
                  }
                : conv.other_user,
              members: (conv.members || []).map((m) =>
                m.id === event.user_id
                  ? {
                      ...m,
                      is_online: Boolean(event.is_online),
                      last_seen: event.last_seen || m.last_seen,
                    }
                  : m,
              ),
            };
          }),
        );
      } else if (event.type === 'typing') {
        const convId = event.conversation_id;
        const senderId = event.user_id;
        if (!convId || !senderId || senderId === user?.id) return;

        const timerKey = `${convId}:${senderId}`;
        clearTimeout(typingTimersRef.current[timerKey]);
        const active = Boolean(event.is_typing);
        const senderName = event.user_name || 'Someone';

        setTypingByConv((prev) => {
          const currentMap = prev[convId] || {};
          if (active) {
            return { ...prev, [convId]: { ...currentMap, [senderId]: senderName } };
          }
          if (!currentMap[senderId]) return prev;
          const nextMap = { ...currentMap };
          delete nextMap[senderId];
          return { ...prev, [convId]: nextMap };
        });

        if (active) {
          typingTimersRef.current[timerKey] = setTimeout(() => {
            setTypingByConv((prev) => {
              const currentMap = prev[convId];
              if (!currentMap || !currentMap[senderId]) return prev;
              const nextMap = { ...currentMap };
              delete nextMap[senderId];
              return { ...prev, [convId]: nextMap };
            });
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
  }, [
    subscribe,
    user?.id,
    loadConversations,
    markConversationAsRead,
    sendEvent,
    applyDeletedMessageUpdate,
  ]);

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
      setPaginationByConv((prev) => {
        const current = prev[convId];
        if (!current || typeof current.totalCount !== 'number') return prev;
        return {
          ...prev,
          [convId]: {
            ...current,
            totalCount: Math.max(0, current.totalCount - 1),
          },
        };
      });

      setConversations((prev) => {
        const exists = prev.some((c) => c.id === conv.id);
        return exists ? prev : [conv, ...prev];
      });
      handleSelectConversation(conv);
      setSidebarTab('chats');
    } finally {
      setStartingUserId(null);
    }
  }

  async function handleLoadOlderMessages() {
    const targetConvId = activeConversationId;
    if (!targetConvId || isLoadingOlder) return;
    const pagination = paginationByConv[targetConvId];
    if (!pagination?.hasMore || !pagination.nextCursor) return;

    setLoadOlderError('');
    setIsLoadingOlder(true);
    try {
      const data = await conversationsApi.getMessages(targetConvId, {
        limit: MESSAGE_PAGE_SIZE,
        before: pagination.nextCursor,
        beforeId: pagination.nextBeforeId,
      });
      setMessagesByConv((prev) => ({
        ...prev,
        [targetConvId]: mergeMessagesUnique(data.items || [], prev[targetConvId] || []),
      }));
      setPaginationByConv((prev) => ({
        ...prev,
        [targetConvId]: {
          hasMore: Boolean(data.has_more),
          nextCursor: data.next_cursor || null,
          nextBeforeId: data.next_before_id || null,
          totalCount:
            typeof data.total_count === 'number'
              ? data.total_count
              : prev[targetConvId]?.totalCount ?? null,
        },
      }));
    } catch (err) {
      setLoadOlderError(err.message || 'Could not load older messages.');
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

  async function handleDeleteMessage(message) {
    if (!activeConversationId || !message?.id) return;
    if (message.failed) {
      setMessagesByConv((prev) => ({
        ...prev,
        [activeConversationId]: (prev[activeConversationId] || []).filter(
          (m) => m.id !== message.id,
        ),
      }));
      return;
    }

    const result = await conversationsApi.deleteMessage(activeConversationId, message.id);
    applyDeletedMessageUpdate(result);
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
    <div className="flex h-dvh-safe flex-col bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      {/* Top Navbar (collapses on mobile when viewing an active chat for full-screen ergonomics) */}
      <header
        className={`${
          activeConversation ? 'hidden lg:block' : 'block'
        } shrink-0 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90`}
      >
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 safe-top-bar pb-2.5 sm:gap-3 sm:px-6 sm:py-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-600/20">
              <MessageSquare className="h-5 w-5 text-white" aria-hidden="true" />
            </div>
            <span className="truncate text-base sm:text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Connectify
            </span>

            <span
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] sm:px-2.5 sm:text-xs font-medium ${
                wsStatus === 'connected'
                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                  : 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300'
              }`}
            >
              {wsStatus === 'connected' ? (
                <Wifi className="h-3 w-3" aria-hidden="true" />
              ) : (
                <WifiOff className="h-3 w-3" aria-hidden="true" />
              )}
              <span className="hidden xs:inline sm:inline">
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

          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            <ThemeToggle />

            <Link
              to="/profile"
              aria-label="Account profile"
              className="inline-flex min-h-11 min-w-11 sm:min-h-10 sm:min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-2 sm:px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <UserAvatar
                displayName={user?.display_name}
                username={user?.username}
                avatarUrl={user?.avatar_url}
                isOnline={user?.is_online}
                size="sm"
                showStatus
              />
              <span className="hidden sm:inline max-w-[140px] truncate">{user?.display_name}</span>
            </Link>

            <button
              type="button"
              onClick={logout}
              aria-label="Sign out"
              className="inline-flex min-h-11 min-w-11 sm:min-h-10 sm:min-w-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-2.5 sm:px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Split-Pane Chat Workspace */}
      <div className="mx-auto flex w-full max-w-7xl flex-1 min-h-0 overflow-hidden sm:px-6 sm:py-4">
        <div className="flex flex-1 min-h-0 overflow-hidden sm:rounded-2xl sm:border sm:border-slate-200 bg-white shadow-xl shadow-slate-200/70 dark:sm:border-slate-800 dark:bg-slate-900/60 dark:shadow-2xl dark:shadow-black/40">
          {/* Left Sidebar (Chats & People Search) */}
          <aside
            className={`${
              activeConversation ? 'hidden lg:flex' : 'flex'
            } w-full lg:w-[360px] shrink-0 flex-col border-r border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900/90`}
          >
            <div className="grid grid-cols-2 gap-1.5 border-b border-slate-200 p-2 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setSidebarTab('chats')}
                className={`inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                  sidebarTab === 'chats'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-200'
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
                className={`inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                  sidebarTab === 'people'
                    ? 'bg-indigo-600 text-white shadow'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-slate-200'
                }`}
              >
                <Users className="h-4 w-4" aria-hidden="true" />
                <span>Find people</span>
              </button>
            </div>

            {sidebarTab === 'chats' ? (
              <div className="flex flex-1 flex-col min-h-0">
                <div className="flex items-center justify-between border-b border-slate-200/80 px-3 py-2 dark:border-slate-800/80">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Conversations
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsCreateGroupOpen(true)}
                    className="touch-hit-area inline-flex min-h-9 sm:min-h-8 items-center gap-1 rounded-lg bg-indigo-100 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-indigo-600/20 dark:text-indigo-300 dark:hover:bg-indigo-600/35 transition-colors"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>New group</span>
                  </button>
                </div>

                <div className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-2.5 space-y-1">
                {isLoadingConversations ? (
                  <div className="flex items-center justify-center gap-2 py-12 text-sm text-slate-600 dark:text-slate-400">
                    <Loader2
                      className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                    <span>Loading conversations…</span>
                  </div>
                ) : conversations.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-10 text-center dark:border-slate-800 dark:bg-slate-950/40">
                    <MessageSquarePlus
                      className="mx-auto h-8 w-8 text-indigo-600 dark:text-indigo-400"
                      aria-hidden="true"
                    />
                    <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
                      No conversations yet
                    </p>
                    <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                      Start a 1-on-1 chat or create a group conversation.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSidebarTab('people')}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
                      >
                        <Users className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Find people</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setIsCreateGroupOpen(true)}
                        className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                      >
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>New group</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  conversations.map((conv) => {
                    const isGroup = Boolean(conv.is_group);
                    const other = conv.other_user;
                    const title = isGroup
                      ? conv.name || 'Group Chat'
                      : other?.display_name || 'Unknown user';
                    const isActive = conv.id === activeConversationId;
                    const typingNames = Object.values(typingByConv[conv.id] || {});
                    const isTyping = typingNames.length > 0;
                    const lastMsg = conv.last_message;
                    const isOwnLastMsg = Boolean(lastMsg && lastMsg.sender_id === user?.id);
                    const isSystemLastMsg = lastMsg?.message_type === 'system';
                    const lastMsgDate = parseServerDate(lastMsg?.created_at);
                    const otherReadDate = parseServerDate(conv.other_last_read_at);
                    const isLastSeen =
                      isOwnLastMsg &&
                      !isSystemLastMsg &&
                      Boolean(otherReadDate && lastMsgDate && otherReadDate >= lastMsgDate);
                    const isLastDelivered =
                      isOwnLastMsg && !isSystemLastMsg && Boolean(lastMsg?.delivered_at);
                    const previewPrefix = isSystemLastMsg
                      ? ''
                      : isOwnLastMsg
                        ? 'You: '
                        : isGroup && lastMsg?.sender_display_name
                          ? `${lastMsg.sender_display_name}: `
                          : '';

                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => handleSelectConversation(conv)}
                        aria-label={
                          conv.unread_count > 0
                            ? `${title}, ${conv.unread_count} unread`
                            : title
                        }
                        className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
                          isActive
                            ? 'bg-indigo-50 ring-1 ring-indigo-500/40 dark:bg-indigo-600/20'
                            : 'hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                      >
                        {isGroup ? (
                          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 ring-2 ring-indigo-500/30 dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/35">
                            <Users className="h-5 w-5" aria-hidden="true" />
                          </div>
                        ) : (
                          <UserAvatar
                            displayName={other?.display_name}
                            username={other?.username}
                            avatarUrl={other?.avatar_url}
                            isOnline={other?.is_online}
                            size="md"
                            showStatus
                          />
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                                {title}
                              </p>
                              {isGroup ? (
                                <span className="shrink-0 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                                  {conv.member_count || (conv.members || []).length}
                                </span>
                              ) : (
                                <span
                                  title={
                                    other?.is_online
                                      ? 'Online now'
                                      : formatExactDateTime(other?.last_seen) ||
                                        formatLastSeen(other?.last_seen)
                                  }
                                  className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                    other?.is_online
                                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400'
                                  }`}
                                >
                                  {other?.is_online ? 'Online' : 'Offline'}
                                </span>
                              )}
                            </div>
                            <time
                              dateTime={
                                parseServerDate(lastMsg?.created_at || conv.updated_at)?.toISOString()
                              }
                              title={formatExactDateTime(lastMsg?.created_at || conv.updated_at)}
                              className={`shrink-0 text-[11px] ${
                                conv.unread_count > 0
                                  ? 'font-semibold text-indigo-600 dark:text-indigo-400'
                                  : 'text-slate-500 dark:text-slate-400'
                              }`}
                            >
                              {formatSidebarTime(lastMsg?.created_at || conv.updated_at)}
                            </time>
                          </div>

                          <div className="mt-0.5 flex items-center justify-between gap-2">
                            <p
                              className={`flex min-w-0 items-center gap-1 truncate text-xs ${
                                conv.unread_count > 0
                                  ? 'font-medium text-slate-900 dark:text-slate-200'
                                  : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {isTyping ? (
                                <span className="font-medium text-indigo-600 dark:text-indigo-400">
                                  {isGroup ? `${typingNames[0]} is typing…` : 'typing…'}
                                </span>
                              ) : lastMsg ? (
                                <>
                                  {isOwnLastMsg && !isSystemLastMsg && (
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
                                          className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400"
                                          aria-hidden="true"
                                        />
                                      ) : isLastDelivered ? (
                                        <CheckCheck
                                          className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400"
                                          aria-hidden="true"
                                        />
                                      ) : (
                                        <Check
                                          className="h-3.5 w-3.5 text-slate-500 dark:text-slate-400"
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
                                  {isGroup
                                    ? `${conv.member_count || 0} members`
                                    : other?.is_online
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
                totalMessageCount={paginationByConv[activeConversation.id]?.totalCount ?? null}
                isLoadingMessages={isLoadingMessages}
                isLoadingOlder={isLoadingOlder}
                loadOlderError={loadOlderError}
                typingUserNames={Object.values(typingByConv[activeConversation.id] || {})}
                onLoadOlder={handleLoadOlderMessages}
                onSendMessage={handleSendMessage}
                onDeleteMessage={handleDeleteMessage}
                onRetryMessage={handleRetryMessage}
                onTypingChange={handleTypingChange}
                onOpenGroupInfo={() => setIsGroupInfoOpen(true)}
                onBack={handleCloseActiveConversation}
              />
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center bg-slate-50/60 px-6 text-center dark:bg-transparent">
                <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-100 ring-1 ring-indigo-500/30 dark:bg-indigo-600/15">
                  <MessageSquare
                    className="h-8 w-8 text-indigo-600 dark:text-indigo-400"
                    aria-hidden="true"
                  />
                </div>
                <h1 className="mt-4 text-xl font-semibold text-slate-900 dark:text-white">
                  Your Connectify conversations
                </h1>
                <p className="mt-1.5 max-w-sm text-sm text-slate-600 dark:text-slate-400">
                  Select an existing conversation on the left, find a person for 1-on-1 chat, or
                  start a group conversation.
                </p>
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSidebarTab('people')}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400"
                  >
                    <Users className="h-4 w-4" aria-hidden="true" />
                    <span>Find people</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCreateGroupOpen(true)}
                    className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400 dark:border-slate-700 dark:bg-slate-800/90 dark:text-slate-100 dark:hover:bg-slate-800"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                    <span>Create group</span>
                  </button>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>

      <CreateGroupModal
        isOpen={isCreateGroupOpen}
        onClose={() => setIsCreateGroupOpen(false)}
        onCreated={(created) => {
          setPaginationByConv((prev) => {
        const current = prev[convId];
        if (!current || typeof current.totalCount !== 'number') return prev;
        return {
          ...prev,
          [convId]: {
            ...current,
            totalCount: Math.max(0, current.totalCount - 1),
          },
        };
      });

      setConversations((prev) => {
            const exists = prev.some((c) => c.id === created.id);
            return exists ? prev : [created, ...prev];
          });
          handleSelectConversation(created);
          setSidebarTab('chats');
        }}
      />

      {activeConversation?.is_group && (
        <GroupInfoModal
          isOpen={isGroupInfoOpen}
          conversation={activeConversation}
          currentUser={user}
          onClose={() => setIsGroupInfoOpen(false)}
          onUpdated={(updated) => {
            setConversations((prev) =>
              prev.map((c) => (c.id === updated.id ? updated : c)),
            );
          }}
          onLeftGroup={(removedId) => {
            setConversations((prev) => prev.filter((c) => c.id !== removedId));
            setActiveConversationId(null);
          }}
        />
      )}

      {toastNotification && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-[max(0.75rem,env(safe-area-inset-top))] inset-x-3 sm:top-auto sm:bottom-5 sm:left-auto sm:right-5 sm:w-full sm:max-w-sm z-50 flex items-start gap-3 rounded-2xl border border-indigo-200 bg-white/95 p-3.5 sm:p-4 shadow-2xl backdrop-blur dark:border-indigo-500/40 dark:bg-slate-900/95"
        >
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-600/20 dark:text-indigo-300">
            <MessageSquare className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
              {toastNotification.senderName}
            </p>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-600 dark:text-slate-300">
              {toastNotification.content}
            </p>
            <button
              type="button"
              onClick={() => {
                const targetConv = conversationsRef.current.find(
                  (c) => c.id === toastNotification.conversationId,
                );
                if (targetConv) {
                  handleSelectConversation(targetConv);
                } else {
                  setActiveConversationId(toastNotification.conversationId);
                }
                setSidebarTab('chats');
                setToastNotification(null);
              }}
              className="mt-2 inline-flex min-h-8 items-center text-xs font-semibold text-indigo-600 hover:text-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 rounded dark:text-indigo-400 dark:hover:text-indigo-300"
            >
              Open chat
            </button>
          </div>
          <button
            type="button"
            onClick={() => setToastNotification(null)}
            aria-label="Dismiss notification"
            className="touch-hit-area rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}
