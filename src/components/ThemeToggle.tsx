import React, { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';

type Theme = 'dark' | 'light';
const STORAGE_KEY = 'openaula-theme';

function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    /* localStorage can be unavailable */
  }
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export const ThemeToggle: React.FC = () => {
  const [theme, setTheme] = useState<Theme>(() => readTheme());
  const nextTheme: Theme = theme === 'dark' ? 'light' : 'dark';

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem(STORAGE_KEY, theme);
    } catch {
      /* ignore */
    }
  }, [theme]);

  return (
    <button
      onClick={() => setTheme(nextTheme)}
      title={`Switch to ${nextTheme} theme`}
      aria-label={`Switch to ${nextTheme} theme`}
      className="group relative flex items-center gap-2 px-3 py-2 rounded-xl border border-line bg-panel text-ink-soft hover:text-ink hover:border-line-strong transition-all duration-200"
    >
      <span className="relative flex items-center justify-center w-4 h-4">
        <Sun
          className={`absolute w-4 h-4 transition-all duration-300 ${
            theme === 'dark'
              ? 'rotate-0 scale-100 opacity-100'
              : '-rotate-90 scale-0 opacity-0'
          }`}
        />
        <Moon
          className={`absolute w-4 h-4 transition-all duration-300 ${
            theme === 'light'
              ? 'rotate-0 scale-100 opacity-100'
              : 'rotate-90 scale-0 opacity-0'
          }`}
        />
      </span>
      <span className="hidden sm:inline text-[11px] font-semibold">
        {theme === 'dark' ? 'Light' : 'Dark'}
      </span>
    </button>
  );
};
