import { useState } from 'react';
import { useGoogleLogin } from '@react-oauth/google';
import { Loader2 } from 'lucide-react';

export const isGoogleAuthConfigured = Boolean(
  import.meta.env.VITE_GOOGLE_CLIENT_ID &&
    !import.meta.env.VITE_GOOGLE_CLIENT_ID.includes('your-google-client-id'),
);

function GoogleIcon() {
  return (
    <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.9l-3.87-3c-1.07.72-2.44 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.19 7.19 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.61H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.39l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.61l4 3.1C6.23 6.86 8.88 4.75 12 4.75Z"
      />
    </svg>
  );
}

function ConfiguredGoogleButton({ onSuccess, onError, disabled = false, text = 'continue_with' }) {
  const [isOpening, setIsOpening] = useState(false);

  const label = text === 'signup_with' ? 'Sign up with Google' : 'Continue with Google';

  const triggerGoogleLogin = useGoogleLogin({
    flow: 'implicit',
    scope: 'openid email profile',
    onSuccess: async (tokenResponse) => {
      setIsOpening(false);
      if (tokenResponse?.access_token) {
        await onSuccess({ access_token: tokenResponse.access_token });
      } else {
        onError?.('Google did not return an access token. Please try again.');
      }
    },
    onError: (err) => {
      setIsOpening(false);
      onError?.(
        err?.error_description ||
          err?.error ||
          'Google Sign-In failed. Check Authorized JavaScript origins in Google Cloud Console.',
      );
    },
    onNonOAuthError: (nonOAuthError) => {
      setIsOpening(false);
      if (nonOAuthError?.type === 'popup_failed_to_open') {
        onError?.('Google Sign-In popup was blocked by your browser. Please allow popups for this site.');
      } else if (nonOAuthError?.type === 'popup_closed') {
        onError?.('Google Sign-In window was closed before completing sign-in.');
      } else {
        onError?.(
          'Google Sign-In could not initialize. Ensure Google scripts are not blocked and this site URL is added to Authorized JavaScript origins.',
        );
      }
    },
  });

  function handleClick() {
    if (disabled || isOpening) return;
    if (!window.google?.accounts?.oauth2) {
      onError?.(
        'Google Sign-In script is still loading or blocked (e.g. by an ad/tracker blocker). Refresh or disable blockers and try again.',
      );
      return;
    }
    setIsOpening(true);
    triggerGoogleLogin();
  }

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={disabled || isOpening}
      className="flex w-full min-h-12 items-center justify-center gap-3 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:border-slate-400 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950/90 dark:text-slate-100 dark:hover:border-slate-500 dark:hover:bg-slate-800/80 transition-colors"
    >
      {isOpening ? (
        <Loader2 className="h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400" aria-hidden="true" />
      ) : (
        <GoogleIcon />
      )}
      <span>{isOpening ? 'Connecting to Google…' : label}</span>
    </button>
  );
}

export function GoogleSignInButton(props) {
  if (!isGoogleAuthConfigured) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 bg-slate-100/80 px-4 py-3 text-center text-xs text-slate-600 dark:border-slate-700 dark:bg-slate-950/50 dark:text-slate-400">
        Google Sign-In is ready—set{' '}
        <code className="text-slate-900 dark:text-slate-200">VITE_GOOGLE_CLIENT_ID</code> in{' '}
        <code className="text-slate-900 dark:text-slate-200">frontend/.env</code> to enable the Google button.
      </div>
    );
  }

  return <ConfiguredGoogleButton {...props} />;
}
