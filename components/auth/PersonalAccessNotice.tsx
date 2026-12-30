import { SpotifyPersonalAccessLink } from '@/components/auth/SpotifyPersonalAccessLink';

type PersonalAccessNoticeProps = {
  showRequestAccessHint?: boolean;
  showByokHint?: boolean;
};

/**
 * Notice explaining that the app uses Spotify's Personal tier.
 * Optionally includes hints about requesting access or using an own API key.
 */
export function PersonalAccessNotice({
  showRequestAccessHint = false,
  showByokHint = false,
}: PersonalAccessNoticeProps) {
  return (
    <div className="p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
      <p className="text-xs text-muted-foreground text-center">
        This app uses Spotify&apos;s <SpotifyPersonalAccessLink />, which is limited to five approved users.
        {showRequestAccessHint && " If you'd like to try it out, click \"Request Access\" above."}
        {showByokHint && " Alternatively, you can use your own Spotify API key to sign in without needing approval. This requires Spotify Premium."}
      </p>
    </div>
  );
}
