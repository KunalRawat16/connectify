import { useEffect, useMemo, useRef, useState } from 'react';
import { Clock, Loader2, MessageCircle, Search, UserCheck, X } from 'lucide-react';
import { usersApi } from '../api/client';
import { useWebSocket } from '../context/WebSocketContext';
import { useMinuteTick } from '../hooks/useMinuteTick';
import { formatExactDateTime, formatLastSeen } from '../utils/date';
import { UserAvatar } from './UserAvatar';

const PAGE_SIZE = 12;

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightMatch({ text, query }) {
  const cleaned = query.trim().replace(/^@+/, '');
  if (!cleaned || !text) return text;

  const regex = new RegExp(`(${escapeRegExp(cleaned)})`, 'ig');
  const parts = String(text).split(regex);

  return parts.map((part, index) =>
    part.toLowerCase() === cleaned.toLowerCase() ? (
      <mark
        key={index}
        className="rounded bg-indigo-100 px-0.5 text-indigo-800 font-semibold dark:bg-indigo-500/30 dark:text-indigo-200"
      >
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

export function UserDirectory({ onStartChat, startingUserId = null }) {
  const { status: wsStatus, onlineUserIds, subscribe } = useWebSocket();
  const [searchQuery, setSearchQuery] = useState('');
  const [onlineOnly, setOnlineOnly] = useState(false);
  const [people, setPeople] = useState([]);
  const [total, setTotal] = useState(0);
  const [selectedPersonId, setSelectedPersonId] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [refreshCounter, setRefreshCounter] = useState(0);
  const prevWsStatusRef = useRef(wsStatus);
  const onlineUserIdsRef = useRef(onlineUserIds);
  onlineUserIdsRef.current = onlineUserIds;

  useMinuteTick(true);

  useEffect(() => {
    const prev = prevWsStatusRef.current;
    prevWsStatusRef.current = wsStatus;
    if (wsStatus === 'connected' && prev === 'reconnecting') {
      setRefreshCounter((c) => c + 1);
    }
  }, [wsStatus]);

  useEffect(() => {
    const unsubscribe = subscribe((event) => {
      if (event?.type === 'presence_snapshot' && Array.isArray(event.online_user_ids)) {
        const onlineSet = new Set(event.online_user_ids);
        setPeople((prev) => {
          const updated = prev.map((person) => ({
            ...person,
            is_online: onlineSet.has(person.id),
          }));
          return onlineOnly ? updated.filter((person) => person.is_online) : updated;
        });
        return;
      }

      if (event?.type !== 'user_presence' || !event.user_id) return;

      setPeople((prev) => {
        const nextOnline = Boolean(event.is_online);
        const updated = prev.map((person) =>
          person.id === event.user_id
            ? {
                ...person,
                is_online: nextOnline,
                last_seen: event.last_seen || person.last_seen,
              }
            : person,
        );
        return onlineOnly ? updated.filter((person) => person.is_online) : updated;
      });
    });

    return unsubscribe;
  }, [subscribe, onlineOnly]);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setError('');
      try {
        const data = await usersApi.search({
          query: searchQuery,
          onlineOnly,
          limit: PAGE_SIZE,
          offset: 0,
        });
        if (active) {
          const snapshotSet = onlineUserIdsRef.current;
          const merged = (data.items || []).map((person) =>
            snapshotSet.has(person.id) ? { ...person, is_online: true } : person,
          );
          setPeople(merged);
          setTotal(data.total ?? 0);
        }
      } catch (err) {
        if (active) {
          setError(err.message || 'Unable to search registered users.');
        }
      } finally {
        if (active) {
          setIsLoading(false);
        }
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [searchQuery, onlineOnly, refreshCounter]);

  async function handleLoadMore() {
    if (isLoadingMore || people.length >= total) return;
    setIsLoadingMore(true);
    setError('');
    try {
      const data = await usersApi.search({
        query: searchQuery,
        onlineOnly,
        limit: PAGE_SIZE,
        offset: people.length,
      });
      setPeople((prev) => [...prev, ...(data.items || [])]);
      setTotal(data.total ?? 0);
    } catch (err) {
      setError(err.message || 'Unable to load more users.');
    } finally {
      setIsLoadingMore(false);
    }
  }

  const hasMore = people.length < total;

  const summaryLabel = useMemo(() => {
    if (isLoading) return 'Searching registered users…';
    if (total === 0) return 'No matching users found';
    if (total === 1) return '1 registered user';
    return `${people.length} of ${total} registered users`;
  }, [isLoading, people.length, total]);

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-3 border-b border-slate-200 p-4 dark:border-slate-800">
        <div className="inline-flex w-full rounded-xl border border-slate-200 bg-slate-100 p-1 dark:border-slate-800 dark:bg-slate-950/70">
          <button
            type="button"
            onClick={() => setOnlineOnly(false)}
            aria-pressed={!onlineOnly}
            className={`flex-1 min-h-10 sm:min-h-8 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
              !onlineOnly
                ? 'bg-indigo-600 text-white shadow'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            All users
          </button>
          <button
            type="button"
            onClick={() => setOnlineOnly(true)}
            aria-pressed={onlineOnly}
            className={`flex-1 min-h-10 sm:min-h-8 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
              onlineOnly
                ? 'bg-emerald-600 text-white shadow dark:bg-emerald-600/80'
                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-200 dark:bg-emerald-300" aria-hidden="true" />
            Online now
          </button>
        </div>

        <search className="block">
          <form onSubmit={(e) => e.preventDefault()} className="relative">
            <label htmlFor="people-search" className="visually-hidden">
              Search registered users by display name or username
            </label>
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="people-search"
              name="search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && searchQuery) {
                  setSearchQuery('');
                }
              }}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              enterKeyHint="search"
              placeholder="Search name or @username…"
              className="block w-full min-h-11 rounded-xl border border-slate-400/80 bg-white pl-10 pr-10 py-2 text-base text-slate-900 placeholder:text-slate-400 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 dark:hover:border-slate-600 transition-colors"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear search query"
                className="touch-hit-area absolute right-1.5 top-1/2 flex h-9 w-9 sm:h-8 sm:w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </form>
        </search>

        <p role="status" aria-live="polite" className="text-xs text-slate-600 dark:text-slate-400">
          {summaryLabel}
        </p>

        {error && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
      </div>

      <div className="flex-1 overflow-y-auto overscroll-y-contain p-2.5 sm:p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] lg:pb-3 space-y-2">
        {isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-600 dark:text-slate-400">
            <Loader2
              className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400"
              aria-hidden="true"
            />
            <span>Searching…</span>
          </div>
        ) : people.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center text-xs text-slate-600 dark:border-slate-800 dark:bg-slate-950/40 dark:text-slate-400">
            {searchQuery.trim()
              ? `No users matched "${searchQuery.trim()}".`
              : onlineOnly
                ? 'No other users are currently online.'
                : 'No other registered users yet.'}
          </div>
        ) : (
          <>
            <ul className="space-y-1.5">
              {people.map((person) => {
                const isSelected = selectedPersonId === person.id;
                const isStarting = startingUserId === person.id;

                return (
                  <li
                    key={person.id}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden dark:border-slate-800/80 dark:bg-slate-950/50"
                  >
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setSelectedPersonId(isSelected ? null : person.id)}
                        aria-expanded={isSelected}
                        className="flex min-w-0 flex-1 items-center gap-3 text-left rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500"
                      >
                        <UserAvatar
                          displayName={person.display_name}
                          username={person.username}
                          avatarUrl={person.avatar_url}
                          isOnline={person.is_online}
                          size="sm"
                          showStatus
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <p className="truncate text-sm font-semibold text-slate-900 dark:text-white">
                              <HighlightMatch text={person.display_name} query={searchQuery} />
                            </p>
                            <span
                              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                person.is_online
                                  ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400'
                              }`}
                            >
                              <span
                                className={`h-1.5 w-1.5 rounded-full ${
                                  person.is_online
                                    ? 'bg-emerald-600 dark:bg-emerald-400'
                                    : 'bg-slate-500'
                                }`}
                                aria-hidden="true"
                              />
                              {person.is_online ? 'Online' : 'Offline'}
                            </span>
                          </div>
                          <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                            @<HighlightMatch text={person.username} query={searchQuery} />
                            {!person.is_online && person.last_seen && (
                              <span title={formatExactDateTime(person.last_seen)}>
                                {' '}
                                · {formatLastSeen(person.last_seen)}
                              </span>
                            )}
                          </p>
                        </div>
                      </button>

                      {onStartChat && (
                        <button
                          type="button"
                          onClick={() => onStartChat(person)}
                          disabled={isStarting}
                          aria-label={`Message ${person.display_name}`}
                          className="inline-flex min-h-11 sm:min-h-9 shrink-0 items-center gap-1.5 rounded-lg bg-indigo-100 px-3 sm:px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-50 dark:bg-indigo-600/20 dark:text-indigo-300 dark:hover:bg-indigo-600/35 transition-colors"
                        >
                          {isStarting ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                          ) : (
                            <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          <span>Message</span>
                        </button>
                      )}
                    </div>

                    {isSelected && (
                      <div className="border-t border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-700 space-y-1.5 dark:border-slate-800/70 dark:bg-slate-900/70 dark:text-slate-300">
                        <p className="whitespace-pre-line">
                          {person.bio || 'No bio provided.'}
                        </p>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
                          <span className="inline-flex items-center gap-1">
                            <UserCheck
                              className="h-3 w-3 text-indigo-600 dark:text-indigo-400"
                              aria-hidden="true"
                            />
                            <span>{person.is_online ? 'Online now' : 'Offline'}</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3 w-3 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                            <span title={formatExactDateTime(person.last_seen)}>
                              {person.is_online
                                ? 'Online now'
                                : formatLastSeen(person.last_seen)}
                            </span>
                          </span>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>

            {hasMore && (
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={isLoadingMore}
                className="flex w-full min-h-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/70 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                {isLoadingMore && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                <span>
                  {isLoadingMore ? 'Loading…' : `Load more (${total - people.length} left)`}
                </span>
              </button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
