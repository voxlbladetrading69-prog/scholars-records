import { useEffect, useState } from 'react';

/*
 * The user's chosen look: "vivid" (glass, gradient accents, motion) or "classic" (flat, still).
 * Saved in the browser only (localStorage "sr-theme"), never in the account.
 * index.html sets <html data-theme> before the first paint; this keeps React in step with it.
 */
const KEY = 'sr-theme';
const EVENT = 'sr-themechange';
export const THEMES = ['vivid', 'classic'];

const reducedMotionQuery = () => window.matchMedia('(prefers-reduced-motion: reduce)');

function defaultTheme() {
  return reducedMotionQuery().matches ? 'classic' : 'vivid';
}

export function getTheme() {
  const current = document.documentElement.getAttribute('data-theme');
  return THEMES.includes(current) ? current : defaultTheme();
}

export function setTheme(theme) {
  if (!THEMES.includes(theme)) return;
  document.documentElement.setAttribute('data-theme', theme);
  try { localStorage.setItem(KEY, theme); } catch { /* storage unavailable: the choice lasts this visit */ }
  window.dispatchEvent(new CustomEvent(EVENT, { detail: theme }));
}

export function useTheme() {
  const [theme, setState] = useState(getTheme);
  useEffect(() => {
    const sync = () => setState(getTheme());
    // Another tab changed the look.
    const onStorage = (event) => {
      if (event.key !== KEY) return;
      const next = THEMES.includes(event.newValue) ? event.newValue : defaultTheme();
      document.documentElement.setAttribute('data-theme', next);
      sync();
    };
    window.addEventListener(EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(EVENT, sync); window.removeEventListener('storage', onStorage); };
  }, []);
  return [theme, setTheme];
}

export function useReducedMotionPreference() {
  const [reduced, setReduced] = useState(() => reducedMotionQuery().matches);
  useEffect(() => {
    const query = reducedMotionQuery();
    const onChange = () => setReduced(query.matches);
    query.addEventListener('change', onChange);
    return () => query.removeEventListener('change', onChange);
  }, []);
  return reduced;
}

/** Decorative motion runs only in Vivid and never under "reduce motion". */
export function useMotionAllowed() {
  const [theme] = useTheme();
  const reduced = useReducedMotionPreference();
  return theme === 'vivid' && !reduced;
}
