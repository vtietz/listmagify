import type { NextRequest } from 'next/server';
import { expect, it, vi } from 'vitest';
import { RateLimitError } from '@/lib/spotify/rateLimit';

const provider = vi.hoisted(() => ({ getCurrentUser: vi.fn() }));

vi.mock('@/app/api/_shared/guard', () => ({ assertAuthenticated: vi.fn() }));
vi.mock('@/app/api/_shared/provider', () => ({
  getMusicProviderHintFromRequest: () => 'spotify',
  resolveMusicProviderFromRequest: () => ({ providerId: 'spotify', provider }),
}));

import { GET } from '@/app/api/me/route';

const getMe = () => GET(new Request('http://localhost/api/me?provider=spotify') as unknown as NextRequest);

it('returns the profile', async () => {
  provider.getCurrentUser.mockResolvedValue({ id: 'u1', displayName: 'User' });

  await expect((await getMe()).json()).resolves.toEqual({ id: 'u1', displayName: 'User' });
});

it('tells the client when a used-up quota resets', async () => {
  provider.getCurrentUser.mockRejectedValue(new RateLimitError(3_600_000, '/me', { isQuotaExceeded: true }));

  const response = await getMe();

  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('3600');
  await expect(response.json()).resolves.toMatchObject({
    provider: 'spotify', code: 'rate_limited', retryAfterMs: 3_600_000, quotaExceeded: true,
  });
});

it('keeps unexpected errors a server error', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  provider.getCurrentUser.mockRejectedValue(new Error('broken'));

  expect((await getMe()).status).toBe(500);
});
