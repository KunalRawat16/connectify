import { useId, useState } from 'react';
import { AlertCircle, Eye, EyeOff } from 'lucide-react';

export function PasswordField({
  id,
  name = 'password',
  label = 'Password',
  value,
  onChange,
  onBlur,
  autoComplete,
  enterKeyHint = 'done',
  required = true,
  minLength,
  maxLength = 72,
  pattern,
  hint,
  error,
  showError = false,
  inputRef,
}) {
  const [isVisible, setIsVisible] = useState(false);
  const generatedId = useId();
  const hintId = `${id || generatedId}-hint`;
  const errorId = `${id || generatedId}-error`;
  const warningId = `${id || generatedId}-warning`;

  const describedByIds = [];
  if (hint) describedByIds.push(hintId);
  if (showError && error) describedByIds.push(errorId);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
          {label}
          {required && (
            <span className="ml-1 text-rose-600 dark:text-rose-400" aria-hidden="true">
              *
            </span>
          )}
        </label>
      </div>

      {/* Place password rules/hints above input so mobile keyboards or autofill popovers don't obscure them */}
      {hint && (
        <div id={hintId} className="text-xs text-slate-600 dark:text-slate-400">
          {hint}
        </div>
      )}

      <div className="relative">
        <input
          ref={inputRef}
          id={id}
          name={name}
          type={isVisible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          autoComplete={autoComplete}
          enterKeyHint={enterKeyHint}
          required={required}
          minLength={minLength}
          maxLength={maxLength}
          pattern={pattern}
          aria-invalid={showError && error ? 'true' : 'false'}
          aria-describedby={describedByIds.length ? describedByIds.join(' ') : undefined}
          className={`auth-input block w-full min-h-12 rounded-xl border bg-white px-3.5 py-2.5 pr-12 text-base text-slate-900 placeholder:text-slate-400 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-500 dark:bg-slate-950/80 dark:text-white dark:placeholder:text-slate-500 transition-colors ${
            showError && error
              ? 'border-rose-500 dark:border-rose-400 user-invalid-fallback'
              : 'border-slate-400/80 hover:border-slate-500 dark:border-slate-700 dark:hover:border-slate-600'
          }`}
          placeholder="••••••••"
        />

        <button
          type="button"
          onClick={() => setIsVisible((prev) => !prev)}
          aria-pressed={isVisible}
          aria-label={isVisible ? 'Hide password' : 'Show password'}
          aria-describedby={warningId}
          className="absolute inset-y-0 right-0 flex min-w-12 items-center justify-center rounded-r-xl text-slate-500 hover:text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:text-slate-400 dark:hover:text-slate-200"
        >
          {isVisible ? (
            <EyeOff className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Eye className="h-5 w-5" aria-hidden="true" />
          )}
        </button>

        <span id={warningId} className="visually-hidden">
          Warning: this will display your password on the screen.
        </span>
      </div>

      {showError && error && (
        <p id={errorId} className="flex items-start gap-1.5 text-sm text-rose-600 dark:text-rose-400">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
    </div>
  );
}
