import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  LogOut,
  Search,
  Shield,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { conversationsApi, usersApi } from '../api/client';
import { UserAvatar } from './UserAvatar';

export function GroupInfoModal({
  isOpen,
  conversation,
  currentUser,
  onClose,
  onUpdated,
  onLeftGroup,
}) {
  const [groupName, setGroupName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [isLoadingCandidates, setIsLoadingCandidates] = useState(false);
  const [isSavingName, setIsSavingName] = useState(false);
  const [busyMemberId, setBusyMemberId] = useState(null);
  const [isLeaving, setIsLeaving] = useState(false);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);

  const members = useMemo(() => conversation?.members || [], [conversation?.members]);
  const myMember = members.find((m) => m.id === currentUser?.id);
  const isAdmin =
    myMember?.role === 'admin' || conversation?.created_by === currentUser?.id;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return undefined;

    if (isOpen) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }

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
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !conversation) return;
    setGroupName(conversation.name || '');
    setSearchQuery('');
    setError('');
  }, [isOpen, conversation]);

  useEffect(() => {
    if (!isOpen || !isAdmin) return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      setIsLoadingCandidates(true);
      try {
        const data = await usersApi.search({ query: searchQuery, limit: 15 });
        if (active) {
          const memberIdSet = new Set(members.map((m) => m.id));
          setCandidates((data.items || []).filter((u) => !memberIdSet.has(u.id)));
        }
      } catch {
        if (active) setCandidates([]);
      } finally {
        if (active) setIsLoadingCandidates(false);
      }
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, isAdmin, searchQuery, members]);

  async function handleRename(event) {
    event.preventDefault();
    const cleaned = groupName.trim();
    if (!cleaned || cleaned === conversation?.name) return;

    setError('');
    setIsSavingName(true);
    try {
      const updated = await conversationsApi.renameGroup(conversation.id, cleaned);
      onUpdated?.(updated);
    } catch (err) {
      setError(err.message || 'Could not rename group.');
    } finally {
      setIsSavingName(false);
    }
  }

  async function handleAddMember(userId) {
    setError('');
    setBusyMemberId(userId);
    try {
      const updated = await conversationsApi.addGroupMembers(conversation.id, [userId]);
      onUpdated?.(updated);
    } catch (err) {
      setError(err.message || 'Could not add member.');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleRemoveMember(userId) {
    setError('');
    setBusyMemberId(userId);
    try {
      const updated = await conversationsApi.removeGroupMember(conversation.id, userId);
      if (updated) onUpdated?.(updated);
    } catch (err) {
      setError(err.message || 'Could not remove member.');
    } finally {
      setBusyMemberId(null);
    }
  }

  async function handleLeaveGroup() {
    if (!currentUser?.id) return;
    setError('');
    setIsLeaving(true);
    try {
      await conversationsApi.removeGroupMember(conversation.id, currentUser.id);
      onLeftGroup?.(conversation.id);
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not leave group.');
    } finally {
      setIsLeaving(false);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      {...{ closedby: 'any' }}
      onClose={onClose}
      aria-labelledby="group-info-title"
      className="m-auto w-[calc(100%-1.5rem)] sm:w-full max-w-md max-h-[90dvh] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-600/20 dark:text-indigo-300">
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h1
              id="group-info-title"
              className="truncate text-base font-semibold text-slate-900 dark:text-white"
            >
              {conversation?.name || 'Group Info'}
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {conversation?.member_count || members.length} members
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          autoFocus
          aria-label="Close group info"
          className="inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="max-h-[calc(90dvh-4.5rem)] overflow-y-auto overscroll-y-contain p-4 sm:p-5 space-y-5">
        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3 py-2.5 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/50 dark:text-rose-200"
          >
            <AlertCircle
              className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
            <span>{error}</span>
          </div>
        )}

        {isAdmin && (
          <form onSubmit={handleRename} className="space-y-1.5">
            <label
              htmlFor="edit-group-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Group name
            </label>
            <div className="flex gap-2">
              <input
                id="edit-group-name"
                type="text"
                maxLength={100}
                value={groupName}
                onChange={(e) => setGroupName(e.target.value)}
                className="block min-h-11 sm:min-h-10 min-w-0 flex-1 rounded-xl border border-slate-400/80 bg-white px-3 py-1.5 text-base text-slate-900 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:hover:border-slate-600"
              />
              <button
                type="submit"
                disabled={isSavingName || !groupName.trim() || groupName.trim() === conversation?.name}
                className="inline-flex min-h-11 sm:min-h-10 shrink-0 items-center justify-center rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {isSavingName ? 'Saving…' : 'Rename'}
              </button>
            </div>
          </form>
        )}

        <div className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            Members ({members.length})
          </h2>
          <ul className="divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 dark:divide-slate-800/70 dark:border-slate-800 dark:bg-slate-950/50">
            {members.map((member) => {
              const isMe = member.id === currentUser?.id;
              return (
                <li
                  key={member.id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <UserAvatar
                      displayName={member.display_name}
                      username={member.username}
                      avatarUrl={member.avatar_url}
                      isOnline={member.is_online}
                      size="sm"
                      showStatus
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {member.display_name}
                          {isMe ? ' (You)' : ''}
                        </p>
                        {member.role === 'admin' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-100 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300">
                            <Shield className="h-2.5 w-2.5" aria-hidden="true" />
                            Admin
                          </span>
                        )}
                      </div>
                      <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                        @{member.username}
                      </p>
                    </div>
                  </div>

                  {isAdmin && !isMe && (
                    <button
                      type="button"
                      onClick={() => handleRemoveMember(member.id)}
                      disabled={busyMemberId === member.id}
                      aria-label={`Remove ${member.display_name}`}
                      className="inline-flex h-11 w-11 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-rose-100 hover:text-rose-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-rose-500/15 dark:hover:text-rose-300"
                    >
                      {busyMemberId === member.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <UserMinus className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {isAdmin && (
          <div className="space-y-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Add members
            </h2>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                spellCheck={false}
                autoCapitalize="none"
                autoCorrect="off"
                placeholder="Search users to add…"
                className="block w-full min-h-10 rounded-xl border border-slate-400/80 bg-white pl-9 pr-3 py-1.5 text-base text-slate-900 placeholder:text-slate-400 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 dark:hover:border-slate-600"
              />
            </div>

            <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 rounded-xl border border-slate-200 bg-slate-50 dark:divide-slate-800/70 dark:border-slate-800 dark:bg-slate-950/50">
              {isLoadingCandidates ? (
                <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-600 dark:text-slate-400">
                  <Loader2
                    className="h-3.5 w-3.5 animate-spin text-indigo-600 dark:text-indigo-400"
                    aria-hidden="true"
                  />
                  <span>Searching…</span>
                </div>
              ) : candidates.length === 0 ? (
                <p className="py-4 text-center text-xs text-slate-600 dark:text-slate-400">
                  No additional users to add.
                </p>
              ) : (
                candidates.map((person) => (
                  <div
                    key={person.id}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <UserAvatar
                        displayName={person.display_name}
                        username={person.username}
                        avatarUrl={person.avatar_url}
                        isOnline={person.is_online}
                        size="sm"
                        showStatus
                      />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-900 dark:text-white">
                          {person.display_name}
                        </p>
                        <p className="truncate text-xs text-slate-600 dark:text-slate-400">
                          @{person.username}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleAddMember(person.id)}
                      disabled={busyMemberId === person.id}
                      className="inline-flex min-h-10 sm:min-h-8 shrink-0 items-center gap-1 rounded-lg bg-indigo-100 px-3 sm:px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-200 disabled:opacity-50 dark:bg-indigo-600/20 dark:text-indigo-300 dark:hover:bg-indigo-600/35"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Add</span>
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <div className="border-t border-slate-200 pt-4 dark:border-slate-800">
          <button
            type="button"
            onClick={handleLeaveGroup}
            disabled={isLeaving}
            className="flex w-full min-h-11 items-center justify-center gap-2 rounded-xl border border-rose-300 bg-rose-50 px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-rose-500 disabled:opacity-50 dark:border-rose-500/40 dark:bg-rose-950/40 dark:text-rose-300 dark:hover:bg-rose-950/70"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>{isLeaving ? 'Leaving group…' : 'Leave group'}</span>
          </button>
        </div>
      </div>
    </dialog>
  );
}
