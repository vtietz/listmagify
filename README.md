# Listmagify

Playlist magic for Spotify. Edit multiple playlists side-by-side with drag-and-drop, bulk operations, and real-time sync.

**🌐 Try it now: [listmagify.com](https://listmagify.com/)**

![Split Editor](public/screenshot-split-editor.png)

## Features

- **Multi-Panel Editor** – Work with multiple playlists simultaneously in split views
- **Import & Transfer** – Bulk-import playlists from one provider to another with automatic track matching via ISRC and search. Monitor per-playlist progress in real time
- **Drag & Drop** – Move or copy tracks between playlists with visual feedback
- **Bulk Operations** – Select and move/copy/delete multiple tracks at once
- **Smart Search** – Filter tracks instantly by title, artist, or album
- **Compare Mode** – Color-coded visualization showing track distribution across playlists (green = in all, red = unique, yellow = in some)
- **Mobile Optimized** – Fully responsive with touch-friendly controls. Install as PWA for native app experience on phones and tablets
- **Integrated Player** – Preview tracks without leaving the app
- **Last.fm Import** – Import tracks from your Last.fm listening history (loved tracks, top tracks, weekly charts)
- **ListenBrainz Import** – Import tracks from ListenBrainz listening history (recent listens, loved tracks, top tracks) – optional, no API key needed
- **Liked Songs Browser** – Access your entire library and copy favorites into playlists
- **Track Recommendations** – Get suggestions for your playlists
- **Flexible Sorting** – Sort by position, title, artist, album, duration, or date added
- **Save Sort as Order** – Apply any sort and save it permanently as the new playlist order
- **Playlist Privacy** – Set playlists to public or private from the edit dialog
- **Insert at Markers** – Mark multiple positions across playlists and insert tracks at all marked locations simultaneously
- **Compact Mode** – Dense view to see more tracks on screen
- **Scroll Text** – Auto-scroll overflowing track labels horizontally for better readability. Pause on hover to click links

**Note**: The Spotify API does not support playlist folders. All playlists are displayed in a flat list view.

## Mobile Installation

Listmagify can be installed on your mobile device for a native-like experience:

**iOS (Safari)**:
1. Open the site in Safari
2. Tap the Share button (square with arrow)
3. Scroll down and tap "Add to Home Screen"
4. Tap "Add" to confirm

**Android (Chrome)**:
1. Open the site in Chrome
2. Tap the menu (three dots)
3. Tap "Add to Home Screen" or "Install App"
4. Tap "Install" to confirm

Once installed, the app will:
- Launch in standalone mode (no browser UI)
- Have its own icon on your home screen
- Work offline for previously loaded content
- Provide a native app-like experience

## Production Setup (listmagify.com)

### Option 1: Using Pre-built Images (Recommended)

Images are automatically built and pushed to GitHub Container Registry on every commit to `main`.

1. **Configure Environment Variables**:
   ```env
   NEXTAUTH_URL=https://listmagify.com
   NEXTAUTH_SECRET=your_generated_secret_here
   MUSIC_PROVIDERS=spotify
   SPOTIFY_CLIENT_ID=your_client_id
   SPOTIFY_CLIENT_SECRET=your_client_secret
   # Optional when enabling TIDAL: MUSIC_PROVIDERS=spotify,tidal
   TIDAL_CLIENT_ID=your_tidal_client_id
   TIDAL_CLIENT_SECRET=your_tidal_client_secret
   ```

2. **Update Spotify Dashboard**:
   - Add Redirect URI: `https://listmagify.com/api/auth/callback/spotify`
   - If TIDAL is enabled, add Redirect URI: `https://listmagify.com/api/auth/callback/tidal`

3. **Pull and Run**:
   ```bash
   # Pull the latest pre-built image
   ./run.sh prod-pull

   # Start the container
   ./run.sh prod-up
   ```

   To use a specific version:
   ```bash
   IMAGE=ghcr.io/vtietz/listmagify:main-abc123 ./run.sh prod-up
   ```

4. **Update to Latest**:
   ```bash
   ./run.sh prod-pull && ./run.sh prod-up
   ```

### Option 2: Build Locally

If you need to build with custom modifications:

1. **Configure Environment Variables** (same as above)

2. **Build & Run**:
   ```bash
   # Build the production image
   ./run.sh prod-build

   # Start the container
   ./run.sh prod-up
   ```

3. **Update Workflow**:
   ```bash
   ./run.sh prod-update [--no-cache]
   ```

### GitHub Actions Setup

The repository includes a GitHub Actions workflow that automatically:
- Builds the production Docker image
- Pushes to GitHub Container Registry (ghcr.io)
- Creates tags for each commit and `latest` for main branch

To enable:
1. Go to Settings → Actions → General
2. Under "Workflow permissions", select "Read and write permissions"
3. Save changes

Images will be available at: `ghcr.io/vtietz/listmagify:latest`

### Transparent remote debugging (macOS/Linux)

`./run.sh remote` runs one visible SSH command from your host using your local
SSH agent. See [.claude/skills/remote-debug/README.md](.claude/skills/remote-debug/README.md) for setup,
usage, and security caveats.

## Quick Start (Local)

> **Note:** All commands below use `./run.sh` (Linux/macOS). Windows users can use `run.bat` with identical commands (e.g., `run.bat up` instead of `./run.sh up`).

1. **Set up environment**:
   ```bash
   ./run.sh init-env
   ```

2. **Add provider credentials** to `.env`:
   ```
   MUSIC_PROVIDERS=spotify
   SPOTIFY_CLIENT_ID=your_client_id
   SPOTIFY_CLIENT_SECRET=your_client_secret
   NEXTAUTH_SECRET=your_random_secret
   # Optional when enabling TIDAL:
   # MUSIC_PROVIDERS=spotify,tidal
   # TIDAL_CLIENT_ID=your_tidal_client_id
   # TIDAL_CLIENT_SECRET=your_tidal_client_secret
   ```

3. **Configure OAuth** in [Spotify Developer Dashboard](https://developer.spotify.com/dashboard):
   - Redirect URI: `http://127.0.0.1:3000/api/auth/callback/spotify`
   - If TIDAL is enabled, configure callback URI in TIDAL developer settings:
     `http://127.0.0.1:3000/api/auth/callback/tidal`

4. **Run**:
   ```bash
   ./run.sh install
   ./run.sh up
   ```

5. Open [http://127.0.0.1:3000](http://127.0.0.1:3000)

## Development

All commands run inside Docker:

| Task | Command |
|------|----------|
| Install dependencies | `./run.sh install` |
| Start dev server | `./run.sh up` |
| Stop dev server | `./run.sh down` |
| Run unit tests | `./run.sh test` |
| Run code quality checks (changed files) | `./run.sh quality` |
| Run full quality gate (all files) | `./run.sh quality --all` |
| Run test in watch mode | `./run.sh test -- --watch` |
| Start local production preview | `./run.sh preview-up [--no-cache]` |
| Stop local production preview | `./run.sh preview-down` |
| Add package | `./run.sh exec pnpm add <pkg>` |
| Run arbitrary command | `./run.sh exec <cmd>` |
| Run docker compose cmd | `./run.sh compose <cmd>` |

### E2E Test Architecture (Mock-Only)

E2E tests are designed to run against the local Spotify mock service, never the real Spotify API:

- `web-test` runs with `E2E_MODE=1` and `SPOTIFY_BASE_URL=http://spotify-mock:8080/v1`
- API auth checks are bypassed with a deterministic E2E session in `E2E_MODE`
- Provider transport blocks real Spotify hosts in `E2E_MODE` to fail fast on misconfiguration
- Unit tests also block direct calls to `api.spotify.com` and `accounts.spotify.com`

Recommended E2E flow:

```bash
./run.sh exec pnpm test:stack:up
./run.sh exec pnpm test:e2e
./run.sh exec pnpm test:stack:down
```

### Spotify Integration Boundaries

Spotify API and token handling are now split into explicit layers to reduce route complexity:

- `lib/auth/tokenManager.ts`: session/token lifecycle policy (refresh window, single-flight session reacquire)
- `lib/music-provider/spotify/http.ts`: Spotify transport adapter (auth headers, rate-limit retry, one retry on 401)
- `lib/music-provider/spotify/provider.ts`: Spotify provider implementation and orchestration
- `lib/music-provider/types.ts`: provider contract boundary for future multi-provider support
- `lib/music-provider/index.ts`: provider resolver entry point used by route handlers and services

Routes should depend on the provider boundary and avoid embedding Spotify auth/transport details directly.

## Production Deployment

Build and run the production image:

```bash
./run.sh prod-build
./run.sh prod-up
```

The production setup includes:
- Optimized Next.js production build
- Persistent metrics database volume
- No test/mock services
- Automatic container restart

### Production Management Commands

| Task | Command |
|------|----------|
| Build production image | `./run.sh prod-build` |
| Start preview locally | `./run.sh preview-up [--no-cache]` |
| Stop preview locally | `./run.sh preview-down` |
| Start production | `./run.sh prod-up` |
| Stop production | `./run.sh prod-down` |
| View production logs | `./run.sh prod-logs -f` |
| Update (git pull + rebuild) | `./run.sh prod-update [--no-cache]` |
| Cleanup artifacts | `./run.sh prod-clean` |
| Cleanup + volumes | `./run.sh prod-clean --volumes` |

### Cleanup Docker Artifacts

Remove Docker images, containers, and build cache for this app:

```bash
./run.sh prod-clean

# Also remove volumes (deletes database)
./run.sh prod-clean --volumes
```

This cleans up:
- Stopped containers (development and production)
- Docker images (`sbs-web:prod`, `sbs-web:dev`)
- Build cache
- Volumes (when `--volumes` flag is used)

### Server-Specific Configuration (nginx-proxy, Let's Encrypt, etc.)

For production deployments requiring custom networks, SSL certificates, or reverse proxy integration:

1. **Copy the example override file:**
   ```bash
   cp docker/docker-compose.prod.override.example.yml docker/docker-compose.prod.override.yml
   ```

2. **Edit `docker/docker-compose.prod.override.yml` with your server-specific settings:**
   - Custom networks (e.g., `nginx-proxy`)
   - Let's Encrypt environment variables
   - Domain names and SSL configuration
   - Traefik labels (if applicable)

3. **Deploy using both files:**
   ```bash
   # Option 1: Explicit file list
   docker compose -f docker/docker-compose.prod.yml -f docker/docker-compose.prod.override.yml up -d
   
   # Option 2: Set COMPOSE_FILE environment variable
   export COMPOSE_FILE=docker/docker-compose.prod.yml:docker/docker-compose.prod.override.yml
   docker compose up -d
   ```

**Note:** The override file is git-ignored, so it won't be overwritten when pulling updates from the repo.

### Image Optimizer Diagnostics

To debug intermittent `/_next/image` timeouts in production, request diagnostics are always enabled for this endpoint.

Each `/_next/image` request logs a structured `image_optimizer_request` entry with:
- `traceId` (also returned as `x-image-diag-id` response header)
- `url`, `w`, `q` query values
- Accept negotiation (`acceptsWebp`, `acceptsAvif`)
- User agent and host

Use production logs to correlate slow or failed image requests:

```bash
./run.sh prod-logs -f | grep image_optimizer_request
```

## Tech Stack

- Next.js 16, React 19, TypeScript
- TanStack Query, TanStack Virtual
- dnd-kit for drag-and-drop
- NextAuth.js for Spotify OAuth
- Tailwind CSS, shadcn/ui
- better-sqlite3 for metrics

## Bring Your Own Key (BYOK)

BYOK allows users to use their own Spotify API credentials for full control over their API access. When enabled, a "Use Your Own API Key" button appears on the landing page.

### Enable BYOK

```env
# .env
SPOTIFY_BYOK_ENABLED=true
```

### How It Works

1. User clicks "Use Your Own API Key" on the landing page
2. A dialog appears with step-by-step instructions to create a Spotify app
3. User enters their Client ID and Client Secret
4. Credentials are stored in the browser's localStorage
5. User clicks "Sign in with Your API Key" to authenticate
6. The server uses their credentials for OAuth and to refresh their access

### User Instructions

Users need Spotify Premium, and have to:
1. Go to the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard)
2. Create a new app with these settings:
   - **Redirect URI**: `http://127.0.0.1:3000/api/auth/byok/callback` (or your production URL)
   - **APIs**: Check "Web API"
3. Copy the Client ID and Client Secret into Listmagify

| Variable | Description | Default |
|----------|-------------|---------|
| `SPOTIFY_BYOK_ENABLED` | Enable/disable Spotify BYOK feature | `false` |

**Privacy Note:** Credentials are saved in the browser's localStorage. On sign-in they are sent to the server, which keeps them encrypted with the session (and in the token database, if `TOKEN_ENCRYPTION_KEY` is set) to refresh the user's access. They never appear in URLs.

## Access Requests (Optional)

Spotify's [Personal tier](https://developer.spotify.com/personal/documentation/web-api/concepts/access-tiers) (formerly Development Mode) limits an app to its owner and five approved users. While Listmagify uses it, the landing page can show a "Request Access" button that sends an email to the admin with approval instructions.

Note: Access Requests currently apply to Spotify only. TIDAL does not require this allowlist.

To enable email delivery, configure SMTP and `CONTACT_EMAIL` in your `.env`.

This feature is disabled by default. To enable it (UI + endpoint), set `ACCESS_REQUEST_ENABLED=true`.

| Variable | Description | Default |
|----------|-------------|---------|
| `ACCESS_REQUEST_ENABLED` | Show "Request Access" on landing and enable `POST /api/access-request` | `false` |

## Usage Analytics (Optional)

Listmagify includes privacy-first usage analytics, disabled by default. When enabled:

- **Privacy**: User IDs are SHA-256 hashed with a salt before storage
- **Local Storage**: All data stored in local SQLite database
- **Retention**: Raw events auto-deleted after 180 days
- **Access Control**: Stats dashboard restricted to allowlisted user IDs
- **Traffic Analytics**: Aggregated page visits, referrers, search queries, and countries (no individual logs)
- **Auth Insights**: Top Users table shows BYOK vs standard login counts per user

### Enable Metrics

```env
# .env
STATS_ENABLED=true
STATS_SALT=your-random-secret-salt
STATS_ALLOWED_USER_IDS=your-provider-user-id
```

| Variable | Description | Default |
|----------|-------------|---------|
| `STATS_ENABLED` | Enable/disable metrics | `false` |
| `STATS_DB_PATH` | SQLite database path | `development: /tmp/listmagify-metrics.db`<br>`production: ./data/metrics.db` |
| `STATS_SALT` | Salt for hashing user IDs | `default-salt-change-me` |
| `STATS_ALLOWED_USER_IDS` | Comma-separated provider user IDs (Spotify or TIDAL) for /stats access | (none) |
| `STATS_PROVIDER_DIMENSION` | Enable provider-scoped auth and top-users stats filters | `false` |

## Legal Pages (Imprint & Privacy)

For EU compliance, configure your contact information for the Imprint and Privacy Policy pages:

```env
# .env
CONTACT_NAME=John Doe
CONTACT_STREET=123 Main Street
CONTACT_POSTAL_CODE=12345
CONTACT_CITY=Berlin
CONTACT_COUNTRY=Germany
CONTACT_EMAIL=contact@example.com
```

| Variable | Description | Default |
|----------|-------------|---------|
| `CONTACT_NAME` | Your full legal name | `[Your Full Name]` |
| `CONTACT_STREET` | Street address | `[Street Address]` |
| `CONTACT_POSTAL_CODE` | Postal/ZIP code | `[Postal Code]` |
| `CONTACT_CITY` | City | `[City]` |
| `CONTACT_COUNTRY` | Country | `[Country]` |
| `CONTACT_EMAIL` | Contact email | `[your@email.com]` |

## Error Reporting (Optional)

Allow users to report errors they encounter directly from the app. When an error occurs (e.g., rate limits, API failures), users see a dialog with error details and can optionally send a report.

### Enable Error Reporting

```env
# .env
ERROR_REPORTING_ENABLED=true
CONTACT_EMAIL=your@email.com  # Required for error reports
```

| Variable | Description | Default |
|----------|-------------|---------|
| `ERROR_REPORTING_ENABLED` | Enable error reporting dialog | `false` |
| `CONTACT_EMAIL` | Email for receiving error reports | (required) |

### How It Works

1. When an error occurs, a toast notification appears
2. Click "View Details" to see error information and countdown timers (for rate limits)
3. Add an optional description of what you were doing
4. Click "Send Report" to submit the error report
5. Reports are logged to console (email sending can be configured separately)

**Note:** Error reporting requires `CONTACT_EMAIL` to be configured. Reports include error details, user description, and anonymous environment info (browser, screen size) but no personal data.

## Track Recommendations (Optional)

Listmagify includes a graph-based recommendation system that learns from your playlist organization. When enabled:

- **Local Learning**: Builds a track relationship graph from your playlist patterns
- **Local Graph**: Graph scoring stays local; track metadata and same-artist discovery use the selected music provider
- **Two Signals**: Combines sequential adjacency and co-occurrence patterns
- **Context-Aware**: Remembers dismissed recommendations per playlist
- **Same-Artist Fallback**: Fills gaps in graph results with tracks by the selected songs' artists, using cached metadata first and provider discovery when needed

### Enable Recommendations

```env
# .env
RECS_ENABLED=true
```

### How It Works

1. Select one to five tracks in the split editor
2. The recommendations panel appears in the Browse panel
3. Drag suggested tracks into your playlists

Playlist-graph matches appear first, followed by suggestions labeled **Same artist**.
These fallback suggestions are not genre or similar-artist discovery and do not
represent graph-confidence scores. Selected tracks, explicitly excluded tracks,
duplicates, and dismissed suggestions are filtered out. Results can still be empty
when no eligible tracks are available.

Cached track details keep recommendations usable when possible. Partial metadata
or discovery failures show a warning with a retry action; failures that prevent
all usable results surface as errors instead of a blank list.

For detailed documentation, see [docs/RECOMMENDATIONS.md](docs/RECOMMENDATIONS.md).

| Variable | Description | Default |
|----------|-------------|---------|
| `RECS_ENABLED` | Enable/disable recommendations | `false` |
| `RECS_DB_PATH` | SQLite database path | `./data/recs.db` |
| `RECS_CANONICAL_MODE` | Enable canonical track-id capture for cross-provider materialization | `false` |

When canonical mode rollout encounters a legacy rec DB (pre-canonical schema), Listmagify performs a one-time automatic backup and reset before running migrations.

## Background Sync Tuning (Optional)

Background sync runs in the `sync-worker` process. If provider rate limits appear under load, tune cadence and use global plus provider-specific concurrency caps.

```env
# .env
SYNC_SCHEDULER_ENABLED=true
SYNC_TICK_MS=60000
SYNC_MAX_CONCURRENT=3
SYNC_MAX_CONCURRENT_SPOTIFY=1
SYNC_MAX_CONCURRENT_TIDAL=2
SYNC_MAX_TASKS_PER_USER=100
SYNC_PREMIUM_MAX_TASKS_PER_USER=100
SYNC_PREMIUM_USER_IDS=spotify:premium-user-id,tidal:premium-user-id
SYNC_PREVIEW_WORKER_ENABLED=true
SYNC_PREVIEW_WORKER_TICK_MS=1000
SYNC_INTERVAL_OPTIONS=15m,30m,1h,6h,12h,24h
```

| Variable | Description | Default |
|----------|-------------|---------|
| `SYNC_SCHEDULER_ENABLED` | Enables background scheduler execution | `false` |
| `SYNC_TICK_MS` | Scheduler poll interval in milliseconds | `60000` |
| `SYNC_MAX_CONCURRENT` | Global max sync pairs executed in parallel | `2` |
| `SYNC_MAX_CONCURRENT_SPOTIFY` | Optional cap for pairs touching Spotify | unset (uses global cap only) |
| `SYNC_MAX_CONCURRENT_TIDAL` | Optional cap for pairs touching TIDAL | unset (uses global cap only) |
| `SYNC_MAX_TASKS_PER_USER` | Optional max saved sync tasks (sync pairs) per user | unset (no cap) |
| `SYNC_PREMIUM_MAX_TASKS_PER_USER` | Optional max saved sync tasks for allowlisted users; unset means unlimited, and a configured value cannot reduce the standard limit | unset (no cap) |
| `SYNC_PREMIUM_USER_IDS` | Comma-separated provider-prefixed IDs that receive the premium sync-task limit | (none) |
| `SYNC_PREVIEW_WORKER_ENABLED` | Enables background worker pickup for large sync-preview jobs | `true` |
| `SYNC_PREVIEW_WORKER_TICK_MS` | Poll interval for queued preview jobs in sync-worker | `1000` |
| `SYNC_INTERVAL_OPTIONS` | Comma-separated sync intervals shown in UI (`off` is always available) | `15m,30m,1h,6h,12h,24h` |

## Playlist Auto-Reload (Optional)

Automatically refresh open playlists at a set interval. Useful for collaborative playlists or when multiple users are editing the same playlist.

### Enable Auto-Reload

```env
# .env
PLAYLIST_POLL_INTERVAL_SECONDS=30
```

| Variable | Description | Default |
|----------|-------------|---------|
| `PLAYLIST_POLL_INTERVAL_SECONDS` | Reload interval in seconds | disabled |

**Note:** Liked Songs is excluded from auto-reload. Set to `0` or leave unset to disable.

## Last.fm Import (Optional)

Import tracks from your Last.fm listening history directly into Spotify playlists. Supports recent tracks, loved tracks, top tracks, and weekly charts.

> **Pro subscription required:** since 1 December 2026, Last.fm only answers read API calls when the **owner of the API key** has an active [Last.fm Pro](https://www.last.fm/pro) subscription. Without it, requests fail with error 33 ("Pro Required"); Listmagify then shows Last.fm as unavailable and hides the tab for an hour before retrying. Your users don't need Pro. See [ListenBrainz Import](#listenbrainz-import-optional) for a free alternative.

### Get a Last.fm API Key

1. Go to [Last.fm API Account](https://www.last.fm/api/account/create)
2. Sign in with your Last.fm account (or create one)
3. Fill in the application form:
   - **Application name**: e.g., "Listmagify Import"
   - **Application description**: e.g., "Personal playlist editor"
   - **Callback URL**: Leave blank (not needed for API key)
4. Submit and copy your **API Key** (not the shared secret)

### Enable Last.fm Import

```env
# .env
LASTFM_API_KEY=your_lastfm_api_key_here
LASTFM_IMPORT_ENABLED=true
```

| Variable | Description | Default |
|----------|-------------|---------|
| `LASTFM_API_KEY` | Your Last.fm API key | (required) |
| `LASTFM_IMPORT_ENABLED` | Enable/disable import feature | `false` |
| `LASTFM_USER_AGENT` | Custom User-Agent for API requests | `SpotifyPlaylistStudio/1.0` |

### How It Works

1. Open a playlist in the split editor
2. Click the radio icon (📻) in the panel toolbar
3. Enter any Last.fm username (public profiles only)
4. Select source: Recent, Loved, Top, or Weekly tracks
5. Enable "Auto-match to Spotify" for automatic track matching
6. Review matches and select tracks to add
7. Click "Add Selected" to import into your playlist

**Note:** Last.fm import only works with public Last.fm profiles. The feature automatically matches Last.fm tracks to Spotify using artist and track name similarity.

## ListenBrainz Import (Optional)

[ListenBrainz](https://listenbrainz.org) is a free, open listening-history service by the MetaBrainz Foundation. Listmagify can browse any public ListenBrainz profile by username, in its own **ListenBrainz** tab next to Last.fm. Supports recent listens, loved tracks, and top tracks (this/last week, month, quarter, half year, year, or all time).

**No API key is needed**: ListenBrainz reads public data without authentication. The feature is opt-in:

```env
# .env
LISTENBRAINZ_IMPORT_ENABLED=true
```

| Variable | Description | Default |
|----------|-------------|---------|
| `LISTENBRAINZ_IMPORT_ENABLED` | Set to `true` to show the ListenBrainz tab | `false` |
| `LISTENBRAINZ_TOKEN` | Optional user token; may raise rate limits. Copy it from [listenbrainz.org/settings](https://listenbrainz.org/settings/) | (none) |
| `LISTENBRAINZ_USER_AGENT` | User-Agent sent to ListenBrainz (they ask for app name and contact) | `Listmagify/1.0 ( <NEXTAUTH_URL> )` |
| `LISTENBRAINZ_API_BASE` | API root, e.g. for a mock server | `https://api.listenbrainz.org` |

### How It Works

1. Open the browse panel and select the **ListenBrainz** tab
2. Enter a ListenBrainz username
3. Choose Recent, Loved, or Top (with a period)
4. Drag tracks into a playlist or add them at insertion markers; matching to Spotify/TIDAL happens on drop

Recent listens stop after 1,000 entries, as ListenBrainz asks clients not to page through a user's entire history. Top tracks show a notice when ListenBrainz hasn't calculated statistics for a period yet.

**Tip for users:** connect Spotify in your [ListenBrainz settings](https://listenbrainz.org/settings/music-services/details/) to record listens automatically, and import your existing Last.fm history there to keep your past listening.

## License

MIT
