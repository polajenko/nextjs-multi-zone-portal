import fs from 'node:fs';
import { expect, test } from 'vitest';
import { THEMES } from './index.js';

// Guards for adding a theme: every theme must define exactly the same
// variables, in light, in dark and in "system follows a dark device", so a
// missing one can't silently fall back to another colour.
const dir = new URL('./', import.meta.url);
const read = (id) => fs.readFileSync(new URL(`${id}.css`, dir), 'utf8');

// Splits a theme file into its three blocks and lists each block's variables.
function blocks(css) {
  const light = css.match(/\[data-theme="[a-z-]+"\]\s*\{([^}]*)\}/);
  const dark = css.match(/\[data-mode="dark"\]\s*\{([^}]*)\}/);
  const system = css.match(/prefers-color-scheme:\s*dark\)\s*\{[^{]*\{([^}]*)\}/);
  const vars = (block) =>
    Object.fromEntries([...(block?.[1] ?? '').matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  return { light: vars(light), dark: vars(dark), system: vars(system) };
}

test('every listed theme has a file, and every theme file is listed', () => {
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.css')).map((f) => f.slice(0, -4)).sort();
  expect(files).toEqual(THEMES.map((t) => t.id).sort());
  expect(new Set(THEMES.map((t) => t.id)).size).toBe(THEMES.length);
});

test('every theme defines the same variables as the default theme, in light and in dark', () => {
  const reference = blocks(read(THEMES[0].id));
  expect(Object.keys(reference.light).length).toBeGreaterThan(10);
  for (const { id } of THEMES) {
    const b = blocks(read(id));
    expect(Object.keys(b.light).sort(), `${id} light`).toEqual(Object.keys(reference.light).sort());
    expect(Object.keys(b.dark).sort(), `${id} dark`).toEqual(Object.keys(reference.dark).sort());
  }
});

test('in every theme, "system" on a dark device looks exactly like dark mode', () => {
  for (const { id } of THEMES) {
    const b = blocks(read(id));
    expect(b.system, id).toEqual(b.dark);
  }
});

test('every theme file contains only custom properties and its selectors', () => {
  for (const { id } of THEMES) {
    const css = read(id).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css, id).not.toMatch(/url\(|@import|@font-face/);
    for (const line of css.split('\n').map((l) => l.trim()).filter(Boolean)) {
      expect(line, `${id}: ${line}`).toMatch(/^(--[a-z0-9-]+\s*:|\[data-theme=|@media \(prefers-color-scheme: dark\) \{|\}|\[data-theme="[a-z-]+"\]:not)/);
    }
  }
});
