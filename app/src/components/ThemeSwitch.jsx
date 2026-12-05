import React, { useId } from 'react';
import { Sparkles, Square } from 'lucide-react';
import { useTheme } from '../lib/theme.js';

const OPTIONS = [
  { value: 'vivid', label: 'Vivid', hint: 'Glass, gradients and motion', Icon: Sparkles },
  { value: 'classic', label: 'Classic', hint: 'Flat and still: stops all animation', Icon: Square },
];

/**
 * "Look" switch: Vivid or Classic. Native radio buttons, so arrow keys move between options and
 * screen readers announce "Look, radio group". `compact` shows icons only (labels stay for screen readers).
 */
export function ThemeSwitch({ compact = false, className = '' }) {
  const [theme, setTheme] = useTheme();
  const name = useId();
  return (
    <fieldset className={`theme-switch${compact ? ' is-compact' : ''} ${className}`}>
      <legend className="sr-only">Look</legend>
      {OPTIONS.map(({ value, label, hint, Icon }) => (
        <label key={value} className="theme-switch-option" title={`${label}: ${hint}`}>
          <input type="radio" name={name} value={value} checked={theme === value} onChange={() => setTheme(value)} />
          <span className="theme-switch-face">
            <Icon aria-hidden="true" />
            <span className={compact ? 'sr-only' : undefined}>{label}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
