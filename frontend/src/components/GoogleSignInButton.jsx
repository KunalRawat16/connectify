import { GoogleLogin } from '@react-oauth/google';

export const isGoogleAuthConfigured = Boolean(
  import.meta.env.VITE_GOOGLE_CLIENT_ID &&
    !import.meta.env.VITE_GOOGLE_CLIENT_ID.includes('your-google-client-id'),
);

export function GoogleSignInButton({ onSuccess, onError, disabled = false, text = 'continue_with' }) {
  if (!isGoogleAuthConfigured) {
    return (
      <div className="rounded-xl border border-dashed border-slate-700 bg-slate-950/50 px-4 py-3 text-center text-xs text-slate-400">
        Google Sign-In is ready—set <code className="text-slate-200">VITE_GOOGLE_CLIENT_ID</code> in{' '}
        <code className="text-slate-200">frontend/.env</code> to enable the Google button.
      </div>
    );
  }

  return (
    <div className={disabled ? 'pointer-events-none opacity-60' : ''}>
      <div className="flex justify-center">
        <GoogleLogin
          onSuccess={(credentialResponse) => {
            if (credentialResponse?.credential) {
              onSuccess(credentialResponse.credential);
            } else {
              onError?.('Google did not return a valid credential.');
            }
          }}
          onError={() => {
            onError?.('Google Sign-In was cancelled or failed. Please try again.');
          }}
          theme="filled_black"
          size="large"
          shape="rectangular"
          text={text}
          width="310"
        />
      </div>
    </div>
  );
}
