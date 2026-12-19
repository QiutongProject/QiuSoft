import { Moon, Sun } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      className={`icon-btn theme-toggle ${className}`.trim()}
      onClick={toggleTheme}
      aria-label={dark ? '切换到浅色模式' : '切换到深色模式'}
      title={dark ? '切换到浅色模式' : '切换到深色模式'}
    >
      <span className="theme-toggle__icons" aria-hidden="true">
        <Sun size={18} className={dark ? 'is-hidden' : ''} />
        <Moon size={18} className={dark ? '' : 'is-hidden'} />
      </span>
    </button>
  );
}
