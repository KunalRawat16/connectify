import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock,
  Download,
  FileText,
  Loader2,
  Paperclip,
  RotateCw,
  Send,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { resolveAttachmentUrl, uploadsApi } from '../api/client';
import { useMinuteTick } from '../hooks/useMinuteTick';
import {
  formatExactDateTime,
  formatLastSeen,
  formatMessageDayLabel,
  formatMessageTime,
  isSameCalendarDay,
  parseServerDate,
} from '../utils/date';
import { UserAvatar } from './UserAvatar';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

function formatFileSize(bytes) {
  if (!bytes && bytes !== 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function useNativeDialog(dialogRef, isOpen) {
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    if (isOpen) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (dialog.open) {
      dialog.close();
    }

    // Light-dismiss fallback for browsers without <dialog closedby="any">
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      const onPointerDown = (e) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e) => {
        if (pressedOutside && isOutside(e)) dialog.close();
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      return () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return undefined;
  }, [dialogRef, isOpen]);
}

export function ChatWindow({
  conversation,
  currentUser,
  messages,
  initialUnreadCount = 0,
  hasMore,
  totalMessageCount = null,
  isLoadingMessages,
  isLoadingOlder,
  loadOlderError = '',
  typingUserNames = [],
  onLoadOlder,
  onSendMessage,
  onDeleteMessage,
  onRetryMessage,
  onTypingChange,
  onOpenGroupInfo,
  onBack,
}) {
  const [draft, setDraft] = useState('');
  const [sendError, setSendError] = useState('');
  const [pendingAttachment, setPendingAttachment] = useState(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [isUploading, setIsUploading] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [isScrolledUp, setIsScrolledUp] = useState(false);
  const [lightboxImage, setLightboxImage] = useState(null);
  const [deleteCandidate, setDeleteCandidate] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const isGroup = Boolean(conversation?.is_group);
  const otherUser = conversation?.other_user;
  const otherLastReadDate = parseServerDate(conversation?.other_last_read_at);
  const isOtherTyping = typingUserNames.length > 0;
  const onlineMemberCount = isGroup
    ? (conversation?.members || []).filter((m) => m.is_online).length
    : 0;

  const typingText =
    typingUserNames.length === 1
      ? `${typingUserNames[0]} is typing…`
      : typingUserNames.length === 2
        ? `${typingUserNames[0]} and ${typingUserNames[1]} are typing…`
        : typingUserNames.length > 2
          ? `${typingUserNames.length} people are typing…`
          : '';

  useMinuteTick(!isGroup && !otherUser?.is_online);

  const formRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);
  const dialogRef = useRef(null);
  const deleteDialogRef = useRef(null);
  const scrollContainerRef = useRef(null);
  const bottomAnchorRef = useRef(null);
  const typingStopTimerRef = useRef(null);
  const isTypingActiveRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const dragDepthRef = useRef(0);
  const prevConversationIdRef = useRef(null);
  const prevFirstMessageIdRef = useRef(null);
  const prevLastMessageIdRef = useRef(null);
  const prevScrollHeightRef = useRef(0);
  const autoLoadTriggeredRef = useRef(false);

  // Revoke object URL when pending attachment changes or unmounts
  useEffect(() => {
    const previewUrl = pendingAttachment?.previewUrl;
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [pendingAttachment]);

  useNativeDialog(dialogRef, Boolean(lightboxImage));
  useNativeDialog(deleteDialogRef, Boolean(deleteCandidate));

  useEffect(() => {
    setDraft('');
    setSendError('');
    setPendingAttachment(null);
    setUploadProgress(0);
    setIsUploading(false);
    setLightboxImage(null);
    setDeleteCandidate(null);
    setIsDeleting(false);
    setDeleteError('');
    setIsScrolledUp(false);
    autoLoadTriggeredRef.current = false;
    prevFirstMessageIdRef.current = null;
    prevLastMessageIdRef.current = null;
    prevScrollHeightRef.current = 0;
    if (isTypingActiveRef.current) {
      isTypingActiveRef.current = false;
      lastTypingSentAtRef.current = 0;
      onTypingChange?.(false);
    }
    clearTimeout(typingStopTimerRef.current);
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto';
      // Avoid stealing focus and forcing the soft keyboard open immediately on small touch devices
      if (typeof window === 'undefined' || window.innerWidth >= 1024) {
        textareaRef.current.focus();
      }
    }
  }, [conversation?.id, onTypingChange]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [draft]);

  useEffect(() => {
    return () => {
      clearTimeout(typingStopTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!isLoadingOlder) {
      autoLoadTriggeredRef.current = false;
    }
  }, [isLoadingOlder]);

  useLayoutEffect(() => {
    const el = scrollContainerRef.current;
    const convChanged = prevConversationIdRef.current !== conversation?.id;
    const firstMessage = messages[0];
    const lastMessage = messages[messages.length - 1];
    const firstMsgChanged =
      Boolean(firstMessage) && firstMessage.id !== prevFirstMessageIdRef.current;
    const lastMsgChanged =
      Boolean(lastMessage) && lastMessage.id !== prevLastMessageIdRef.current;

    if (convChanged) {
      bottomAnchorRef.current?.scrollIntoView({ behavior: 'auto' });
      setIsScrolledUp(false);
    } else if (firstMsgChanged && !lastMsgChanged && el && prevScrollHeightRef.current > 0) {
      // Preserve reading scroll position when older messages are prepended above
      const heightAdded = el.scrollHeight - prevScrollHeightRef.current;
      if (heightAdded > 0) {
        el.scrollTop += heightAdded;
      }
    } else if (lastMsgChanged) {
      const sentByMe = lastMessage.sender_id === currentUser?.id;
      const distanceFromBottom = el
        ? el.scrollHeight - el.scrollTop - el.clientHeight
        : 0;
      if (sentByMe || distanceFromBottom < 260) {
        bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
    } else if (isOtherTyping && el) {
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom < 140) {
        bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
    }

    if (el) {
      prevScrollHeightRef.current = el.scrollHeight;
    }
    prevConversationIdRef.current = conversation?.id;
    prevFirstMessageIdRef.current = firstMessage?.id || null;
    prevLastMessageIdRef.current = lastMessage?.id || null;
  }, [conversation?.id, messages, isOtherTyping, currentUser?.id]);

  function handleMessagesScroll(event) {
    const el = event.currentTarget;
    prevScrollHeightRef.current = el.scrollHeight;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsScrolledUp(distanceFromBottom > 240);

    if (
      el.scrollTop <= 80 &&
      hasMore &&
      !isLoadingOlder &&
      !loadOlderError &&
      !autoLoadTriggeredRef.current
    ) {
      autoLoadTriggeredRef.current = true;
      onLoadOlder?.();
    }
  }

  function handleJumpToLatest() {
    bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
  }

  function notifyTyping(active) {
    const now = Date.now();
    if (active) {
      if (isTypingActiveRef.current && now - lastTypingSentAtRef.current < 2000) {
        return;
      }
      isTypingActiveRef.current = true;
      lastTypingSentAtRef.current = now;
      onTypingChange?.(true);
    } else {
      if (!isTypingActiveRef.current) return;
      isTypingActiveRef.current = false;
      lastTypingSentAtRef.current = 0;
      onTypingChange?.(false);
    }
  }

  function handleSelectFile(file) {
    if (!file) return;
    setSendError('');

    if (file.size === 0) {
      setSendError('Selected file is empty.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setSendError('File exceeds the 10 MB maximum upload size.');
      return;
    }

    const isImage = file.type.startsWith('image/') && file.type !== 'image/svg+xml';
    const previewUrl = isImage ? URL.createObjectURL(file) : null;
    setPendingAttachment({
      file,
      isImage,
      previewUrl,
    });
    textareaRef.current?.focus();
  }

  function handleFileInputChange(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    handleSelectFile(file);
  }

  function handlePaste(event) {
    const files = event.clipboardData?.files;
    if (files && files.length > 0) {
      const firstFile = files[0];
      if (firstFile.type.startsWith('image/')) {
        event.preventDefault();
        handleSelectFile(firstFile);
      }
    }
  }

  function handleDragEnter(event) {
    event.preventDefault();
    dragDepthRef.current += 1;
    if (event.dataTransfer?.types?.includes('Files')) {
      setIsDraggingOver(true);
    }
  }

  function handleDragOver(event) {
    event.preventDefault();
  }

  function handleDragLeave(event) {
    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingOver(false);
    }
  }

  function handleDrop(event) {
    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingOver(false);
    const file = event.dataTransfer?.files?.[0];
    handleSelectFile(file);
  }

  function handleRequestDelete(message) {
    if (!onDeleteMessage || !message) return;
    if (message.failed) {
      onDeleteMessage(message);
      return;
    }
    setDeleteError('');
    setDeleteCandidate(message);
  }

  async function handleConfirmDelete() {
    if (!deleteCandidate || !onDeleteMessage || isDeleting) return;
    setDeleteError('');
    setIsDeleting(true);
    try {
      await onDeleteMessage(deleteCandidate);
      setDeleteCandidate(null);
    } catch (err) {
      setDeleteError(err.message || 'Could not delete message.');
    } finally {
      setIsDeleting(false);
    }
  }

  function handleDraftChange(event) {
    const nextValue = event.target.value;
    setDraft(nextValue);
    if (sendError) setSendError('');

    if (nextValue.trim()) {
      notifyTyping(true);
      clearTimeout(typingStopTimerRef.current);
      typingStopTimerRef.current = setTimeout(() => {
        notifyTyping(false);
      }, 2000);
    } else {
      clearTimeout(typingStopTimerRef.current);
      notifyTyping(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isUploading) return;

    const cleaned = draft.trim();
    const attachmentToSend = pendingAttachment;
    if (!cleaned && !attachmentToSend) return;

    setSendError('');
    clearTimeout(typingStopTimerRef.current);
    notifyTyping(false);

    let uploadedMeta = null;
    if (attachmentToSend) {
      setIsUploading(true);
      setUploadProgress(0);
      try {
        uploadedMeta = await uploadsApi.uploadFile(attachmentToSend.file, setUploadProgress);
      } catch (err) {
        setIsUploading(false);
        setSendError(err.message || 'Could not upload file.');
        return;
      } finally {
        setIsUploading(false);
      }
    }

    setDraft('');
    setPendingAttachment(null);
    setUploadProgress(0);

    try {
      await onSendMessage({
        content: cleaned,
        message_type: uploadedMeta?.message_type || 'text',
        attachment_url: uploadedMeta?.attachment_url || null,
        attachment_name: uploadedMeta?.attachment_name || null,
        attachment_mime_type: uploadedMeta?.attachment_mime_type || null,
        attachment_size: uploadedMeta?.attachment_size ?? null,
      });
    } catch (err) {
      setDraft(cleaned);
      setSendError(err.message || 'Failed to send message.');
    }
  }

  function handleKeyDown(event) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      // IME-safe Enter submission across Chrome, Firefox, Edge, and Safari
      if (event.nativeEvent?.isComposing || event.keyCode === 229) {
        return;
      }
      formRef.current?.requestSubmit();
    }
  }

  const canSend = (Boolean(draft.trim()) || Boolean(pendingAttachment)) && !isUploading;

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative flex h-full flex-col bg-slate-50/70 dark:bg-slate-900/70"
    >
      {/* Drag-and-drop overlay */}
      {isDraggingOver && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-indigo-500 bg-white/90 backdrop-blur-sm dark:border-indigo-400 dark:bg-slate-950/85">
          <Upload className="h-10 w-10 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            Drop image or file to attach
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">Maximum size: 10 MB</p>
        </div>
      )}

      {/* Chat Header */}
      <header className="flex items-center justify-between gap-2.5 border-b border-slate-200 bg-white/95 safe-top-bar pb-3 sm:gap-3 sm:px-5 sm:py-3.5 dark:border-slate-800 dark:bg-slate-900/90">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-slate-300 bg-white text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 lg:hidden dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {isGroup ? (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 ring-2 ring-indigo-500/30 dark:bg-indigo-600/25 dark:text-indigo-300 dark:ring-indigo-500/35">
              <Users className="h-5 w-5" aria-hidden="true" />
            </div>
          ) : (
            <UserAvatar
              displayName={otherUser?.display_name}
              username={otherUser?.username}
              avatarUrl={otherUser?.avatar_url}
              isOnline={otherUser?.is_online}
              size="md"
              showStatus
            />
          )}

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <h2 className="text-sm sm:text-base font-semibold leading-snug text-slate-900 dark:text-white break-words">
                {isGroup
                  ? conversation?.name || 'Group Chat'
                  : otherUser?.display_name || 'Direct Chat'}
              </h2>
              {isGroup ? (
                <span className="inline-flex shrink-0 items-center rounded-full bg-indigo-100 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:bg-indigo-500/15 dark:text-indigo-300">
                  {conversation?.member_count || (conversation?.members || []).length} members
                </span>
              ) : (
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    otherUser?.is_online
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      otherUser?.is_online
                        ? 'bg-emerald-600 dark:bg-emerald-400'
                        : 'bg-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  {otherUser?.is_online ? 'Online' : 'Offline'}
                </span>
              )}
            </div>
            <p className="truncate text-xs text-slate-600 dark:text-slate-400">
              {isOtherTyping ? (
                <span className="font-medium text-indigo-600 dark:text-indigo-400">
                  {isGroup ? typingText : 'typing…'}
                </span>
              ) : isGroup ? (
                <span>{onlineMemberCount} online</span>
              ) : otherUser?.is_online ? (
                <span>@{otherUser.username} · Active now</span>
              ) : (
                <span title={formatExactDateTime(otherUser?.last_seen)}>
                  @{otherUser?.username} · {formatLastSeen(otherUser?.last_seen)}
                </span>
              )}
            </p>
          </div>
        </div>

        {isGroup && onOpenGroupInfo && (
          <button
            type="button"
            onClick={onOpenGroupInfo}
            aria-label="Open group members and settings"
            className="inline-flex min-h-11 min-w-11 sm:min-h-10 sm:min-w-0 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors"
          >
            <Users className="h-4 w-4 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span className="hidden sm:inline">Members</span>
          </button>
        )}
      </header>

      {/* Message Feed */}
      <div
        ref={scrollContainerRef}
        onScroll={handleMessagesScroll}
        className="flex-1 overflow-y-auto overscroll-y-contain px-3 py-3 sm:px-5 sm:py-4 space-y-3"
      >
        {hasMore ? (
          <div className="flex flex-col items-center gap-1.5 pb-2">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={isLoadingOlder}
              className="inline-flex min-h-10 sm:min-h-8 items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              {isLoadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{isLoadingOlder ? 'Loading older messages…' : 'Load older messages'}</span>
            </button>
            {typeof totalMessageCount === 'number' && totalMessageCount > messages.length && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Showing {messages.length} of {totalMessageCount} messages
              </span>
            )}
            {loadOlderError && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{loadOlderError}</span>
              </p>
            )}
          </div>
        ) : (
          messages.length >= 10 && (
            <div className="flex justify-center pb-1">
              <span className="rounded-full border border-slate-200 bg-slate-100 px-3 py-0.5 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400">
                Beginning of conversation
              </span>
            </div>
          )
        )}

        {isLoadingMessages ? (
          <div className="flex h-full items-center justify-center gap-2 py-12 text-sm text-slate-600 dark:text-slate-400">
            <Loader2
              className="h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400"
              aria-hidden="true"
            />
            <span>Loading conversation…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            {isGroup ? (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-100 text-indigo-700 ring-2 ring-indigo-500/30 dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/35">
                <Users className="h-8 w-8" aria-hidden="true" />
              </div>
            ) : (
              <UserAvatar
                displayName={otherUser?.display_name}
                username={otherUser?.username}
                avatarUrl={otherUser?.avatar_url}
                isOnline={otherUser?.is_online}
                size="lg"
                showStatus
              />
            )}
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-200">
              Start chatting {isGroup ? `in ${conversation?.name}` : `with ${otherUser?.display_name}`}
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-600 dark:text-slate-400">
              Send messages, drag &amp; drop images or files, or paste a screenshot below.
            </p>
          </div>
        ) : (
          (() => {
            let firstUnreadIndex = -1;
            if (initialUnreadCount > 0) {
              let remaining = initialUnreadCount;
              for (let i = messages.length - 1; i >= 0; i -= 1) {
                if (messages[i].sender_id !== currentUser?.id) {
                  firstUnreadIndex = i;
                  remaining -= 1;
                  if (remaining <= 0) break;
                }
              }
            }

            return messages.map((message, index) => {
              const isSystem = message.message_type === 'system';
              const isOwn = message.sender_id === currentUser?.id;
              const isLatestMessage = index === messages.length - 1;
              const showUnreadDivider = index === firstUnreadIndex;
              const createdDate = parseServerDate(message.created_at);
              const prevMessage = index > 0 ? messages[index - 1] : null;
              const prevCreatedDate = prevMessage ? parseServerDate(prevMessage.created_at) : null;
              const showDayDivider =
                index === 0 || !isSameCalendarDay(createdDate, prevCreatedDate);
              const dayLabel = showDayDivider ? formatMessageDayLabel(message.created_at) : '';
              const showGroupSender =
                isGroup &&
                !isOwn &&
                !isSystem &&
                (showDayDivider ||
                  showUnreadDivider ||
                  prevMessage?.message_type === 'system' ||
                  prevMessage?.sender_id !== message.sender_id);
              const isSeen =
                isOwn &&
                !message.pending &&
                !message.failed &&
                Boolean(otherLastReadDate && createdDate && otherLastReadDate >= createdDate);
              const isDelivered =
                isOwn && !message.pending && !message.failed && Boolean(message.delivered_at);

              const statusLabel = message.pending
                ? 'Sending'
                : isSeen
                  ? 'Seen'
                  : isDelivered
                    ? 'Delivered'
                    : 'Sent';

              const statusTitle = message.pending
                ? 'Sending…'
                : isSeen
                  ? `Seen at ${formatMessageTime(conversation?.other_last_read_at)}`
                  : isDelivered
                    ? `Delivered at ${formatMessageTime(message.delivered_at)}`
                    : `Sent at ${formatMessageTime(message.created_at)}`;

              const resolvedAttachmentUrl = resolveAttachmentUrl(message.attachment_url);
              const isImageAttachment =
                message.message_type === 'image' && Boolean(resolvedAttachmentUrl);
              const isFileAttachment =
                message.message_type === 'file' && Boolean(resolvedAttachmentUrl);

              return (
                <div key={message.id}>
                  {showDayDivider && dayLabel && (
                    <div className="my-3 flex items-center gap-3" role="separator">
                      <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                      <span className="rounded-full border border-slate-200 bg-white px-3 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                        {dayLabel}
                      </span>
                      <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
                    </div>
                  )}

                  {showUnreadDivider && (
                    <div className="my-3 flex items-center gap-3" role="separator">
                      <div className="h-px flex-1 bg-indigo-500/35 dark:bg-indigo-500/40" />
                      <span className="rounded-full bg-indigo-100 px-3 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                        {initialUnreadCount === 1
                          ? '1 unread message'
                          : `${initialUnreadCount} unread messages`}
                      </span>
                      <div className="h-px flex-1 bg-indigo-500/35 dark:bg-indigo-500/40" />
                    </div>
                  )}

                  {isSystem ? (
                    <div className="my-2 flex justify-center">
                      <span className="rounded-full border border-slate-200 bg-slate-100 px-3.5 py-1 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-400">
                        {message.content}
                      </span>
                    </div>
                  ) : (
                    <div className={`group flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                      {showGroupSender && (
                        <div className="mb-1 flex items-center gap-1.5 px-1">
                          <span className="text-xs font-medium text-indigo-600 dark:text-indigo-300">
                            {message.sender_display_name || message.sender_username || 'Member'}
                          </span>
                        </div>
                      )}
                      <div className="flex max-w-[88%] sm:max-w-[72%] items-end gap-1.5">
                        {isOwn && !message.pending && onDeleteMessage && (
                          <button
                            type="button"
                            onClick={() => handleRequestDelete(message)}
                            aria-label={
                              message.failed ? 'Discard failed message' : 'Delete message'
                            }
                            title={message.failed ? 'Remove failed message' : 'Delete message'}
                            className="touch-hit-area mb-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 opacity-75 transition-opacity hover:bg-rose-100 hover:text-rose-600 focus-visible:opacity-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 dark:text-slate-500 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}

                        <div
                          className={`min-w-0 flex-1 rounded-2xl px-3.5 py-2.5 shadow-sm ${
                            isOwn
                              ? message.failed
                                ? 'rounded-br-md border border-rose-300 bg-rose-50 text-rose-900 dark:border-rose-500/60 dark:bg-rose-950/70 dark:text-rose-100'
                                : 'rounded-br-md bg-indigo-600 text-white'
                              : 'rounded-bl-md border border-slate-200 bg-white text-slate-900 dark:border-slate-800 dark:bg-slate-800/90 dark:text-slate-100'
                          } ${message.pending ? 'opacity-75' : ''}`}
                        >
                      {isImageAttachment && (
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              url: resolvedAttachmentUrl,
                              name: message.attachment_name || 'Image',
                            })
                          }
                          aria-label={`View full image ${message.attachment_name || ''}`}
                          className="group block overflow-hidden rounded-xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        >
                          <img
                            src={resolvedAttachmentUrl}
                            alt={message.attachment_name || 'Shared image'}
                            loading="lazy"
                            className="max-h-72 w-auto max-w-full rounded-xl object-contain bg-slate-100 dark:bg-slate-950/40 transition-transform group-hover:scale-[1.01]"
                          />
                        </button>
                      )}

                      {isFileAttachment && (
                        <a
                          href={resolvedAttachmentUrl}
                          download={message.attachment_name || 'attachment'}
                          className={`flex items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-white ${
                            isOwn
                              ? 'border-indigo-400/40 bg-indigo-700/60 hover:bg-indigo-700/80'
                              : 'border-slate-200 bg-slate-50 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900/80 dark:hover:bg-slate-900'
                          }`}
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                              isOwn ? 'bg-indigo-500/50' : 'bg-slate-200/80 dark:bg-slate-800'
                            }`}
                          >
                            <FileText className="h-5 w-5" aria-hidden="true" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium">
                              {message.attachment_name || 'Attachment'}
                            </p>
                            {message.attachment_size != null && (
                              <p
                                className={`text-xs ${
                                  isOwn ? 'text-indigo-200' : 'text-slate-600 dark:text-slate-400'
                                }`}
                              >
                                {formatFileSize(message.attachment_size)}
                              </p>
                            )}
                          </div>
                          <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                        </a>
                      )}

                      {message.content && (
                        <p
                          className={`whitespace-pre-wrap [overflow-wrap:anywhere] text-sm leading-relaxed ${
                            isImageAttachment || isFileAttachment ? 'mt-2' : ''
                          }`}
                        >
                          {message.content}
                        </p>
                      )}

                      <div
                        className={`mt-1 flex items-center justify-end gap-1.5 text-[11px] ${
                          isOwn
                            ? message.failed
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-indigo-100 dark:text-indigo-200'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {message.failed ? (
                          <>
                            <span>{message.errorDetail || 'Not delivered'}</span>
                            {onRetryMessage && (
                              <button
                                type="button"
                                onClick={() => onRetryMessage(message)}
                                className="inline-flex items-center gap-1 rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-800 hover:bg-rose-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500 dark:bg-rose-500/20 dark:text-rose-200 dark:hover:bg-rose-500/35 dark:focus-visible:outline-rose-400"
                              >
                                <RotateCw className="h-3 w-3" aria-hidden="true" />
                                <span>Retry</span>
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            {message.edited_at && (
                              <span
                                title={`Edited ${formatExactDateTime(message.edited_at)}`}
                                className="italic opacity-80"
                              >
                                (edited)
                              </span>
                            )}
                            <time
                              dateTime={createdDate?.toISOString()}
                              title={formatExactDateTime(message.created_at)}
                            >
                              {formatMessageTime(message.created_at)}
                            </time>
                            {isOwn && (
                              <span title={statusTitle} aria-label={statusLabel}>
                                {message.pending ? (
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : isSeen ? (
                                  <CheckCheck
                                    className="h-3.5 w-3.5 text-sky-200 dark:text-sky-300"
                                    aria-hidden="true"
                                  />
                                ) : isDelivered ? (
                                  <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                              </span>
                            )}
                          </>
                        )}
                      </div>
                        </div>
                      </div>

                    {isOwn && isLatestMessage && !message.failed && (
                      <span
                        className={`mt-1 px-1 text-[11px] font-medium ${
                          isSeen
                            ? 'text-sky-600 dark:text-sky-400'
                            : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        {statusLabel}
                      </span>
                    )}
                    </div>
                  )}
                </div>
              );
            });
          })()
        )}

        {isOtherTyping && (
          <div className="flex justify-start" role="status" aria-live="polite">
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700 shadow-sm dark:border-slate-800 dark:bg-slate-800/85 dark:text-slate-300">
              <span className="flex items-center gap-1" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-indigo-500 dark:bg-indigo-400 animate-bounce [animation-delay:-0.3s]" />
                <span className="h-2 w-2 rounded-full bg-indigo-500 dark:bg-indigo-400 animate-bounce [animation-delay:-0.15s]" />
                <span className="h-2 w-2 rounded-full bg-indigo-500 dark:bg-indigo-400 animate-bounce" />
              </span>
              <span className="visually-hidden">
                {typingText || `${otherUser?.display_name || 'User'} is typing`}
              </span>
              {isGroup && (
                <span className="text-[11px] text-slate-700 dark:text-slate-300" aria-hidden="true">
                  {typingText}
                </span>
              )}
            </div>
          </div>
        )}

        <div ref={bottomAnchorRef} />
      </div>

      {/* Jump to latest floating pill when browsing older history */}
      {isScrolledUp && messages.length > 0 && (
        <div className="pointer-events-none relative flex justify-end px-4">
          <button
            type="button"
            onClick={handleJumpToLatest}
            aria-label="Jump to latest messages"
            className="pointer-events-auto absolute bottom-3 right-4 inline-flex min-h-10 items-center gap-1.5 rounded-full border border-slate-300 bg-white/95 px-3.5 py-1.5 text-xs font-semibold text-slate-700 shadow-lg backdrop-blur hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <ArrowDown className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
            <span>Jump to latest</span>
          </button>
        </div>
      )}

      {/* Composer & Attachment Preview */}
      <footer className="border-t border-slate-200 bg-white/95 pt-2.5 safe-bottom-bar sm:p-4 dark:border-slate-800 dark:bg-slate-900/90">
        {sendError && (
          <p
            role="alert"
            className="mb-2 flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{sendError}</span>
          </p>
        )}

        {pendingAttachment && (
          <div className="mb-3 rounded-xl border border-slate-200 bg-slate-50 p-2.5 dark:border-slate-700 dark:bg-slate-950/90">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {pendingAttachment.isImage && pendingAttachment.previewUrl ? (
                  <img
                    src={pendingAttachment.previewUrl}
                    alt={pendingAttachment.file.name}
                    className="h-12 w-12 shrink-0 rounded-lg object-cover border border-slate-300 dark:border-slate-700"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-200 text-indigo-700 dark:bg-slate-800 dark:text-indigo-300">
                    <FileText className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}

                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                    {pendingAttachment.file.name}
                  </p>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    {formatFileSize(pendingAttachment.file.size)}
                    {isUploading ? ` · Uploading ${uploadProgress}%` : ''}
                  </p>
                </div>
              </div>

              {!isUploading && (
                <button
                  type="button"
                  onClick={() => setPendingAttachment(null)}
                  aria-label="Remove attachment"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-200 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {isUploading && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
                <div
                  className="h-full bg-indigo-600 dark:bg-indigo-500 transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            )}
          </div>
        )}

        <form ref={formRef} onSubmit={handleSubmit} className="flex items-end gap-2">
          <input
            ref={fileInputRef}
            type="file"
            onChange={handleFileInputChange}
            accept="image/jpeg,image/png,image/webp,image/gif,application/pdf,.txt,.csv,.json,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,audio/*,video/mp4,video/webm"
            className="visually-hidden"
            tabIndex={-1}
          />

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isUploading}
            aria-label="Attach image or file"
            title="Attach image or file (max 10 MB)"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-400/80 bg-white text-slate-600 hover:border-slate-500 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-950/80 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-white transition-colors"
          >
            <Paperclip className="h-4 w-4" aria-hidden="true" />
          </button>

          <label htmlFor="chat-input" className="visually-hidden">
            Message {otherUser?.display_name || 'user'}
          </label>
          <textarea
            ref={textareaRef}
            id="chat-input"
            name="message"
            rows={1}
            maxLength={4000}
            value={draft}
            onChange={handleDraftChange}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            onBlur={() => {
              clearTimeout(typingStopTimerRef.current);
              notifyTyping(false);
            }}
            placeholder={
              pendingAttachment
                ? 'Add a caption (optional)…'
                : `Message ${isGroup ? conversation?.name || 'group' : otherUser?.display_name || ''}…`
            }
            className="block max-h-32 min-h-12 flex-1 resize-none rounded-xl border border-slate-400/80 bg-white px-3.5 py-3 text-base text-slate-900 placeholder:text-slate-400 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/90 dark:text-white dark:placeholder:text-slate-500 dark:hover:border-slate-600"
          />

          <button
            type="submit"
            disabled={!canSend}
            aria-label="Send message"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-indigo-600 text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-45 transition-colors"
          >
            {isUploading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <Send className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </form>
      </footer>

      {/* Native <dialog> Image Lightbox */}
      <dialog
        ref={dialogRef}
        {...{ closedby: 'any' }}
        onClose={() => setLightboxImage(null)}
        aria-label={lightboxImage?.name || 'Image preview'}
        className="m-auto w-[calc(100%-1.5rem)] sm:w-auto max-h-[90dvh] max-w-[94vw] overflow-hidden rounded-2xl border border-slate-200 bg-white p-3 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
      >
        {lightboxImage && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-3 px-1">
              <p className="truncate text-sm font-medium text-slate-800 dark:text-slate-200">
                {lightboxImage.name}
              </p>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.name}
                  className="inline-flex min-h-11 sm:min-h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  autoFocus
                  aria-label="Close image preview"
                  className="inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-lg border border-slate-300 bg-white text-slate-600 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[72dvh] w-auto max-w-full mx-auto rounded-xl object-contain"
            />
          </div>
        )}
      </dialog>

      {/* Native <dialog> Delete Message Confirmation */}
      <dialog
        ref={deleteDialogRef}
        {...{ closedby: 'any' }}
        onClose={() => {
          if (!isDeleting) {
            setDeleteCandidate(null);
            setDeleteError('');
          }
        }}
        aria-labelledby="delete-message-title"
        className="m-auto w-[calc(100%-1.5rem)] sm:w-full max-w-sm overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
      >
        {deleteCandidate && (
          <div className="p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2
                  id="delete-message-title"
                  className="text-base font-semibold text-slate-900 dark:text-white"
                >
                  Delete message?
                </h2>
                <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
                  This will permanently remove this message for everyone in the conversation.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
              <p className="line-clamp-3 [overflow-wrap:anywhere]">
                {deleteCandidate.content ||
                  (deleteCandidate.message_type === 'image'
                    ? `Photo: ${deleteCandidate.attachment_name || 'Image'}`
                    : deleteCandidate.attachment_name || 'Attachment')}
              </p>
            </div>

            {deleteError && (
              <p
                role="alert"
                className="flex items-center gap-1.5 text-xs text-rose-600 dark:text-rose-400"
              >
                <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{deleteError}</span>
              </p>
            )}

            <div className="flex items-center justify-end gap-2.5 pt-1">
              <button
                type="button"
                autoFocus
                disabled={isDeleting}
                onClick={() => {
                  setDeleteCandidate(null);
                  setDeleteError('');
                }}
                className="inline-flex min-h-11 sm:min-h-10 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isDeleting}
                onClick={handleConfirmDelete}
                className="inline-flex min-h-11 sm:min-h-10 items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2 text-sm font-semibold text-white shadow-lg shadow-rose-600/20 hover:bg-rose-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400 disabled:opacity-60"
              >
                {isDeleting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                <span>{isDeleting ? 'Deleting…' : 'Delete'}</span>
              </button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
