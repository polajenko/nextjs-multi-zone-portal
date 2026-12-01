// Runs a loader and turns the result into a JSON response. Any failure becomes a
// 503 with a plain message; the real error goes to the container log only.
export async function jsonOrError(load, log = console.error) {
  try {
    return Response.json(await load());
  } catch (err) {
    log('request failed:', err);
    return Response.json(
      { error: 'Could not reach the database. Try again in a moment.' },
      { status: 503 },
    );
  }
}
