import { MessageSquare } from 'lucide-react';
import { ThemeToggle } from './ThemeToggle';

export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="relative min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 flex flex-col justify-center px-4 py-8 sm:px-6 lg:px-8">
      <div className="absolute right-4 top-4 sm:right-6 sm:top-6">
        <ThemeToggle showLabel />
      </div>

      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-600/30">
            <MessageSquare className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Connectify
          </span>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white/95 p-6 sm:p-8 shadow-xl shadow-slate-200/70 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 dark:shadow-2xl dark:shadow-black/40">
          <header className="mb-6">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-400">{subtitle}</p>
            )}
          </header>

          {children}
        </div>

        {footer && (
          <div className="mt-6 text-center text-sm text-slate-600 dark:text-slate-400">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
