import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  Loader2,
  Mail,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { uploadsApi } from '../api/client';
import { ThemeSelector, ThemeToggle } from '../components/ThemeToggle';
import { UserAvatar } from '../components/UserAvatar';
import { useAuth } from '../context/AuthContext';
import { formatExactDateTime, formatLastSeen } from '../utils/date';

const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,30}$/;
const HTTPS_URL_REGEX = /^https:\/\/[^\s/$.?#].[^\s]*$/i;
const LOCAL_HTTP_URL_REGEX = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/[^\s]*$/i;
const UPLOAD_PATH_REGEX = /^\/api\/uploads\/[a-f0-9]{32}(?:\.[a-z0-9]{1,10})?$/;
const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

function validateDisplayName(value) {
  const cleaned = value.trim();
  if (!cleaned) return 'Display name cannot be empty.';
  if (cleaned.length > 100) return 'Display name must be 100 characters or fewer.';
  return '';
}

function validateUsername(value) {
  const cleaned = value.trim();
  if (!cleaned) return 'Username is required.';
  if (!USERNAME_REGEX.test(cleaned)) {
    return "Use 3-30 letters, numbers, '.', '_', or '-'.";
  }
  return '';
}

function validateBio(value) {
  if (value.trim().length > 300) return 'Bio must be 300 characters or fewer.';
  return '';
}

function validateAvatarUrl(value) {
  const cleaned = value.trim();
  if (!cleaned) return '';
  if (cleaned.length > 500) return 'Avatar URL must be 500 characters or fewer.';
  if (
    !HTTPS_URL_REGEX.test(cleaned) &&
    !UPLOAD_PATH_REGEX.test(cleaned) &&
    !LOCAL_HTTP_URL_REGEX.test(cleaned)
  ) {
    return 'Enter an https:// image URL or upload a photo.';
  }
  return '';
}

function formatDate(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function ProfilePage() {
  const { user, updateProfile } = useAuth();

  const [form, setForm] = useState({
    display_name: user?.display_name || '',
    username: user?.username || '',
    bio: user?.bio || '',
    avatar_url: user?.avatar_url || '',
    is_online: Boolean(user?.is_online),
  });

  const [touched, setTouched] = useState({
    display_name: false,
    username: false,
    bio: false,
    avatar_url: false,
  });
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false);
  const [serverError, setServerError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const displayNameRef = useRef(null);
  const usernameRef = useRef(null);
  const bioRef = useRef(null);
  const avatarUrlRef = useRef(null);
  const avatarFileRef = useRef(null);

  useEffect(() => {
    if (user) {
      setForm({
        display_name: user.display_name || '',
        username: user.username || '',
        bio: user.bio || '',
        avatar_url: user.avatar_url || '',
        is_online: Boolean(user.is_online),
      });
    }
  }, [user]);

  const errors = {
    display_name: validateDisplayName(form.display_name),
    username: validateUsername(form.username),
    bio: validateBio(form.bio),
    avatar_url: validateAvatarUrl(form.avatar_url),
  };

  const showError = {
    display_name: (touched.display_name || submitAttempted) && Boolean(errors.display_name),
    username: (touched.username || submitAttempted) && Boolean(errors.username),
    bio: (touched.bio || submitAttempted) && Boolean(errors.bio),
    avatar_url: (touched.avatar_url || submitAttempted) && Boolean(errors.avatar_url),
  };

  const isDirty =
    form.display_name.trim() !== (user?.display_name || '') ||
    form.username.trim().toLowerCase() !== (user?.username || '') ||
    form.bio.trim() !== (user?.bio || '') ||
    form.avatar_url.trim() !== (user?.avatar_url || '') ||
    form.is_online !== Boolean(user?.is_online);

  function updateField(field) {
    return (event) => {
      const value = event.target.type === 'checkbox' ? event.target.checked : event.target.value;
      setForm((prev) => ({ ...prev, [field]: value }));
      if (serverError) setServerError('');
      if (successMessage) setSuccessMessage('');
    };
  }

  function markTouched(field) {
    return () => setTouched((prev) => ({ ...prev, [field]: true }));
  }

  function handleReset() {
    if (!user) return;
    setForm({
      display_name: user.display_name || '',
      username: user.username || '',
      bio: user.bio || '',
      avatar_url: user.avatar_url || '',
      is_online: Boolean(user.is_online),
    });
    setTouched({
      display_name: false,
      username: false,
      bio: false,
      avatar_url: false,
    });
    setSubmitAttempted(false);
    setServerError('');
    setSuccessMessage('');
  }

  async function handleAvatarUpload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setServerError('');
    setSuccessMessage('');

    if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') {
      setServerError('Please select a JPG, PNG, WebP, or GIF image.');
      return;
    }
    if (file.size === 0) {
      setServerError('Selected image file is empty.');
      return;
    }
    if (file.size > MAX_AVATAR_BYTES) {
      setServerError('Avatar image exceeds the 10 MB maximum upload size.');
      return;
    }

    setIsUploadingAvatar(true);
    try {
      const uploaded = await uploadsApi.uploadFile(file);
      setForm((prev) => ({ ...prev, avatar_url: uploaded.attachment_url }));
      setTouched((prev) => ({ ...prev, avatar_url: true }));
    } catch (err) {
      setServerError(err.message || 'Could not upload avatar image.');
    } finally {
      setIsUploadingAvatar(false);
    }
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitAttempted(true);
    setServerError('');
    setSuccessMessage('');

    if (errors.display_name) {
      displayNameRef.current?.focus();
      return;
    }
    if (errors.username) {
      usernameRef.current?.focus();
      return;
    }
    if (errors.bio) {
      bioRef.current?.focus();
      return;
    }
    if (errors.avatar_url) {
      avatarUrlRef.current?.focus();
      return;
    }

    setIsSaving(true);
    try {
      await updateProfile({
        display_name: form.display_name.trim(),
        username: form.username.trim().toLowerCase(),
        bio: form.bio.trim() || null,
        avatar_url: form.avatar_url.trim() || null,
        is_online: form.is_online,
      });
      setSuccessMessage('Your profile has been updated.');
      setSubmitAttempted(false);
    } catch (err) {
      setServerError(err.message || 'Could not save your profile changes.');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <div className="min-h-dvh-safe bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 safe-top-bar pb-3 sm:px-6 sm:py-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              to="/"
              className="inline-flex min-h-11 sm:min-h-10 shrink-0 items-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>Back</span>
            </Link>
            <div className="flex items-center gap-2 min-w-0">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600">
                <MessageSquare className="h-4 w-4 text-white" aria-hidden="true" />
              </div>
              <span className="truncate text-base font-bold tracking-tight text-slate-900 dark:text-white">
                Connectify
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span className="hidden sm:inline text-sm font-medium text-slate-600 dark:text-slate-400">
              Account Profile
            </span>
            <ThemeToggle showLabel />
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-5xl gap-5 px-3 pt-5 pb-[max(2rem,env(safe-area-inset-bottom))] sm:gap-6 sm:px-6 sm:py-8 lg:grid-cols-12">
        {/* Live Profile Card */}
        <aside className="lg:col-span-5 space-y-5 sm:space-y-6">
          <section className="rounded-2xl border border-slate-200 bg-white/95 p-5 sm:p-6 shadow-xl shadow-slate-200/70 dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-black/40">
            <div className="flex flex-col items-center text-center">
              <UserAvatar
                displayName={form.display_name || user?.display_name}
                username={form.username || user?.username}
                avatarUrl={errors.avatar_url ? '' : form.avatar_url.trim()}
                isOnline={form.is_online}
                size="xl"
                showStatus
              />

              <h1 className="mt-4 text-xl font-semibold text-slate-900 dark:text-white">
                {form.display_name.trim() || user?.display_name}
              </h1>
              <p className="text-sm text-indigo-600 dark:text-indigo-400">
                @{form.username.trim().toLowerCase() || user?.username}
              </p>

              <span
                className={`mt-2.5 inline-flex items-center gap-1.5 rounded-full px-3 py-0.5 text-xs font-medium ${
                  form.is_online
                    ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300'
                    : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-400'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    form.is_online ? 'bg-emerald-600 dark:bg-emerald-400' : 'bg-slate-500'
                  }`}
                  aria-hidden="true"
                />
                {form.is_online ? 'Online' : 'Appear offline'}
              </span>

              <p className="mt-4 text-sm text-slate-700 dark:text-slate-300 whitespace-pre-line">
                {form.bio.trim() || 'No bio added yet. Tell people a bit about yourself.'}
              </p>
            </div>

            <dl className="mt-6 space-y-3 border-t border-slate-200 pt-5 text-sm dark:border-slate-800">
              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Email</span>
                </dt>
                <dd className="truncate font-medium text-slate-900 dark:text-slate-200">
                  {user?.email}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Auth method</span>
                </dt>
                <dd className="font-medium text-slate-900 dark:text-slate-200 capitalize">
                  {user?.auth_provider === 'both' ? 'Email & Google' : user?.auth_provider}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <Calendar className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Member since</span>
                </dt>
                <dd className="font-medium text-slate-900 dark:text-slate-200">
                  {formatDate(user?.created_at)}
                </dd>
              </div>

              <div className="flex items-center justify-between gap-3">
                <dt className="flex items-center gap-2 text-slate-600 dark:text-slate-400">
                  <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Last seen</span>
                </dt>
                <dd
                  title={formatExactDateTime(user?.last_seen)}
                  className="font-medium text-slate-900 dark:text-slate-200"
                >
                  {user?.is_online ? 'Active now' : formatLastSeen(user?.last_seen, '')}
                </dd>
              </div>
            </dl>
          </section>
        </aside>

        {/* Edit Profile Form & Appearance Settings */}
        <section className="lg:col-span-7 space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white/95 p-6 shadow-xl shadow-slate-200/70 dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-black/40">
            <header className="mb-4">
              <h2 className="text-base sm:text-lg font-semibold text-slate-900 dark:text-white">
                Appearance
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Choose Light or Dark theme, or follow your device&apos;s system preference.
              </p>
            </header>
            <ThemeSelector />
          </div>

          <div className="rounded-2xl border border-slate-200 bg-white/95 p-6 sm:p-8 shadow-xl shadow-slate-200/70 dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-black/40">
            <header className="mb-6">
              <h2 className="text-lg sm:text-xl font-semibold text-slate-900 dark:text-white">
                Edit profile
              </h2>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                Update how your name, handle, avatar, and status appear to other Connectify users.
              </p>
            </header>

            <form onSubmit={handleSubmit} noValidate className="space-y-5">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-display-name"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Display name
                  <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
                    *
                  </span>
                </label>
                <input
                  ref={displayNameRef}
                  id="profile-display-name"
                  name="display_name"
                  type="text"
                  value={form.display_name}
                  onChange={updateField('display_name')}
                  onBlur={markTouched('display_name')}
                  autoComplete="name"
                  enterKeyHint="next"
                  required
                  maxLength={100}
                  aria-invalid={showError.display_name ? 'true' : 'false'}
                  aria-describedby={
                    showError.display_name ? 'profile-display-name-error' : undefined
                  }
                  className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
                    showError.display_name
                      ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                      : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
                  }`}
                />
                {showError.display_name && (
                  <p
                    id="profile-display-name-error"
                    className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{errors.display_name}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-username"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Username
                  <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
                    *
                  </span>
                </label>
                <span
                  id="profile-username-hint"
                  className="block text-xs text-slate-600 dark:text-slate-400"
                >
                  3–30 characters (letters, numbers, ., _, -)
                </span>
                <input
                  ref={usernameRef}
                  id="profile-username"
                  name="username"
                  type="text"
                  value={form.username}
                  onChange={updateField('username')}
                  onBlur={markTouched('username')}
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  autoCorrect="off"
                  enterKeyHint="next"
                  required
                  minLength={3}
                  maxLength={30}
                  pattern="[a-zA-Z0-9._\-]{3,30}"
                  aria-invalid={showError.username ? 'true' : 'false'}
                  aria-describedby={
                    showError.username
                      ? 'profile-username-hint profile-username-error'
                      : 'profile-username-hint'
                  }
                  className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
                    showError.username
                      ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                      : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
                  }`}
                />
                {showError.username && (
                  <p
                    id="profile-username-error"
                    className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{errors.username}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="profile-bio"
                    className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                  >
                    Bio
                  </label>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    {form.bio.trim().length} / 300
                  </span>
                </div>
                <textarea
                  ref={bioRef}
                  id="profile-bio"
                  name="bio"
                  rows={3}
                  maxLength={300}
                  value={form.bio}
                  onChange={updateField('bio')}
                  onBlur={markTouched('bio')}
                  placeholder="Share what you're working on or your availability…"
                  aria-invalid={showError.bio ? 'true' : 'false'}
                  aria-describedby={showError.bio ? 'profile-bio-error' : undefined}
                  className={`auth-input block w-full min-h-24 resize-y rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
                    showError.bio
                      ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                      : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
                  }`}
                />
                {showError.bio && (
                  <p
                    id="profile-bio-error"
                    className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{errors.bio}</span>
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-avatar-url"
                  className="block text-sm font-medium text-slate-700 dark:text-slate-200"
                >
                  Avatar photo
                </label>
                <span
                  id="profile-avatar-hint"
                  className="block text-xs text-slate-600 dark:text-slate-400"
                >
                  Upload an image or paste an https:// link. Leave blank to display your initials.
                </span>
                <input
                  ref={avatarFileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={handleAvatarUpload}
                  className="visually-hidden"
                  tabIndex={-1}
                />
                <div className="flex flex-wrap sm:flex-nowrap gap-2">
                  <input
                    ref={avatarUrlRef}
                    id="profile-avatar-url"
                    name="avatar_url"
                    type="text"
                    inputMode="url"
                    value={form.avatar_url}
                    onChange={updateField('avatar_url')}
                    onBlur={markTouched('avatar_url')}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                    enterKeyHint="done"
                    maxLength={500}
                    placeholder="https://example.com/avatar.png"
                    aria-invalid={showError.avatar_url ? 'true' : 'false'}
                    aria-describedby={
                      showError.avatar_url
                        ? 'profile-avatar-hint profile-avatar-error'
                        : 'profile-avatar-hint'
                    }
                    className={`auth-input block min-w-0 flex-1 min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
                      showError.avatar_url
                        ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                        : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => avatarFileRef.current?.click()}
                    disabled={isUploadingAvatar || isSaving}
                    className="inline-flex min-h-12 shrink-0 items-center justify-center gap-2 rounded-xl border border-slate-400/80 bg-white px-3.5 text-sm font-medium text-slate-700 hover:border-slate-500 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:border-slate-600 dark:hover:bg-slate-800 transition-colors"
                  >
                    {isUploadingAvatar ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : (
                      <Upload className="h-4 w-4" aria-hidden="true" />
                    )}
                    <span>{isUploadingAvatar ? 'Uploading…' : 'Upload'}</span>
                  </button>
                  {form.avatar_url && (
                    <button
                      type="button"
                      onClick={() => {
                        setForm((prev) => ({ ...prev, avatar_url: '' }));
                        setSuccessMessage('');
                      }}
                      aria-label="Clear avatar URL"
                      className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl border border-slate-400/80 bg-white px-3 text-slate-500 hover:border-slate-500 hover:text-rose-600 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-950/80 dark:text-slate-400 dark:hover:border-slate-600 dark:hover:text-rose-300 transition-colors"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {showError.avatar_url && (
                  <p
                    id="profile-avatar-error"
                    className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{errors.avatar_url}</span>
                  </p>
                )}
              </div>

              <label
                htmlFor="profile-online-status"
                className="flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3.5 cursor-pointer dark:border-slate-800 dark:bg-slate-950/60"
              >
                <div>
                  <span className="block text-sm font-medium text-slate-800 dark:text-slate-200">
                    Show as online
                  </span>
                  <p className="text-xs text-slate-600 dark:text-slate-400">
                    Let contacts see when you are active on Connectify.
                  </p>
                </div>
                <span className="relative inline-flex shrink-0 items-center">
                  <input
                    id="profile-online-status"
                    name="is_online"
                    type="checkbox"
                    role="switch"
                    aria-checked={form.is_online}
                    {...{ switch: '' }}
                    checked={form.is_online}
                    onChange={updateField('is_online')}
                    className="peer visually-hidden"
                  />
                  <span
                    aria-hidden="true"
                    className={`relative inline-flex h-7 w-12 items-center rounded-full border transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-indigo-500 ${
                      form.is_online
                        ? 'border-indigo-600 bg-indigo-600'
                        : 'border-slate-400 bg-slate-300 dark:border-slate-600 dark:bg-slate-700'
                    }`}
                  >
                    <span
                      className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform ${
                        form.is_online ? 'translate-x-6' : 'translate-x-1'
                      }`}
                    />
                  </span>
                </span>
              </label>

              {serverError && (
                <div
                  role="alert"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/50 dark:text-rose-200"
                >
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400"
                    aria-hidden="true"
                  />
                  <span>{serverError}</span>
                </div>
              )}

              {successMessage && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-start gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-3 text-sm text-emerald-900 dark:border-emerald-500/40 dark:bg-emerald-950/40 dark:text-emerald-200"
                >
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>{successMessage}</span>
                </div>
              )}

              <div className="flex flex-col-reverse gap-3 pt-2 sm:flex-row sm:items-center sm:justify-end">
                {isDirty && (
                  <button
                    type="button"
                    onClick={handleReset}
                    disabled={isSaving || isUploadingAvatar}
                    className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors"
                  >
                    <RotateCcw className="h-4 w-4" aria-hidden="true" />
                    <span>Discard changes</span>
                  </button>
                )}

                <button
                  type="submit"
                  disabled={isSaving || isUploadingAvatar || !isDirty}
                  className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-6 py-2.5 text-base font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  {isSaving && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                  <span>
                    {isSaving
                      ? 'Saving…'
                      : isDirty
                        ? 'Save changes'
                        : 'Saved'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </section>
      </main>
    </div>
  );
}
