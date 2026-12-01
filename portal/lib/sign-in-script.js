// A #fragment (like /support#T-101) never reaches the server, and a form post
// drops it. Browsers keep it across the redirect to /sign-in, so this script on
// the sign-in page adds it to the form's "next" field as the form is sent. It
// runs at send time, not on load, because React sets the field's value again
// when the page hydrates. The server checks the whole value again before
// redirecting, so a crafted fragment can't lead away.
//
// Sent to the browser as source text: no imports, no outside variables.
export function carryHash(document, location) {
  document.addEventListener(
    'submit',
    (event) => {
      const input = event.target.querySelector('input[name="next"]');
      const hash = location.hash;
      if (input && hash && hash !== '#' && !input.value.includes('#')) input.value += hash;
    },
    true,
  );
}

export const CARRY_HASH_SCRIPT = `(${carryHash.toString()})(document, location);`;
