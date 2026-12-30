import { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, Search, Users, X } from 'lucide-react';
import { conversationsApi, usersApi } from '../api/client';
import { UserAvatar } from './UserAvatar';

export function CreateGroupModal({ isOpen, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [candidates, setCandidates] = useState([]);
  const [selectedUsers, setSelectedUsers] = useState([]);
  const [isLoadingUsers, setIsLoadingUsers] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const dialogRef = useRef(null);
  const nameInputRef = useRef(null);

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
    if (!isOpen) return;
    setName('');
    setSearchQuery('');
    setSelectedUsers([]);
    setError('');
    setIsSubmitting(false);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    let active = true;
    const timer = setTimeout(async () => {
      setIsLoadingUsers(true);
      try {
        const data = await usersApi.search({ query: searchQuery, limit: 20 });
        if (active) setCandidates(data.items || []);
      } catch {
        if (active) setCandidates([]);
      } finally {
        if (active) setIsLoadingUsers(false);
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isOpen, searchQuery]);

  function toggleUser(person) {
    setSelectedUsers((prev) => {
      const exists = prev.some((u) => u.id === person.id);
      return exists ? prev.filter((u) => u.id !== person.id) : [...prev, person];
    });
    if (error) setError('');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    const cleanedName = name.trim();
    if (!cleanedName) {
      setError('Enter a group name.');
      nameInputRef.current?.focus();
      return;
    }
    if (selectedUsers.length === 0) {
      setError('Select at least one person to add to the group.');
      return;
    }

    setError('');
    setIsSubmitting(true);
    try {
      const created = await conversationsApi.createGroup({
        name: cleanedName,
        memberIds: selectedUsers.map((u) => u.id),
      });
      onCreated?.(created);
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not create group conversation.');
    } finally {
      setIsSubmitting(false);
    }
  }

  const selectedIdSet = new Set(selectedUsers.map((u) => u.id));

  return (
    <dialog
      ref={dialogRef}
      {...{ closedby: 'any' }}
      onClose={onClose}
      aria-labelledby="create-group-title"
      className="m-auto w-[calc(100%-1.5rem)] sm:w-full max-w-md max-h-[90dvh] overflow-hidden rounded-2xl border border-slate-200 bg-white p-0 text-slate-900 shadow-2xl dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4 dark:border-slate-800">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 dark:bg-indigo-600/20 dark:text-indigo-300">
            <Users className="h-4 w-4" aria-hidden="true" />
          </div>
          <h1
            id="create-group-title"
            className="truncate text-base sm:text-lg font-semibold text-slate-900 dark:text-white"
          >
            New group chat
          </h1>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close modal"
          className="inline-flex h-11 w-11 sm:h-9 sm:w-9 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="max-h-[calc(90dvh-4.5rem)] overflow-y-auto overscroll-y-contain p-4 sm:p-5 space-y-4"
      >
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

        <div className="space-y-1.5">
          <label
            htmlFor="group-name-input"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Group name
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={nameInputRef}
            id="group-name-input"
            name="group_name"
            type="text"
            autoFocus
            required
            maxLength={100}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (error) setError('');
            }}
            placeholder="e.g. Product Launch Team"
            className="block w-full min-h-11 rounded-xl border border-slate-400/80 bg-white px-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 dark:hover:border-slate-600"
          />
        </div>

        {selectedUsers.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {selectedUsers.map((person) => (
              <button
                key={person.id}
                type="button"
                onClick={() => toggleUser(person)}
                className="inline-flex items-center gap-1.5 rounded-full bg-indigo-100 px-2.5 py-1 text-xs font-medium text-indigo-800 hover:bg-indigo-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:bg-indigo-600/25 dark:text-indigo-200 dark:hover:bg-indigo-600/40"
              >
                <span>{person.display_name}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label
              htmlFor="group-member-search"
              className="block text-sm font-medium text-slate-700 dark:text-slate-200"
            >
              Add members
            </label>
            <span className="text-xs text-slate-600 dark:text-slate-400">
              {selectedUsers.length} selected
            </span>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="group-member-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              placeholder="Search registered users…"
              className="block w-full min-h-11 rounded-xl border border-slate-400/80 bg-white pl-9 pr-3.5 py-2 text-base text-slate-900 placeholder:text-slate-400 hover:border-slate-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 dark:hover:border-slate-600"
            />
          </div>

          <div className="max-h-56 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 divide-y divide-slate-200 dark:border-slate-800 dark:bg-slate-950/60 dark:divide-slate-800/70">
            {isLoadingUsers ? (
              <div className="flex items-center justify-center gap-2 py-6 text-xs text-slate-600 dark:text-slate-400">
                <Loader2
                  className="h-4 w-4 animate-spin text-indigo-600 dark:text-indigo-400"
                  aria-hidden="true"
                />
                <span>Loading users…</span>
              </div>
            ) : candidates.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-600 dark:text-slate-400">
                No matching users found.
              </p>
            ) : (
              candidates.map((person) => {
                const isSelected = selectedIdSet.has(person.id);
                return (
                  <button
                    key={person.id}
                    type="button"
                    onClick={() => toggleUser(person)}
                    aria-pressed={isSelected}
                    className={`flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:hover:bg-slate-800/50 ${
                      isSelected ? 'bg-indigo-50 dark:bg-indigo-600/15' : ''
                    }`}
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

                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                        isSelected
                          ? 'border-indigo-600 bg-indigo-600 text-white dark:border-indigo-500'
                          : 'border-slate-400 bg-white dark:border-slate-600 dark:bg-slate-900'
                      }`}
                    >
                      {isSelected && <Check className="h-3.5 w-3.5" aria-hidden="true" />}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="inline-flex min-h-11 items-center justify-center rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-400 disabled:opacity-60"
          >
            {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            <span>{isSubmitting ? 'Creating…' : 'Create group'}</span>
          </button>
        </div>
      </form>
    </dialog>
  );
}
