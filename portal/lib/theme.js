import { THEMES } from '../themes/index.js';

export const THEME_COOKIE = 'portal_theme';
export const MODE_COOKIE = 'portal_mode';
export const MODES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
];
export const DEFAULT_THEME = THEMES[0].id;
export const DEFAULT_MODE = 'system';

// pick and readCookie are also sent to the browser as source text (see
// BAR_SCRIPT in portal-bar.js), so they must stay self-contained.

// The value if it is one of the allowed ids, otherwise the fallback.
export function pick(value, allowed, fallback) {
  return allowed.includes(value) ? value : fallback;
}

// One cookie's value from a Cookie header (or document.cookie), or undefined.
export function readCookie(header, name) {
  for (const part of String(header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at !== -1 && part.slice(0, at).trim() === name) {
      try {
        return decodeURIComponent(part.slice(at + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export const parseTheme = (value) => pick(value, THEMES.map((t) => t.id), DEFAULT_THEME);
export const parseMode = (value) => pick(value, MODES.map((m) => m.id), DEFAULT_MODE);

// { theme, mode } from a Cookie header. Unknown or missing values fall back to
// the default theme and the device setting.
export function lookFromCookieHeader(header) {
  return { theme: parseTheme(readCookie(header, THEME_COOKIE)), mode: parseMode(readCookie(header, MODE_COOKIE)) };
}

// The same from a Next.js cookie store (`await cookies()`).
export function lookFromStore(store) {
  return { theme: parseTheme(store.get(THEME_COOKIE)?.value), mode: parseMode(store.get(MODE_COOKIE)?.value) };
}

// What the browser-side bar needs to draw the switcher and read the cookies.
export const BAR_THEME = {
  themes: THEMES,
  modes: MODES,
  themeCookie: THEME_COOKIE,
  modeCookie: MODE_COOKIE,
  defaultTheme: DEFAULT_THEME,
  defaultMode: DEFAULT_MODE,
};
