export const dynamic = 'force-dynamic';

// GET /api/health: "the portal process is up". For container and Kubernetes
// probes. It reads no session, no registry and no database, so it stays cheap
// and answers even while Mongo or a team app is down.
export function GET() {
  return Response.json({ ok: true }, { headers: { 'cache-control': 'no-store' } });
}
