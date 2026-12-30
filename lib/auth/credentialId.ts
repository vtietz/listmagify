import { createHash } from 'crypto';
import type { ProviderJwtToken } from '@/lib/auth/tokenRefresh';

const SHARED_CREDENTIAL_ID = 'shared';

/**
 * Identifies the API key behind a token without revealing it. Unlike the access token
 * it survives token refreshes and is the same for everyone using the shared key.
 * Undefined when the token belongs to an own key we have no client ID for.
 */
export function getCredentialId(token: Pick<ProviderJwtToken, 'isByok' | 'byok'>): string | undefined {
  const ownClientId = token.byok?.clientId?.trim();
  if (ownClientId) {
    return `own-${createHash('sha256').update(ownClientId).digest('base64url').slice(0, 16)}`;
  }

  return token.isByok ? undefined : SHARED_CREDENTIAL_ID;
}
