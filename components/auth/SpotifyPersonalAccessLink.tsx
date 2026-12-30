const ACCESS_TIERS_URL = 'https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers';

/** Links to Spotify's explanation of the Personal tier (until December 2026: "Development Mode"). */
export function SpotifyPersonalAccessLink() {
  return (
    <a
      href={ACCESS_TIERS_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2 hover:text-foreground transition-colors"
    >
      Personal access
    </a>
  );
}
