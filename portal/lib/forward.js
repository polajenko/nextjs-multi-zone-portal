import { BAR_TAG } from './portal-bar.js';

// True for a browser loading a full page. Next.js client-side navigation and
// prefetches send an RSC header and get data, not HTML, so they pass straight through.
export function wantsFullPage(method, headers) {
  return method === 'GET' && (headers.get('accept') ?? '').includes('text/html') && !headers.has('rsc');
}

// Adds the portal bar script just before </head>. Pages without a head are left alone.
export function injectBar(html) {
  const at = html.indexOf('</head>');
  return at === -1 ? html : `${html.slice(0, at)}${BAR_TAG}${html.slice(at)}`;
}

// Fetches a full page from a team app and adds the portal bar on the way through.
// Everything the app sends (status, cookies, redirects) passes through unchanged.
// Never throws: an app that is down, hangs or breaks mid-answer gets a plain
// "not available" page, and the portal itself carries on.
export async function forwardPage(request, target, { fetchImpl = fetch, log = console.error, timeoutMs = 10000 } = {}) {
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('accept-encoding'); // ask for plain text so the HTML can be edited
  headers.set('x-forwarded-host', request.headers.get('host') ?? '');

  try {
    const upstream = await fetchImpl(target, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });

    const out = new Headers(upstream.headers);
    out.delete('content-length');
    out.delete('content-encoding');
    // A redirect to the app's internal address must point back through the portal.
    const location = out.get('location');
    if (location?.startsWith(target.origin)) out.set('location', location.slice(target.origin.length) || '/');

    const isHtml = (out.get('content-type') ?? '').includes('text/html');
    const body = isHtml ? injectBar(await upstream.text()) : upstream.body;
    return new Response(body, { status: upstream.status, headers: out });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError';
    log(`Portal: ${target.origin} ${timedOut ? 'took too long to answer' : 'could not be reached'}:`, err?.message);
    return new Response(unavailablePage(timedOut), {
      status: timedOut ? 504 : 502,
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  }
}

function unavailablePage(timedOut) {
  const why = timedOut ? 'It took too long to answer.' : 'It could not be reached.';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>App unavailable</title>${BAR_TAG}</head>
<body><main style="font-family:system-ui;max-width:40rem;margin:2rem auto;padding:0 1rem">
<h1>This app isn't available right now</h1><p>${why} The rest of the portal still works. Try again in a minute.</p>
</main></body></html>`;
}
