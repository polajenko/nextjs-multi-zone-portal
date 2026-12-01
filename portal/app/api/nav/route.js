import { loadApps, navFor } from '../../../lib/registry.js';

export const dynamic = 'force-dynamic';

export function GET() {
  return Response.json(navFor(loadApps()));
}
