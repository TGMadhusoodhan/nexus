'use strict';

const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const platform = require('../lib/platform');

const execAsync = promisify(execFile);

// ── open_url ──────────────────────────────────────────────────────────────────

const openUrlDefinition = {
  name: 'open_url',
  description: 'Open a URL in Brave browser (or default browser). Use this to navigate to any website.',
  input_schema: {
    type: 'object',
    properties: {
      url: { type: 'string', description: 'Full URL to open (include https://)' },
      new_window: { type: 'boolean', description: 'Open in a new window instead of new tab (default false)' },
    },
    required: ['url'],
  },
};
openUrlDefinition._tier = 'tier1';

async function openUrlHandler({ url, new_window = false }) {
  platform.openUrl(url, new_window);
  return { success: true, url };
}

// ── youtube_play ──────────────────────────────────────────────────────────────

const youtubePlayDefinition = {
  name: 'youtube_play',
  description:
    'Search YouTube and play the top result using mpv + yt-dlp. ' +
    'Use this for requests like "play <song/video> on YouTube". ' +
    'Runs in the background — the video appears in an mpv window.',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query (song name, video title, artist, etc.)' },
      audio_only: {
        type: 'boolean',
        description: 'Play audio only without video window (good for music)',
      },
    },
    required: ['query'],
  },
};
youtubePlayDefinition._tier = 'tier1';

async function youtubePlayHandler({ query, audio_only = false }) {
  const ytdlUrl = `ytdl://ytsearch:${query}`;
  const args = ['--really-quiet', '--title', `NEXUS: ${query}`];
  if (audio_only) args.push('--no-video');
  args.push(ytdlUrl);

  const proc = spawn('mpv', args, {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0' },
  });
  proc.unref();

  return {
    success: true,
    query,
    playing: audio_only ? 'audio only' : 'video + audio',
    note: 'mpv launched in background — top YouTube result will start playing.',
  };
}

// ── app_launch ────────────────────────────────────────────────────────────────

const appLaunchDefinition = {
  name: 'app_launch',
  description: 'Launch a desktop application by name (e.g. "brave", "code", "telegram", "discord", "spotify").',
  input_schema: {
    type: 'object',
    properties: {
      app: { type: 'string', description: 'Application binary name or .desktop app name' },
      args: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional arguments to pass to the app',
      },
    },
    required: ['app'],
  },
};
appLaunchDefinition._tier = 'tier1';

async function appLaunchHandler({ app, args = [] }) {
  const proc = spawn(app, args, {
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, DISPLAY: process.env.DISPLAY || ':0' },
  });
  proc.unref();
  return { success: true, launched: app, args };
}

// ── media_stop ────────────────────────────────────────────────────────────────

const mediaStopDefinition = {
  name: 'media_stop',
  description: 'Stop any currently playing mpv media (YouTube, local files, etc.).',
  input_schema: { type: 'object', properties: {} },
};
mediaStopDefinition._tier = 'tier1';

async function mediaStopHandler() {
  try {
    await platform.killProcess('mpv');
    return { success: true, stopped: 'mpv' };
  } catch {
    return { success: false, note: 'No mpv process was running.' };
  }
}

// ── focus_window ──────────────────────────────────────────────────────────────

const focusWindowDefinition = {
  name: 'focus_window',
  description: 'Bring a window to the foreground in Hyprland by matching its title or class.',
  input_schema: {
    type: 'object',
    properties: {
      match: { type: 'string', description: 'Window title or class substring to match (case-insensitive)' },
    },
    required: ['match'],
  },
};
focusWindowDefinition._tier = 'tier1';

async function focusWindowHandler({ match }) {
  if (!platform.HAS_HYPRLAND) {
    return { error: 'focus_window is only available on Linux with Hyprland running.' };
  }
  const { stdout } = await execAsync('hyprctl', ['clients', '-j'], { timeout: 5000 });
  const clients = JSON.parse(stdout);
  const target = clients.find(
    c =>
      c.title?.toLowerCase().includes(match.toLowerCase()) ||
      c.class?.toLowerCase().includes(match.toLowerCase())
  );
  if (!target) return { success: false, note: `No window matching "${match}" found.` };
  await execAsync('hyprctl', ['dispatch', 'focuswindow', `address:${target.address}`], { timeout: 5000 });
  return { success: true, focused: target.title, class: target.class };
}

module.exports = {
  definitions: [
    openUrlDefinition,
    youtubePlayDefinition,
    appLaunchDefinition,
    mediaStopDefinition,
    focusWindowDefinition,
  ],
  handlers: {
    open_url: openUrlHandler,
    youtube_play: youtubePlayHandler,
    app_launch: appLaunchHandler,
    media_stop: mediaStopHandler,
    focus_window: focusWindowHandler,
  },
  tiers: {
    open_url: 'tier1',
    youtube_play: 'tier1',
    app_launch: 'tier1',
    media_stop: 'tier1',
    focus_window: 'tier1',
  },
};
