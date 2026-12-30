import type { MusicProviderId } from '@/lib/music-provider/types';

/**
 * Whether a playlist entry can be added back by URI. Local files and unavailable
 * entries cannot, so rewriting a playlist would lose them.
 */
export function isReAddableUri(uri: string | null, providerId: MusicProviderId): uri is string {
  return uri !== null && ['track', 'episode'].some((type) => uri.startsWith(`${providerId}:${type}:`));
}
