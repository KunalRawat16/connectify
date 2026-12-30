import { Loader2 } from 'lucide-react';
import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';

export function resolveSafeRedirect(fromLocation) {
  if (!fromLocation) return '/';
  const raw =
    typeof fromLocation === 'string'
      ? fromLocation
      : `${fromLocation.pathname || '/'}${fromLocation.search || ''}${fromLocation.hash || ''}`;
  // Prevent protocol-relative or external open redirects
  if (!raw.startsWith('/') || raw.startsWith('//')) {
    return '/';
  }
  return raw;
}

export function SessionLoadingScreen({ message = 'Restoring your session…' }) {
  return (
    <div className="flex min-h-dvh-safe items-center justify-center bg-slate-50 text-slate-600 dark:bg-slate-950 dark:text-slate-300">
      <div className="flex items-center gap-2.5 text-sm">
        <Loader2
          className="h-5 w-5 animate-spin text-indigo-600 dark:text-indigo-400"
          aria-hidden="true"
        />
        <span>{message}</span>
      </div>
    </div>
  );
}

export function ProtectedRoute({ children }) {
  const { isAuthenticated, isInitializing } = useAuth();
  const location = useLocation();

  if (isInitializing) {
    return <SessionLoadingScreen />;
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}
