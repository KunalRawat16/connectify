import { useRef, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { GoogleSignInButton } from '../components/GoogleSignInButton';
import { PasswordField } from '../components/PasswordField';
import { resolveSafeRedirect } from '../components/ProtectedRoute';
import { useAuth } from '../context/AuthContext';

export function LoginPage() {
  const { login, loginWithGoogle, sessionNotice, clearSessionNotice } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const redirectTo = resolveSafeRedirect(location.state?.from);

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [touched, setTouched] = useState({ identifier: false, password: false });
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [serverError, setServerError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  const identifierRef = useRef(null);
  const passwordRef = useRef(null);

  const identifierError = !identifier.trim() ? 'Enter your email address or username.' : '';
  const passwordError = !password ? 'Enter your password.' : '';

  const showIdentifierError = (touched.identifier || submitAttempted) && Boolean(identifierError);
  const showPasswordError = (touched.password || submitAttempted) && Boolean(passwordError);

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitAttempted(true);
    setServerError('');
    clearSessionNotice();

    if (identifierError) {
      identifierRef.current?.focus();
      return;
    }
    if (passwordError) {
      passwordRef.current?.focus();
      return;
    }

    setIsSubmitting(true);
    try {
      await login({ identifier: identifier.trim(), password });
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setServerError(err.message || 'Sign in failed. Please check your credentials.');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleGoogleSuccess(credential) {
    setServerError('');
    clearSessionNotice();
    setIsSubmitting(true);
    try {
      await loginWithGoogle(credential);
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setServerError(err.message || 'Google Sign-In failed. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <AuthLayout
      title="Sign in to Connectify"
      subtitle="Welcome back. Enter your details or continue with Google."
      footer={
        <>
          Don&apos;t have an account?{' '}
          <Link
            to="/register"
            state={location.state}
            className="font-medium text-indigo-600 hover:text-indigo-500 dark:text-indigo-400 dark:hover:text-indigo-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 rounded"
          >
            Create an account
          </Link>
        </>
      }
    >
      {sessionNotice && !serverError && (
        <div
          role="status"
          aria-live="polite"
          className="mb-5 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-3 text-sm text-amber-900 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <AlertCircle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400"
            aria-hidden="true"
          />
          <span>{sessionNotice}</span>
        </div>
      )}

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
            htmlFor="login-identifier"
            className="block text-sm font-medium text-slate-700 dark:text-slate-200"
          >
            Email or username
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          </label>
          <input
            ref={identifierRef}
            id="login-identifier"
            name="identifier"
            type="text"
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (serverError) setServerError('');
            }}
            onBlur={() => setTouched((prev) => ({ ...prev, identifier: true }))}
            autoComplete="username"
            spellCheck={false}
            autoCapitalize="none"
            autoCorrect="off"
            enterKeyHint="next"
            required
            aria-invalid={showIdentifierError ? 'true' : 'false'}
            aria-describedby={showIdentifierError ? 'login-identifier-error' : undefined}
            placeholder="you@example.com or alex_dev"
            className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
              showIdentifierError
                ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
                : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
            }`}
          />
          {showIdentifierError && (
            <p
              id="login-identifier-error"
              className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{identifierError}</span>
            </p>
          )}
        </div>

        <PasswordField
          inputRef={passwordRef}
          id="login-password"
          name="password"
          label="Password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            if (serverError) setServerError('');
          }}
          onBlur={() => setTouched((prev) => ({ ...prev, password: true }))}
          autoComplete="current-password"
          enterKeyHint="done"
          required
          error={passwordError}
          showError={showPasswordError}
        />

        <button
          type="submit"
          disabled={isSubmitting}
          className="mt-2 flex w-full min-h-12 items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-base font-semibold text-white shadow-lg shadow-indigo-600/25 hover:bg-indigo-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-400 disabled:cursor-not-allowed disabled:opacity-60 transition-colors"
        >
          {isSubmitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          <span>{isSubmitting ? 'Signing in…' : 'Sign in'}</span>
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
        text="continue_with"
      />
    </AuthLayout>
  );
}
