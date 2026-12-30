import { useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { PasswordField } from '../components/PasswordField';
import { resolveSafeRedirect } from '../components/ProtectedRoute';
import { useAuth } from '../context/AuthContext';

const USERNAME_REGEX = /^[a-zA-Z0-9_.-]{3,30}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PASSWORD_REGEX = /^(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[\W_]).{8,72}$/;

function validateDisplayName(value) {
  if (!value.trim()) return 'Enter your display name.';
  if (value.trim().length > 100) return 'Display name must be 100 characters or fewer.';
  return '';
}

function validateUsername(value) {
  const cleaned = value.trim();
  if (!cleaned) return 'Choose a username.';
  if (!USERNAME_REGEX.test(cleaned)) {
    return "Use 3-30 letters, numbers, '.', '_', or '-'.";
  }
  return '';
}

function validateEmail(value) {
  const cleaned = value.trim();
  if (!cleaned) return 'Enter your email address.';
  if (!EMAIL_REGEX.test(cleaned)) {
    return 'Enter an email address in the format you@example.com.';
  }
  return '';
}

function validatePassword(value) {
  if (!value) return 'Create a password.';
  if (!PASSWORD_REGEX.test(value)) {
    return 'Password must be 8+ characters with uppercase, lowercase, number, and symbol.';
  }
  return '';
}

export function RegisterPage() {
  const { register, loginWithGoogle } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = resolveSafeRedirect(location.state?.from);

  const [form, setForm] = useState({
    display_name: '',
    username: '',
    email: '',
    password: '',
  });
  const [touched, setTouched] = useState({
    display_name: false,
    username: false,
    email: false,
    password: false,
  });
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [serverError, setServerError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const displayNameRef = useRef(null);
  const usernameRef = useRef(null);
  const emailRef = useRef(null);
  const passwordRef = useRef(null);

  const errors = {
    display_name: validateDisplayName(form.display_name),
    username: validateUsername(form.username),
    email: validateEmail(form.email),
    password: validatePassword(form.password),
  };

  const showError = {
    display_name: (touched.display_name || submitAttempted) && Boolean(errors.display_name),
    username: (touched.username || submitAttempted) && Boolean(errors.username),
    email: (touched.email || submitAttempted) && Boolean(errors.email),
    password: (touched.password || submitAttempted) && Boolean(errors.password),
  };

  function updateField(field) {
    return (event) => {
      const value = event.target.value;
      setForm((prev) => ({ ...prev, [field]: value }));
      if (serverError) setServerError('');
    };
  }

  function markTouched(field) {
    return () => setTouched((prev) => ({ ...prev, [field]: true }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitAttempted(true);
    setServerError('');

    if (errors.display_name) {
      displayNameRef.current?.focus();
      return;
    }
    if (errors.username) {
      usernameRef.current?.focus();
      return;
    }
    if (errors.email) {
      emailRef.current?.focus();
      return;
    }
    if (errors.password) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      await register({
        display_name: form.display_name.trim(),
        username: form.username.trim().toLowerCase(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
      });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setServerError(err.message || 'Could not create account. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleSuccess(credential) {
    setServerError('');
    setIsSubmitting(true);
    try {
      await loginWithGoogle(credential);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setServerError(err.message || 'Google Sign-Up failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Create your Connectify account"
      subtitle="Join real-time conversations in seconds."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/login"
            state={location.state}
            className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 rounded"
          >
            Sign in
          </Link>
        </>
      }
    >
      {serverError && (
        <div
          role="alert"
          aria-live="polite"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-3 text-sm text-rose-800 dark:border-rose-500/40 dark:bg-rose-950/50 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
          <span>{serverError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <div className="space-y-1.5">
          <label
            htmlFor="register-name"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Display name
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={displayNameRef}
            id="register-name"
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
            aria-describedby={showError.display_name ? 'register-name-error' : undefined}
            placeholder="Alex Rivera"
            className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
              showError.display_name
                ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
            }`}
          />
          {showError.display_name && (
            <p
              id="register-name-error"
              className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errors.display_name}</span>
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="register-username"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Username
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          </label>
          <span id="register-username-hint" className="block text-xs text-slate-600 dark:text-slate-400">
            3–30 characters (letters, numbers, ., _, -)
          </span>
          <input
            ref={usernameRef}
            id="register-username"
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
                ? 'register-username-hint register-username-error'
                : 'register-username-hint'
            }
            placeholder="alex_rivera"
            className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
              showError.username
                ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
            }`}
          />
          {showError.username && (
            <p
              id="register-username-error"
              className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errors.username}</span>
            </p>
          )}
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="register-email"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Email address
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          </label>
          <span id="register-email-hint" className="block text-xs text-slate-600 dark:text-slate-400">
            Format: you@example.com
          </span>
          <input
            ref={emailRef}
            id="register-email"
            name="email"
            type="email"
            value={form.email}
            onChange={updateField('email')}
            onBlur={markTouched('email')}
            autoComplete="email"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
            aria-invalid={showError.email ? 'true' : 'false'}
            aria-describedby={
              showError.email ? 'register-email-hint register-email-error' : 'register-email-hint'
            }
            placeholder="alex@example.com"
            className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
              showError.email
                ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
            }`}
          />
          {showError.email && (
            <p
              id="register-email-error"
              className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{errors.email}</span>
            </p>
          )}
        </div>

        <PasswordField
          inputRef={passwordRef}
          id="register-password"
          name="new-password"
          label="Password"
          value={form.password}
          onChange={updateField('password')}
          onBlur={markTouched('password')}
          autoComplete="new-password"
          enterKeyHint="done"
          required
          minLength={8}
          maxLength={72}
          pattern="(?=.*\d)(?=.*[a-z])(?=.*[A-Z])(?=.*[\W_]).{8,72}"
          hint="At least 8 characters with uppercase, lowercase, number, and symbol."
          error={errors.password}
          showError={showError.password}
        />

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-2 flex w-full min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-base font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-60 transition-colors"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          <span>{isSubmitting ? 'Creating account…' : 'Create account'}</span>
        </button>
      </form>

      <div className="my-6 flex items-center gap-3" aria-hidden="true">
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
        <span className="text-xs font-medium uppercase tracking-wider text-slate-500">or</span>
        <div className="h-px flex-1 bg-slate-200 dark:bg-slate-800" />
      </div>

      <GoogleSignInButton
        onSuccess={handleGoogleSuccess}
        onError={(msg) => setServerError(msg)}
        disabled={isSubmitting}
        text="signup_with"
      />
    </AuthLayout>
  );
}
