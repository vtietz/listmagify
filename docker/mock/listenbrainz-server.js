/**
 * Mock ListenBrainz API server for E2E testing.
 *
 * Serves deterministic responses for the endpoints used by
 * lib/importers/listenbrainz/adapter.ts (same shapes as api.listenbrainz.org):
 * - GET /1/user/:user/listens?count=&max_ts=                  → { payload: {...} }
 * - GET /1/feedback/user/:user/get-feedback?score=1&count=&offset=&metadata=true
 *                                                              → { feedback, count, total_count, offset }
 * - GET /1/stats/user/:user/recordings?count=&offset=&range=  → { payload: {...} } or 204
 *
 * Fixture users:
 * - e2e-listener: 60 listens (two pages of 50), 3 loved tracks, top tracks for
 *   every range except `week`, which answers 204 (stats not calculated yet).
 * - e2e-other:    3 listens, no loved tracks, no stats (204).
 * Any other user answers 404 like the real API.
 *
 * Tracks named "Test Track N" / "Test Artist N" exist in the Spotify mock
 * catalog (docker/mock/server.js /v1/search), so drop-time matching succeeds.
 */

const express = require('express');

const app = express();
const PORT = 8083;

app.use((req, res, next) => {
  console.debug(`[mock-listenbrainz] ${req.method} ${req.originalUrl}`);
  next();
});

// ---------------------------------------------------------------------------
// Fixture data
// ---------------------------------------------------------------------------

const NEWEST_LISTEN_TS = 1_735_689_600; // 2025-01-01T00:00:00Z
const LISTEN_INTERVAL_S = 600;

function mbid(seed) {
  const hex = seed.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
}

function metadata({ artist, track, release, recordingMbid }) {
  return {
    artist_name: artist,
    track_name: track,
    release_name: release,
    additional_info: {},
    ...(recordingMbid
      ? { mbid_mapping: { recording_mbid: recordingMbid, artist_mbids: [], release_mbid: null } }
      : {}),
  };
}

/** Listens newest first. Index 0 and 1 match Spotify mock tracks; the last one only appears on page 2. */
function buildListenerListens() {
  const listens = [];
  for (let i = 0; i < 60; i++) {
    let meta;
    if (i === 0) {
      meta = { artist: 'Test Artist 6', track: 'Test Track 6', release: 'Test Album 6' };
    } else if (i === 1) {
      meta = { artist: 'Test Artist 7', track: 'Test Track 7', release: 'Test Album 7' };
    } else {
      const n = String(i + 1).padStart(2, '0');
      meta = { artist: 'History Artist', track: `Recent Listen ${n}`, release: 'History Album' };
    }
    listens.push({
      listened_at: NEWEST_LISTEN_TS - i * LISTEN_INTERVAL_S,
      inserted_at: NEWEST_LISTEN_TS - i * LISTEN_INTERVAL_S + 5,
      recording_msid: `msid-listener-${i + 1}`,
      user_name: 'e2e-listener',
      track_metadata: metadata({ ...meta, recordingMbid: mbid(1000 + i) }),
    });
  }
  return listens;
}

function buildOtherListens() {
  return ['Other Listen A', 'Other Listen B', 'Other Listen C'].map((track, i) => ({
    listened_at: NEWEST_LISTEN_TS - 86_400 - i * LISTEN_INTERVAL_S,
    inserted_at: NEWEST_LISTEN_TS - 86_400 - i * LISTEN_INTERVAL_S + 5,
    recording_msid: `msid-other-${i + 1}`,
    user_name: 'e2e-other',
    track_metadata: metadata({ artist: 'Other Artist', track, release: 'Other Album' }),
  }));
}

const LOVED = [
  { artist: 'Loved Artist', track: 'Loved Song One', release: 'Loved Album' },
  { artist: 'Loved Artist', track: 'Loved Song Two', release: 'Loved Album' },
  { artist: 'Test Artist 8', track: 'Test Track 8', release: 'Test Album 8' },
].map((meta, i) => ({
  created: NEWEST_LISTEN_TS - i * 86_400,
  recording_mbid: mbid(2000 + i),
  recording_msid: null,
  score: 1,
  user_id: 'e2e-listener',
  track_metadata: metadata({ ...meta, recordingMbid: mbid(2000 + i) }),
}));

