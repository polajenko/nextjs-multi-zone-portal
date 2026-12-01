// Loads a JSON list from this app's own API. Throws an Error with a message
// fit to show the user: the server's own message when it sent one, otherwise
// a plain description. Safe to import from browser code.
export async function fetchList(url, fetchImpl = fetch) {
  let res;
  try {
    res = await fetchImpl(url);
  } catch {
    throw new Error('Could not reach the server. Check your connection and try again.');
  }
  const body = await res.json().catch(() => null); // an error page may not be JSON
  if (!res.ok) {
    throw new Error(typeof body?.error === 'string' ? body.error : `The server answered with an error (HTTP ${res.status}).`);
  }
  if (!Array.isArray(body)) throw new Error('The server sent an answer this page does not understand.');
  return body;
}
