import { Monitor, Moon, Sun } from 'lucide-react';
import { useTheme } from '../context/ThemeContext';

export function ThemeToggle({ showLabel = false, className = '' }) {
  const { isDark, toggleTheme } = useTheme();
  const nextLabel = isDark ? 'Switch to light theme' : 'Switch to dark theme';

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label={nextLabel}
      title={nextLabel}
      className={`inline-flex min-h-11 min-w-11 sm:min-h-10 sm:min-w-10 items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800 transition-colors ${className}`}
    >
      {isDark ? (
        <Sun className="h-4 w-4 text-amber-400" aria-hidden="true" />
      ) : (
        <Moon className="h-4 w-4 text-indigo-600" aria-hidden="true" />
      )}
      {showLabel ? (
        <span>{isDark ? 'Light' : 'Dark'}</span>
      ) : (
        <span className="visually-hidden">{nextLabel}</span>
      )}
    </button>
  );
}

export function ThemeSelector() {
  const { preference, systemTheme, setThemePreference } = useTheme();

  const options = [
    {
      id: 'system',
      label: 'System',
      hint: `Auto (${systemTheme})`,
      icon: Monitor,
    },
    {
      id: 'light',
      label: 'Light',
      hint: 'Bright theme',
      icon: Sun,
    },
    {
      id: 'dark',
      label: 'Dark',
      hint: 'Dark theme',
      icon: Moon,
    },
  ];

  return (
    <div
      role="radiogroup"
      aria-label="Color theme"
      className="grid grid-cols-1 gap-2.5 sm:grid-cols-3"
    >
      {options.map((option) => {
        const Icon = option.icon;
        const isSelected = preference === option.id;
        return (
          <button
            key={option.id}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => setThemePreference(option.id)}
            className={`flex items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${
              isSelected
                ? 'border-indigo-600 bg-indigo-50 text-indigo-950 ring-1 ring-indigo-600/30 dark:border-indigo-500 dark:bg-indigo-600/20 dark:text-white dark:ring-indigo-500/40'
                : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950/60 dark:text-slate-300 dark:hover:bg-slate-800/70'
            }`}
          >
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                isSelected
                  ? 'bg-indigo-600 text-white'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
              }`}
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-tight">{option.label}</p>
              <p className="mt-0.5 text-xs leading-tight text-slate-600 dark:text-slate-400">
                {option.hint}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
