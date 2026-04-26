'use strict';

const https = require('https');
const { execFile, spawn } = require('child_process');
const { promisify } = require('util');

const execAsync = promisify(execFile);

// ── Client credentials token (in-memory, auto-refreshes) ─────────────────────

let _token = null;
let _tokenExpiresAt = 0;

async function getToken() {
  if (_token && Date.now() < _tokenExpiresAt) return _token;

  const clientId = process.env.SPOTIFY_CLIENT_ID;
  const clientSecret = process.env.SPOTIFY_CLIENT_SECRET;
  if (!clientId || !clientSecret) {
    throw new Error('SPOTIFY_CLIENT_ID and SPOTIFY_CLIENT_SECRET must be set in .env');
  }

  const body = 'grant_type=client_credentials';
  const auth = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');

  const raw = await httpsRequest('POST', 'accounts.spotify.com', '/api/token', body, {
    'Authorization': `Basic ${auth}`,
    'Content-Type': 'application/x-www-form-urlencoded',
    'Content-Length': Buffer.byteLength(body),
  });

  const json = JSON.parse(raw);
  if (!json.access_token) throw new Error(`Spotify token error: ${raw}`);

  _token = json.access_token;
  _tokenExpiresAt = Date.now() + (json.expires_in - 60) * 1000;
  return _token;
}

// ── Generic HTTPS helper ──────────────────────────────────────────────────────

function httpsRequest(method, hostname, path, body, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.setTimeout(10_000, () => req.destroy(new Error('Spotify API timed out')));
    if (body) req.write(body);
    req.end();
  });
}

async function spotifyGet(endpoint) {
  const token = await getToken();
  const raw = await httpsRequest('GET', 'api.spotify.com', endpoint, null, {
    'Authorization': `Bearer ${token}`,
  });
  return JSON.parse(raw);
}

// ── spotify_play ──────────────────────────────────────────────────────────────

const spotifyPlayDefinition = {
  name: 'spotify_play',
  description:
    'Search Spotify for a song and play it in the Spotify desktop app. ' +
    'Use for requests like "play <song> on Spotify" or "play <artist> - <song>".',
  input_schema: {
    type: 'object',
    properties: {
      query: {
        type: 'string',
        description: 'Song name, artist + song, or any Spotify search query',
      },
    },
    required: ['query'],
  },
};
spotifyPlayDefinition._tier = 'tier1';

async function spotifyPlayHandler({ query }) {
  const encoded = encodeURIComponent(query);
  const data = await spotifyGet(`/v1/search?q=${encoded}&type=track&limit=1`);

  const track = data?.tracks?.items?.[0];
  if (!track) {
    return { success: false, note: `No track found for: "${query}"` };
  }

  const uri = track.uri;
  const name = track.name;
  const artist = track.artists.map(a => a.name).join(', ');

  // If Spotify is already running, hand the URI to it via playerctl (MPRIS)
  // Otherwise launch the Spotify binary with --uri
  try {
    await execAsync('playerctl', ['--player=spotify', 'open', uri], { timeout: 5000 });
  } catch {
    // Spotify not running — launch it with the track URI
    spawn('spotify', [`--uri=${uri}`], { detached: true, stdio: 'ignore' }).unref();
  }

  return {
    success: true,
    playing: `${name} — ${artist}`,
    uri,
    album: track.album.name,
  };
}

// ── spotify_control ───────────────────────────────────────────────────────────

const spotifyControlDefinition = {
  name: 'spotify_control',
  description:
    'Control Spotify playback: pause, resume, next track, previous track, or stop.',
  input_schema: {
    type: 'object',
    properties: {
      action: {
        type: 'string',
        enum: ['pause', 'resume', 'next', 'prev', 'stop'],
        description: 'Playback action to perform',
      },
    },
    required: ['action'],
  },
};
spotifyControlDefinition._tier = 'tier1';

const PLAYERCTL_ACTION = {
  pause:  ['pause'],
  resume: ['play'],
  next:   ['next'],
  prev:   ['previous'],
  stop:   ['stop'],
};

async function spotifyControlHandler({ action }) {
  const args = PLAYERCTL_ACTION[action];
  if (!args) throw new Error(`Unknown action: ${action}`);

  try {
    await execAsync('playerctl', ['--player=spotify', ...args], { timeout: 5000 });
    return { success: true, action };
  } catch (err) {
    // Spotify might not be open yet
    return { success: false, note: `playerctl error: ${err.message}. Is Spotify running?` };
  }
}

// ── spotify_search ────────────────────────────────────────────────────────────

const spotifySearchDefinition = {
  name: 'spotify_search',
  description:
    'Search Spotify and return the top matching tracks without playing them. ' +
    'Use when the user wants to find songs or browse results before playing.',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
      limit: { type: 'number', description: 'Number of results (default 5, max 10)' },
    },
    required: ['query'],
  },
};
spotifySearchDefinition._tier = 'tier1';

async function spotifySearchHandler({ query, limit = 5 }) {
  const n = Math.min(limit, 10);
  const encoded = encodeURIComponent(query);
  const data = await spotifyGet(`/v1/search?q=${encoded}&type=track&limit=${n}`);

  const tracks = (data?.tracks?.items || []).map(t => ({
    name: t.name,
    artist: t.artists.map(a => a.name).join(', '),
    album: t.album.name,
    uri: t.uri,
  }));

  return { query, results: tracks };
}

module.exports = {
  definitions: [spotifyPlayDefinition, spotifyControlDefinition, spotifySearchDefinition],
  handlers: {
    spotify_play: spotifyPlayHandler,
    spotify_control: spotifyControlHandler,
    spotify_search: spotifySearchHandler,
  },
  tiers: {
    spotify_play: 'tier1',
    spotify_control: 'tier1',
    spotify_search: 'tier1',
  },
};
