import { CSP } from './csp.js';
import { BAR_TAG } from './portal-bar.js';
import { SESSION_COOKIE } from './session.js';
import { lookFromCookieHeader } from './theme.js';

// True for a browser loading a full page. Next.js client-side navigation and
// prefetches send an RSC header and get data, not HTML, so they pass straight through.
export function wantsFullPage(method, headers) {
  return method === 'GET' && (headers.get('accept') ?? '').includes('text/html') && !headers.has('rsc');
}

// Headers that describe one network hop, not the request itself. Forwarding
// them breaks fetch (it refuses some) or leaks the app's connection details.
const HOP_BY_HOP = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect'];

export function withoutHopByHop(source) {
  const headers = new Headers(source);
  const named = (headers.get('connection') ?? '').split(',').map((h) => h.trim().toLowerCase());
  for (const name of [...HOP_BY_HOP, ...named]) if (name) headers.delete(name);
  return headers;
}

// How far into a page to look for </head>. Past this the page streams on untouched.
const HEAD_SEARCH_LIMIT = 256 * 1024;
const MARKER = '</head>';

// A stream step that adds the portal bar tag before the first </head>, without
// holding the page in memory: text passes on as it arrives, keeping only the
// last few characters in case </head> is split across two chunks.
export function injectBarStream(limit = HEAD_SEARCH_LIMIT) {
  let done = false;
  let carry = '';
  let seen = 0;
  return new TransformStream({
    transform(chunk, controller) {
      if (done) return controller.enqueue(chunk);
      const text = carry + chunk;
      seen += chunk.length;
      // Searched case-insensitively in the original text: lowercasing first can
      // change the text's length (e.g. "İ") and put the tag in the wrong place.
      // "</head" then ">" or whitespace: "</head >" is valid HTML too.
      const at = text.search(/<\/head[\s>]/i);
      if (at !== -1) {
        done = true;
        controller.enqueue(`${text.slice(0, at)}${BAR_TAG}${text.slice(at)}`);
      } else if (seen >= limit) {
        done = true;
        controller.enqueue(text);
      } else {
        const keep = MARKER.length - 1;
        controller.enqueue(text.slice(0, -keep));
        carry = text.slice(-keep);
      }
    },
    flush(controller) {
      if (!done && carry) controller.enqueue(carry);
    },
  });
}

// Request headers that let the app answer with less than the full page:
// "not modified", or only part of it (range).
export const CONDITIONAL_REQUEST_HEADERS = ['if-none-match', 'if-modified-since', 'if-match', 'if-unmodified-since', 'if-range', 'range'];

// Fetches a full page from a team app and adds the portal bar on the way through.
// Status, cookies and redirects pass through, except a cookie that would replace
// the portal's own session. `requestHeaders` are the headers sent to the app
// (by default the browser's own). Never throws: an app that is down or does not
// start answering in time gets a plain "not available" page. If an app fails
// after it has started answering, only that page's stream breaks.
export async function forwardPage(
  request,
  target,
  { fetchImpl = fetch, log = console.error, timeoutMs = 10000, requestHeaders = request.headers } = {},
) {
  const headers = withoutHopByHop(requestHeaders);
  headers.delete('host');
  headers.delete('accept-encoding'); // ask for plain text so the HTML can be edited
  headers.set('x-forwarded-host', request.headers.get('host') ?? '');
  // Always ask for the full page. The portal edits it (the menu tag differs per
  // portal build), so the app's "not modified" answer would leave the browser
  // on an old copy with an old menu.
  for (const name of CONDITIONAL_REQUEST_HEADERS) headers.delete(name);

  // The time limit covers waiting for the app to start answering, not the
  // whole download, so a slow but working page is never cut off halfway.
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(new DOMException('timed out', 'TimeoutError')), timeoutMs);
  let upstream;
  try {
    upstream = await fetchImpl(target, { method: 'GET', headers, redirect: 'manual', signal: abort.signal });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError';
    log(`Portal: ${target.origin} ${timedOut ? 'took too long to answer' : 'could not be reached'}:`, err?.message);
    return new Response(unavailablePage(timedOut, request.headers.get('cookie')), { status: timedOut ? 504 : 502, headers: htmlHeaders() });
  } finally {
    clearTimeout(timer);
  }

  const out = withoutHopByHop(upstream.headers);
  out.delete('content-length');
  out.delete('content-encoding');
  const cookies = out.getSetCookie();
  out.delete('set-cookie');
  for (const cookie of cookies) if (cookie.split('=')[0].trim() !== SESSION_COOKIE) out.append('set-cookie', cookie);
  // Added next to any policy the app sets: browsers enforce both.
  out.append('content-security-policy', CSP);
  // Every page here was served after the portal's access check, so no shared
  // cache (a CDN or company proxy) may keep it, and the browser must check back
  // each time. The app's validators describe its own HTML, not the edited page.
  out.set('cache-control', 'private, no-cache');
  out.delete('etag');
  out.delete('last-modified');
  // A redirect to the app's internal address must point back through the portal.
  const location = out.get('location');
  if (location) {
    try {
      const url = new URL(location, target);
      if (url.origin === target.origin) out.set('location', `${url.pathname}${url.search}${url.hash}`);
    } catch {
      // Not a valid URL: pass it on unchanged and let the browser decide.
    }
  }

  // Only UTF-8 pages are edited (the default for Next.js). Re-encoding a page in
  // another charset as UTF-8 would garble it, so those pass through without the menu.
  const type = (out.get('content-type') ?? '').toLowerCase();
  const isHtml = type.includes('text/html') && (!type.includes('charset=') || /charset="?utf-?8"?(;|\s|$)/.test(type));
  const body =
    isHtml && upstream.body
      ? upstream.body
          .pipeThrough(new TextDecoderStream())
          .pipeThrough(injectBarStream())
          .pipeThrough(new TextEncoderStream())
      : upstream.body;
  return new Response(body, { status: upstream.status, headers: out });
}

function unavailablePage(timedOut, cookieHeader) {
  const why = timedOut ? 'It took too long to answer.' : 'It could not be reached.';
  return portalPage('App unavailable', "This app isn't available right now", `${why} The rest of the portal still works. Try again in a minute.`, cookieHeader);
}

// Headers for a portal-made HTML page.
export function htmlHeaders() {
  return { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': CSP };
}

const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// A small HTML page with the portal header and footer, in the theme and mode
// from the visitor's cookies. The text is escaped; the look is checked against
// the known themes and modes.
export function portalPage(title, heading, text, cookieHeader = '') {
  const { theme, mode } = lookFromCookieHeader(cookieHeader);
  return `<!doctype html><html lang="en" data-theme="${theme}" data-mode="${mode}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><link rel="stylesheet" href="/portal-theme.css"><style>html{color-scheme:var(--scheme);background:var(--c-canvas)}body{margin:0;background:var(--c-canvas);color:var(--c-ink)}h1{font-weight:var(--t-display-weight);color:var(--c-heading)}</style>${BAR_TAG}</head>
<body><main style="font-family:system-ui;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>${escapeHtml(heading)}</h1><p>${escapeHtml(text)}</p>
</main></body></html>`;
}
