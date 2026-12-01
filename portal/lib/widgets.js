// The widget contract. Team apps send data in this shape; the portal decides how it looks.
//
// {
//   version: 1,
//   title: string,
//   kind: 'metric-list' | 'list',
//   link: string,                          // where the tile's title points
//   items: [{ label: string, value?: string | number, href?: string }],
//   empty?: string                         // shown when items is empty
// }
export const WIDGET_VERSION = 1;
export const WIDGET_KINDS = ['metric-list', 'list'];

const isOptionalString = (v) => v === undefined || typeof v === 'string';
// Links in a widget must stay on the portal: a path like "/billing?x=1", never
// "https://…", "//other-site" or "javascript:…". Browsers drop tabs and line
// breaks from links and treat "\" like "/", so those are refused outright, and
// the result is parsed the way a browser would to confirm it stays on the portal.
const PORTAL = 'http://portal.invalid';
export function isPortalPath(v) {
  // "//" starts a link to another site, so it is refused before parsing.
  if (typeof v !== 'string' || !v.startsWith('/') || v.startsWith('//') || /[\s\\\u0000-\u001f\u007f]/.test(v)) {
    return false;
  }
  return new URL(v, PORTAL).origin === PORTAL;
}
const isOptionalPortalPath = (v) => v === undefined || isPortalPath(v);

// Team data goes into error messages only as plain text or numbers. Anything
// else could break the conversion to text, so it is just called "unknown".
function shown(value) {
  if (typeof value === 'string') return `"${value.slice(0, 40)}"`;
  return typeof value === 'number' ? String(value) : 'unknown';
}

// Returns a plain-words problem, or null when the widget is fine to draw.
// Strict on purpose: anything that passes here cannot break the portal's
// drawing code, so one team's bad data can never take the home page down.
export function validateWidget(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return 'The app sent something that is not a widget.';
  if (data.version !== WIDGET_VERSION) return `The app sent widget version ${shown(data.version)}; the portal understands version ${WIDGET_VERSION}.`;
  if (!WIDGET_KINDS.includes(data.kind)) return `The portal cannot draw a widget of kind ${shown(data.kind)}.`;
  if (typeof data.title !== 'string' || data.title === '') return 'The widget has no title.';
  if (!isOptionalPortalPath(data.link)) return 'The widget link must be a path on the portal, starting with "/".';
  if (!isOptionalString(data.empty)) return 'The widget empty message is not text.';
  if (!Array.isArray(data.items)) return 'The widget has no items list.';
  if (data.items.length > 50) return 'The widget has more than 50 items.';
  for (const item of data.items) {
    if (!item || typeof item !== 'object' || typeof item.label !== 'string') return 'A widget item has no label.';
    if (!isOptionalPortalPath(item.href)) return 'A widget item link must be a path on the portal, starting with "/".';
    if (!(item.value === undefined || typeof item.value === 'string' || Number.isFinite(item.value))) {
      return 'A widget item value is not text or a number.';
    }
  }
  return null;
}

// Fetches one team's widget. Never throws: a slow, broken or offline app, or
// one that sends data the portal can't check, turns into { ok: false, error }
// so only that tile shows a problem.
export async function fetchWidget(url, { timeoutMs = 2000, fetchImpl = fetch, headers = {} } = {}) {
  let res;
  try {
    // A redirect is refused, so a widget endpoint can't point the portal's server elsewhere.
    res = await fetchImpl(url, { headers, redirect: 'error', signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
  } catch (err) {
    return { ok: false, error: err?.name === 'TimeoutError' ? 'The app took too long to answer.' : 'The app could not be reached.' };
  }
  if (!res.ok) return { ok: false, error: `The app answered with an error (HTTP ${res.status}).` };
  let data;
  try {
    data = await res.json();
  } catch {
    return { ok: false, error: 'The app sent something that is not JSON.' };
  }
  let problem;
  try {
    problem = validateWidget(data);
  } catch {
    problem = 'The app sent a widget the portal could not check.';
  }
  return problem ? { ok: false, error: problem } : { ok: true, widget: data };
}
