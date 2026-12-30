import type { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { RateLimitError } from '@/lib/spotify/rateLimit';

const provider = vi.hoisted(() => ({ getPlaybackState: vi.fn() }));

vi.mock('@/app/api/_shared/provider', () => ({
  resolveMusicProviderFromRequest: () => ({ providerId: 'spotify', provider }),
}));

import { GET } from '@/app/api/player/state/route';

it('reports a used-up quota with its reset time', async () => {
  provider.getPlaybackState.mockRejectedValue(new RateLimitError(1_800_000, '/me/player', { isQuotaExceeded: true }));

  const response = await GET(new Request('http://localhost/api/player/state') as unknown as NextRequest);

  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('1800');
  await expect(response.json()).resolves.toMatchObject({
    provider: 'spotify',
    code: 'rate_limited',
    retryAfterMs: 1_800_000,
    quotaExceeded: true,
  });
});
