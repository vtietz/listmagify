import { SpotifyPersonalAccessLink } from '@/components/auth/SpotifyPersonalAccessLink';

const SPOTIFY_TERMS_URL = 'https://developer.spotify.com/terms';
const REPOSITORY_URL = 'https://github.com/vtietz/listmagify';
const LINK_CLASS = 'underline underline-offset-2 hover:text-foreground transition-colors';

type PersonalAccessNoticeProps = {
  showRequestAccessHint?: boolean;
  /** Whether users can sign in with their own Spotify API key; null while unknown. */
  byokEnabled?: boolean | null;
};

/**
 * Notice explaining that the app uses Spotify's Personal tier.
 * Optionally includes hints about requesting access, using an own API key, or self-hosting.
 */
export function PersonalAccessNotice({
  showRequestAccessHint = false,
  byokEnabled = null,
}: PersonalAccessNoticeProps) {
  return (
    <div className="p-4 rounded-lg bg-yellow-500/10 border border-yellow-500/30">
      <p className="text-xs text-muted-foreground text-center">
        This app uses Spotify&apos;s <SpotifyPersonalAccessLink />, which is limited to five approved users.
        {showRequestAccessHint && " If you'd like to try it out, click \"Request Access\" above."}
        {byokEnabled === true && " Alternatively, you can use your own Spotify API key to sign in without needing approval. This requires Spotify Premium."}
      </p>
      {byokEnabled === false && (
        <p className="mt-2 text-xs text-muted-foreground text-center">
          Signing in with your own Spotify API key isn&apos;t available here.{' '}
          <a href={SPOTIFY_TERMS_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            Spotify&apos;s Developer Terms
          </a>
          {' '}restrict sharing API credentials. To use your own key, you can{' '}
          <a href={REPOSITORY_URL} target="_blank" rel="noopener noreferrer" className={LINK_CLASS}>
            self-host Listmagify from GitHub
          </a>
          .
        </p>
      )}
    </div>
  );
}
