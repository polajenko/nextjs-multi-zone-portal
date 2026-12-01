import { readFileSync, readdirSync } from 'node:fs';
import { expect, test } from 'vitest';
import { GET, themeCss } from '../app/portal-theme.css/route.js';
import { THEMES } from '../themes/index.js';
import { BAR_THEME, DEFAULT_MODE, DEFAULT_THEME, lookFromCookieHeader, lookFromStore, parseMode, parseTheme, pick, readCookie } from './theme.js';

test('navy is the default theme and the device setting is the default mode', () => {
  expect(DEFAULT_THEME).toBe('navy');
  expect(DEFAULT_MODE).toBe('system');
  expect(THEMES.map((t) => t.id)).toEqual(['navy', 'signature', 'quiet']);
});

test('known themes and modes are kept, anything else falls back', () => {
  expect(parseTheme('quiet')).toBe('quiet');
  expect(parseTheme('signature')).toBe('signature');
  expect(parseTheme('pink')).toBe('navy');
  expect(parseTheme(undefined)).toBe('navy');
  expect(parseTheme('"><script>')).toBe('navy');
  expect(parseMode('dark')).toBe('dark');
  expect(parseMode('light')).toBe('light');
  expect(parseMode('midnight')).toBe('system');
  expect(parseMode('')).toBe('system');
  expect(pick('a', ['a'], 'z')).toBe('a');
});

test('readCookie finds one cookie among several and survives bad input', () => {
  expect(readCookie('a=1; portal_theme=quiet; b=2', 'portal_theme')).toBe('quiet');
  expect(readCookie('portal_theme=a%20b', 'portal_theme')).toBe('a b');
  expect(readCookie('portal_theme=%E0%A4%A', 'portal_theme')).toBeUndefined();
  expect(readCookie('novalue; x=1', 'novalue')).toBeUndefined();
  expect(readCookie('xportal_theme=quiet', 'portal_theme')).toBeUndefined();
  expect(readCookie(undefined, 'portal_theme')).toBeUndefined();
  expect(readCookie(null, 'portal_theme')).toBeUndefined();
});

test('the look comes from the cookies, with defaults for missing or unknown values', () => {
  expect(lookFromCookieHeader('portal_theme=quiet; portal_mode=dark')).toEqual({ theme: 'quiet', mode: 'dark' });
  expect(lookFromCookieHeader('portal_theme=nope; portal_mode=nope')).toEqual({ theme: 'navy', mode: 'system' });
  expect(lookFromCookieHeader(null)).toEqual({ theme: 'navy', mode: 'system' });
  const store = { get: (name) => ({ portal_theme: { value: 'signature' } })[name] };
  expect(lookFromStore(store)).toEqual({ theme: 'signature', mode: 'system' });
  expect(lookFromStore({ get: () => undefined })).toEqual({ theme: 'navy', mode: 'system' });
});

test('the bar gets the same lists the server uses', () => {
  expect(BAR_THEME.themes).toBe(THEMES);
  expect(BAR_THEME.modes.map((m) => m.id)).toEqual(['light', 'dark', 'system']);
  expect(BAR_THEME.themeCookie).toBe('portal_theme');
  expect(BAR_THEME.modeCookie).toBe('portal_mode');
});

test('every listed theme has a file, and every file is listed', () => {
  const files = readdirSync(new URL('../themes/', import.meta.url)).filter((f) => f.endsWith('.css'));
  expect(files.sort()).toEqual(THEMES.map((t) => `${t.id}.css`).sort());
});

test('theme files hold only custom properties, for light and dark', () => {
  for (const { id } of THEMES) {
    const css = readFileSync(new URL(`../themes/${id}.css`, import.meta.url), 'utf8');
    const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // Every declaration inside a rule is a custom property.
    for (const line of body.split('\n').filter((l) => l.includes(':') && l.includes(';'))) expect(line.trim()).toMatch(/^--[a-z-]+: /);
    expect(css).toContain(`[data-theme="${id}"][data-mode="dark"]`);
    expect(css).toContain('prefers-color-scheme: dark');
    for (const name of ['canvas', 'surface', 'line', 'ink', 'muted', 'heading', 'brand', 'brand-text', 'header', 'header-ink', 'header-muted', 'header-line', 'bar', 'bar-ink', 'footer', 'footer-ink']) {
      expect(css).toContain(`--c-${name}:`);
    }
  }
});

test('/portal-theme.css serves all themes in one stylesheet', async () => {
  const res = GET();
  expect(res.headers.get('content-type')).toBe('text/css; charset=utf-8');
  const css = await res.text();
  for (const { id } of THEMES) expect(css).toContain(`[data-theme="${id}"]`);
  expect(themeCss((id) => `/*${id}*/`)).toBe('/*navy*/\n/*signature*/\n/*quiet*/');
});
