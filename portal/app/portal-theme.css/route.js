import { readFileSync } from 'node:fs';
import { THEMES } from '../../themes/index.js';

// Serves every theme's variables as one stylesheet at /portal-theme.css. The
// portal's own pages link it, and so does the header and footer on team pages,
// which load none of the portal's other CSS.
export function themeCss(read = (id) => readFileSync(new URL(`../../themes/${id}.css`, import.meta.url), 'utf8')) {
  return THEMES.map((t) => read(t.id)).join('\n');
}

export function GET() {
  return new Response(themeCss(), {
    headers: { 'content-type': 'text/css; charset=utf-8', 'cache-control': 'no-cache' },
  });
}
