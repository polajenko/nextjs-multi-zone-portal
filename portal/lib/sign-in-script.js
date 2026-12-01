// A #fragment (like /support#T-101) never reaches the server, and a form post
// drops it. Browsers keep it across the redirect to /sign-in, so this script on
// the sign-in page adds it to each form's "next" field. The server checks the
// whole value again before redirecting, so a crafted fragment can't lead away.
//
// Sent to the browser as source text: no imports, no outside variables.
export function carryHash(document, hash) {
  if (!hash || hash === '#') return;
  for (const input of document.querySelectorAll('input[name="next"]')) {
    if (!input.value.includes('#')) input.value += hash;
  }
}

export const CARRY_HASH_SCRIPT = `(${carryHash.toString()})(document, location.hash);`;
