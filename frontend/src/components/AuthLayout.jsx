import { MessageSquare } from 'lucide-react';

export function AuthLayout({ title, subtitle, children, footer }) {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col justify-center px-4 py-8 sm:px-6 lg:px-8">
      <div className="sm:mx-auto sm:w-full sm:max-w-md">
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-600 shadow-lg shadow-indigo-600/30">
            <MessageSquare className="h-5 w-5 text-white" aria-hidden="true" />
          </div>
          <span className="text-2xl font-bold tracking-tight text-white">Connectify</span>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/90 p-6 sm:p-8 shadow-2xl shadow-black/40 backdrop-blur">
          <header className="mb-6">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-white">
              {title}
            </h1>
            {subtitle && (
              <p className="mt-1.5 text-sm text-slate-400">{subtitle}</p>
            )}
          </header>

          {children}
        </div>

        {footer && (
          <div className="mt-6 text-center text-sm text-slate-400">{footer}</div>
        )}
      </div>
    </div>
  );
}