const TOP_RECORDINGS = [
  { artist: 'Top Artist', track: 'Top Song Alpha', release: 'Top Album', count: 120 },
  { artist: 'Top Artist', track: 'Top Song Beta', release: 'Top Album', count: 85 },
  { artist: 'Test Artist 3', track: 'Test Track 3', release: 'Test Album 3', count: 42 },
].map((entry, i) => ({
  artist_name: entry.artist,
  track_name: entry.track,
  release_name: entry.release,
  listen_count: entry.count,
  recording_mbid: mbid(3000 + i),
  release_mbid: null,
  artist_mbids: [],
  recording_msid: null,
}));

const USERS = {
  'e2e-listener': {
    listens: buildListenerListens(),
    loved: LOVED,
    top: TOP_RECORDINGS,
    /** Ranges for which statistics are not calculated yet (answer 204). */
    pendingRanges: new Set(['week']),
  },
  'e2e-other': {
    listens: buildOtherListens(),
    loved: [],
    top: null,
    pendingRanges: new Set(),
  },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function intParam(value, fallback, max) {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return fallback;
  return max === undefined ? parsed : Math.min(parsed, max);
}

/** Resolves the fixture user (case-insensitive) or answers 404 like the real API. */
function findUser(req, res) {
  const name = String(req.params.user ?? '');
  const user = USERS[name.toLowerCase()];
  if (!user) {
    res.status(404).json({ code: 404, error: `Cannot find user: ${name}` });
    return null;
  }
  return user;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------

app.get('/1/user/:user/listens', (req, res) => {
  const user = findUser(req, res);
  if (!user) return;

  const count = intParam(req.query.count, 25, 1000);
  const maxTs = req.query.max_ts !== undefined ? intParam(req.query.max_ts, undefined) : undefined;
  const all = user.listens;
  const eligible = maxTs === undefined ? all : all.filter((listen) => listen.listened_at < maxTs);
  const listens = eligible.slice(0, count);

  res.json({
    payload: {
      count: listens.length,
      listens,
      latest_listen_ts: all[0]?.listened_at ?? 0,
      oldest_listen_ts: all[all.length - 1]?.listened_at ?? 0,
      user_id: req.params.user,
    },
  });
});

app.get('/1/feedback/user/:user/get-feedback', (req, res) => {
  const user = findUser(req, res);
  if (!user) return;

  const count = intParam(req.query.count, 100, 1000);
  const offset = intParam(req.query.offset, 0);
  const includeMetadata = String(req.query.metadata) === 'true';
  const feedback = user.loved
    .slice(offset, offset + count)
    .map((item) => (includeMetadata ? item : { ...item, track_metadata: null }));

  res.json({
    feedback,
    count: feedback.length,
    total_count: user.loved.length,
    offset,
  });
});

app.get('/1/stats/user/:user/recordings', (req, res) => {
  const user = findUser(req, res);
  if (!user) return;

  const range = String(req.query.range ?? 'all_time');
  if (!user.top || user.pendingRanges.has(range)) {
    res.status(204).send();
    return;
  }

  const count = intParam(req.query.count, 25, 1000);
  const offset = intParam(req.query.offset, 0);
  const recordings = user.top.slice(offset, offset + count);

  res.json({
    payload: {
      recordings,
      count: recordings.length,
      total_recording_count: user.top.length,
      offset,
      range,
      from_ts: NEWEST_LISTEN_TS - 365 * 86_400,
      to_ts: NEWEST_LISTEN_TS,
      last_updated: NEWEST_LISTEN_TS,
      user_id: req.params.user,
    },
  });
});

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'listenbrainz-mock' });
});

app.use((req, res) => {
  res.status(404).json({ code: 404, error: `Mock endpoint not found: ${req.method} ${req.path}` });
});

app.listen(PORT, '0.0.0.0', () => {
  console.debug(`[mock-listenbrainz] Mock ListenBrainz API listening on http://0.0.0.0:${PORT}`);
});
