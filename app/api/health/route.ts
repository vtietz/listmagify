/**
 * Liveness probe for container health checks. Unauthenticated and free of
 * external calls, so it reports only whether the web server is serving requests.
 */
export const dynamic = 'force-dynamic';

export function GET(): Response {
  return Response.json({ status: 'ok' }, { headers: { 'Cache-Control': 'no-store' } });
}
