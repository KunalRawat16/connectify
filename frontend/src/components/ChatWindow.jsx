import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertCircle,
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

export function ChatWindow({
  conversation,
  currentUser,
  messages,
  initialUnreadCount = 0,
  hasMore,
  isLoadingMessages,
  isLoadingOlder,
  typingUserNames = [],
  onLoadOlder,
  onSendMessage,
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
  const [lightboxImage, setLightboxImage] = useState(null);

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
  const scrollContainerRef = useRef(null);
  const bottomAnchorRef = useRef(null);
  const typingStopTimerRef = useRef(null);
  const isTypingActiveRef = useRef(false);
  const lastTypingSentAtRef = useRef(0);
  const dragDepthRef = useRef(0);
  const prevConversationIdRef = useRef(null);
  const prevLastMessageIdRef = useRef(null);

  // Revoke object URL when pending attachment changes or unmounts
  useEffect(() => {
    const previewUrl = pendingAttachment?.previewUrl;
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [pendingAttachment]);

  // Open/close native <dialog> lightbox cleanly
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    if (lightboxImage) {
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
  }, [lightboxImage]);

  useEffect(() => {
    setDraft('');
    setSendError('');
    setPendingAttachment(null);
    setUploadProgress(0);
    setIsUploading(false);
    setLightboxImage(null);
    if (isTypingActiveRef.current) {
      isTypingActiveRef.current = false;
      lastTypingSentAtRef.current = 0;
      onTypingChange?.(false);
    }
    clearTimeout(typingStopTimerRef.current);
    textareaRef.current?.focus();
  }, [conversation?.id, onTypingChange]);

  useEffect(() => {
    return () => {
      clearTimeout(typingStopTimerRef.current);
    };
  }, []);

  useLayoutEffect(() => {
    const convChanged = prevConversationIdRef.current !== conversation?.id;
    const lastMessage = messages[messages.length - 1];
    const lastMsgChanged = lastMessage && lastMessage.id !== prevLastMessageIdRef.current;

    if (convChanged || lastMsgChanged) {
      bottomAnchorRef.current?.scrollIntoView({
        behavior: convChanged ? 'auto' : 'smooth',
      });
    } else if (isOtherTyping && scrollContainerRef.current) {
      const el = scrollContainerRef.current;
      const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (distanceFromBottom < 140) {
        bottomAnchorRef.current?.scrollIntoView({ behavior: 'smooth' });
      }
    }

    prevConversationIdRef.current = conversation?.id;
    prevLastMessageIdRef.current = lastMessage?.id || null;
  }, [conversation?.id, messages, isOtherTyping]);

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
      className="relative flex h-full flex-col bg-slate-900/70"
    >
      {/* Drag-and-drop overlay */}
      {isDraggingOver && (
        <div className="pointer-events-none absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 border-2 border-dashed border-indigo-400 bg-slate-950/85 backdrop-blur-sm">
          <Upload className="h-10 w-10 text-indigo-400" aria-hidden="true" />
          <p className="text-sm font-semibold text-white">Drop image or file to attach</p>
          <p className="text-xs text-slate-400">Maximum size: 10 MB</p>
        </div>
      )}

      {/* Chat Header */}
      <header className="flex items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/90 px-4 py-3.5 sm:px-5">
        <div className="flex items-center gap-3 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 lg:hidden"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {isGroup ? (
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-indigo-600/25 text-indigo-300 ring-2 ring-indigo-500/35">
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

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-base font-semibold text-white">
                {isGroup
                  ? conversation?.name || 'Group Chat'
                  : otherUser?.display_name || 'Direct Chat'}
              </h2>
              {isGroup ? (
                <span className="inline-flex shrink-0 items-center rounded-full bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
                  {conversation?.member_count || (conversation?.members || []).length} members
                </span>
              ) : (
                <span
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${
                    otherUser?.is_online
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      otherUser?.is_online ? 'bg-emerald-400' : 'bg-slate-500'
                    }`}
                    aria-hidden="true"
                  />
                  {otherUser?.is_online ? 'Online' : 'Offline'}
                </span>
              )}
            </div>
            <p className="truncate text-xs text-slate-400">
              {isOtherTyping ? (
                <span className="font-medium text-indigo-400">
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
            className="inline-flex min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 transition-colors"
          >
            <Users className="h-4 w-4 text-indigo-400" aria-hidden="true" />
            <span className="hidden sm:inline">Members</span>
          </button>
        )}
      </header>

      {/* Message Feed */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-y-auto px-4 py-4 sm:px-5 space-y-3"
      >
        {hasMore && (
          <div className="flex justify-center pb-2">
            <button
              type="button"
              onClick={onLoadOlder}
              disabled={isLoadingOlder}
              className="inline-flex items-center gap-2 rounded-full border border-slate-700 bg-slate-800/80 px-3.5 py-1.5 text-xs font-medium text-slate-300 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60"
            >
              {isLoadingOlder && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              <span>{isLoadingOlder ? 'Loading…' : 'Load older messages'}</span>
            </button>
          </div>
        )}

        {isLoadingMessages ? (
          <div className="flex h-full items-center justify-center gap-2 py-12 text-sm text-slate-400">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-400" aria-hidden="true" />
            <span>Loading conversation…</span>
          </div>
        ) : messages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center py-12 text-center">
            {isGroup ? (
              <div className="flex h-16 w-16 items-center justify-center rounded-2xl bg-indigo-600/20 text-indigo-300 ring-2 ring-indigo-500/35">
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
            <p className="mt-3 text-sm font-medium text-slate-200">
              Start chatting {isGroup ? `in ${conversation?.name}` : `with ${otherUser?.display_name}`}
            </p>
            <p className="mt-1 max-w-xs text-xs text-slate-400">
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
                      <div className="h-px flex-1 bg-slate-800" />
                      <span className="rounded-full border border-slate-800 bg-slate-900 px-3 py-0.5 text-[11px] font-medium text-slate-400">
                        {dayLabel}
                      </span>
                      <div className="h-px flex-1 bg-slate-800" />
                    </div>
                  )}

                  {showUnreadDivider && (
                    <div className="my-3 flex items-center gap-3" role="separator">
                      <div className="h-px flex-1 bg-indigo-500/40" />
                      <span className="rounded-full bg-indigo-500/20 px-3 py-0.5 text-[11px] font-semibold text-indigo-300">
                        {initialUnreadCount === 1
                          ? '1 unread message'
                          : `${initialUnreadCount} unread messages`}
                      </span>
                      <div className="h-px flex-1 bg-indigo-500/40" />
                    </div>
                  )}

                  {isSystem ? (
                    <div className="my-2 flex justify-center">
                      <span className="rounded-full border border-slate-800 bg-slate-900/80 px-3.5 py-1 text-center text-xs text-slate-400">
                        {message.content}
                      </span>
                    </div>
                  ) : (
                    <div className={`flex flex-col ${isOwn ? 'items-end' : 'items-start'}`}>
                      {showGroupSender && (
                        <div className="mb-1 flex items-center gap-1.5 px-1">
                          <span className="text-xs font-medium text-indigo-300">
                            {message.sender_display_name || message.sender_username || 'Member'}
                          </span>
                        </div>
                      )}
                      <div
                      className={`max-w-[82%] sm:max-w-[72%] rounded-2xl px-3.5 py-2.5 shadow-sm ${
                        isOwn
                          ? message.failed
                            ? 'rounded-br-md border border-rose-500/60 bg-rose-950/70 text-rose-100'
                            : 'rounded-br-md bg-indigo-600 text-white'
                          : 'rounded-bl-md border border-slate-800 bg-slate-800/90 text-slate-100'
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
                            className="max-h-72 w-auto max-w-full rounded-xl object-contain bg-slate-950/40 transition-transform group-hover:scale-[1.01]"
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
                              : 'border-slate-700 bg-slate-900/80 hover:bg-slate-900'
                          }`}
                        >
                          <div
                            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg ${
                              isOwn ? 'bg-indigo-500/50' : 'bg-slate-800'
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
                                  isOwn ? 'text-indigo-200' : 'text-slate-400'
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
                          className={`whitespace-pre-wrap break-words text-sm leading-relaxed ${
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
                              ? 'text-rose-300'
                              : 'text-indigo-200'
                            : 'text-slate-400'
                        }`}
                      >
                        {message.failed ? (
                          <>
                            <span>{message.errorDetail || 'Not delivered'}</span>
                            {onRetryMessage && (
                              <button
                                type="button"
                                onClick={() => onRetryMessage(message)}
                                className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 font-semibold text-rose-200 hover:bg-rose-500/35 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-400"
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
                                    className="h-3.5 w-3.5 text-sky-300"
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

                    {isOwn && isLatestMessage && !message.failed && (
                      <span
                        className={`mt-1 px-1 text-[11px] font-medium ${
                          isSeen ? 'text-sky-400' : 'text-slate-400'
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
            <div className="inline-flex items-center gap-2 rounded-2xl rounded-bl-md border border-slate-800 bg-slate-800/85 px-4 py-3 text-xs text-slate-300 shadow-sm">
              <span className="flex items-center gap-1" aria-hidden="true">
                <span className="h-2 w-2 rounded-full bg-indigo-400 animate-bounce [animation-delay:-0.3s]" />
                <span className="h-2 w-2 rounded-full bg-indigo-400 animate-bounce [animation-delay:-0.15s]" />
                <span className="h-2 w-2 rounded-full bg-indigo-400 animate-bounce" />
              </span>
              <span className="visually-hidden">
                {typingText || `${otherUser?.display_name || 'User'} is typing`}
              </span>
              {isGroup && (
                <span className="text-[11px] text-slate-300" aria-hidden="true">
                  {typingText}
                </span>
              )}
            </div>
          </div>
        )}

        <div ref={bottomAnchorRef} />
      </div>

      {/* Composer & Attachment Preview */}
      <footer className="border-t border-slate-800 bg-slate-900/90 p-3 sm:p-4">
        {sendError && (
          <p
            role="alert"
            className="mb-2 flex items-center gap-1.5 text-xs text-rose-400"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>{sendError}</span>
          </p>
        )}

        {pendingAttachment && (
          <div className="mb-3 rounded-xl border border-slate-700 bg-slate-950/90 p-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                {pendingAttachment.isImage && pendingAttachment.previewUrl ? (
                  <img
                    src={pendingAttachment.previewUrl}
                    alt={pendingAttachment.file.name}
                    className="h-12 w-12 shrink-0 rounded-lg object-cover border border-slate-700"
                  />
                ) : (
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg bg-slate-800 text-indigo-300">
                    <FileText className="h-5 w-5" aria-hidden="true" />
                  </div>
                )}

                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-white">
                    {pendingAttachment.file.name}
                  </p>
                  <p className="text-xs text-slate-400">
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
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800 hover:text-slate-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {isUploading && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className="h-full bg-indigo-500 transition-all duration-150"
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
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-950/80 text-slate-300 hover:border-slate-600 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:opacity-50 transition-colors"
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
            className="block max-h-32 min-h-12 flex-1 resize-none rounded-xl border border-slate-700 bg-slate-950/90 px-3.5 py-3 text-base text-white placeholder:text-slate-500 hover:border-slate-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500"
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
        className="m-auto max-h-[90vh] max-w-[92vw] rounded-2xl border border-slate-700 bg-slate-950 p-3 text-slate-100 shadow-2xl"
      >
        {lightboxImage && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-4 px-1">
              <p className="truncate text-sm font-medium text-slate-200">{lightboxImage.name}</p>
              <div className="flex items-center gap-2">
                <a
                  href={lightboxImage.url}
                  download={lightboxImage.name}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                >
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxImage(null)}
                  autoFocus
                  aria-label="Close image preview"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <img
              src={lightboxImage.url}
              alt={lightboxImage.name}
              className="max-h-[76vh] w-auto max-w-full rounded-xl object-contain"
            />
          </div>
        )}
      </dialog>
    </div>
  );
}
