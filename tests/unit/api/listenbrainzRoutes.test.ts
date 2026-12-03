import type { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { routeErrors } from '@/lib/errors';

vi.mock('@/app/api/_shared/guard', () => ({
  assertAuthenticated: vi.fn(async () => ({ user: { id: 'u1' } })),
}));

vi.mock('@/lib/services/listenbrainzService', () => ({
  getListenBrainzHistory: vi.fn(),
}));

import { assertAuthenticated } from '@/app/api/_shared/guard';
import { getListenBrainzHistory } from '@/lib/services/listenbrainzService';
import { listenbrainzErrorResponse } from '@/app/api/listenbrainz/_shared/errorResponse';
import { GET as getRecent } from '@/app/api/listenbrainz/recent/route';
import { GET as getTop } from '@/app/api/listenbrainz/top/route';
import { GET as getStatus } from '@/app/api/listenbrainz/status/route';

const history = vi.mocked(getListenBrainzHistory);

function makeRequest(path: string): NextRequest {
  const url = new URL(`http://localhost${path}`);
  return { url: url.toString(), nextUrl: url, headers: new Headers() } as unknown as NextRequest;
}

beforeEach(() => {
  history.mockReset();
  vi.mocked(assertAuthenticated).mockClear();
  process.env.LISTENBRAINZ_IMPORT_ENABLED = 'true';
});

describe('ListenBrainz routes', () => {
  it('returns tracks with enabled: true', async () => {
    history.mockResolvedValue({
      tracks: [{ artistName: 'A', trackName: 'T' }],
      pagination: { page: 1, perPage: 50, nextCursor: '10' },
      source: 'listenbrainz-recent',
    });

    const response = await getRecent(makeRequest('/api/listenbrainz/recent?user=a'));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ enabled: true, pagination: { nextCursor: '10' } });
    expect(history).toHaveBeenCalledWith('recent', expect.any(URLSearchParams));
  });

  it('returns 503 with enabled: false when disabled', async () => {
    history.mockRejectedValue(routeErrors.featureDisabled('ListenBrainz import is not enabled'));
    const response = await getTop(makeRequest('/api/listenbrainz/top?user=a'));
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toEqual({
      error: 'ListenBrainz import is not enabled',
      enabled: false,
      retryable: false,
    });
  });

  it('answers a missing session with the standard auth error', async () => {
    vi.mocked(assertAuthenticated).mockRejectedValueOnce(routeErrors.unauthorized('no_session'));
    const response = await getRecent(makeRequest('/api/listenbrainz/recent?user=a'));
    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({ authError: true, message: 'no_session' });
    expect(history).not.toHaveBeenCalled();
  });

  it('reports status without auth', async () => {
    const enabled = await getStatus();
    await expect(enabled.json()).resolves.toEqual({ enabled: true });
    delete process.env.LISTENBRAINZ_IMPORT_ENABLED;
    const disabled = await getStatus();
    await expect(disabled.json()).resolves.toEqual({ enabled: false });
    expect(assertAuthenticated).not.toHaveBeenCalled();
  });
});

describe('listenbrainzErrorResponse', () => {
  const request = makeRequest('/api/listenbrainz/recent?user=nobody');

  it('passes 404 through with the message', async () => {
    const response = listenbrainzErrorResponse(routeErrors.notFound('ListenBrainz user not found. Check the username spelling.'), request);
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toEqual({
      error: 'ListenBrainz user not found. Check the username spelling.',
      retryable: false,
    });
  });

  it('marks 429 as retryable', async () => {
    const response = listenbrainzErrorResponse(routeErrors.rateLimit('Rate limit exceeded.'), request);
    expect(response.status).toBe(429);
    await expect(response.json()).resolves.toMatchObject({ retryable: true });
  });

  it('returns 500 for upstream failures and unknown errors', async () => {
    expect(listenbrainzErrorResponse(routeErrors.upstreamFailure('boom'), request).status).toBe(500);
    expect(listenbrainzErrorResponse(new Error('socket hang up'), request).status).toBe(500);
  });
});
