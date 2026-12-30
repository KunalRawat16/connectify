import { useEffect, useState } from 'react';
import { resolveAttachmentUrl } from '../api/client';

const SIZE_CLASSES = {
  sm: 'h-9 w-9 text-xs rounded-xl',
  md: 'h-12 w-12 text-sm rounded-xl',
  lg: 'h-16 w-16 text-xl rounded-2xl',
  xl: 'h-20 w-20 text-2xl rounded-2xl',
};

const DOT_CLASSES = {
  sm: 'h-2.5 w-2.5 -bottom-0.5 -right-0.5 ring-2',
  md: 'h-3 w-3 -bottom-0.5 -right-0.5 ring-2',
  lg: 'h-3.5 w-3.5 -bottom-1 -right-1 ring-2',
  xl: 'h-4 w-4 -bottom-1 -right-1 ring-2',
};

export function UserAvatar({
  displayName,
  username,
  avatarUrl,
  isOnline,
  size = 'md',
  showStatus = false,
}) {
  const [imageError, setImageError] = useState(false);

  const resolvedAvatarUrl = resolveAttachmentUrl(avatarUrl);

  useEffect(() => {
    setImageError(false);
  }, [resolvedAvatarUrl]);

  const label = displayName || username || 'User';
  const initials = label
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  const sizeClass = SIZE_CLASSES[size] || SIZE_CLASSES.md;
  const dotClass = DOT_CLASSES[size] || DOT_CLASSES.md;

  return (
    <div className="relative inline-flex shrink-0">
      {resolvedAvatarUrl && !imageError ? (
        <img
          src={resolvedAvatarUrl}
          alt={label}
          onError={() => setImageError(true)}
          referrerPolicy="no-referrer"
          className={`${sizeClass} object-cover ring-2 ring-indigo-500/35 bg-slate-200 dark:bg-slate-800`}
        />
      ) : (
        <div
          aria-label={label}
          className={`${sizeClass} flex items-center justify-center bg-indigo-100 font-bold text-indigo-700 ring-2 ring-indigo-500/30 dark:bg-indigo-600/20 dark:text-indigo-300 dark:ring-indigo-500/35`}
        >
          {initials || 'U'}
        </div>
      )}

      {showStatus && (
        <span
          title={isOnline ? 'Online' : 'Offline'}
          aria-label={isOnline ? 'Online' : 'Offline'}
          className={`absolute rounded-full ring-white dark:ring-slate-900 ${dotClass} ${
            isOnline ? 'bg-emerald-500 dark:bg-emerald-400' : 'bg-slate-400 dark:bg-slate-500'
          }`}
        />
      )}
    </div>
  );
}
