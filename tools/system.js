'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const os = require('os');
const fs = require('fs');
const platform = require('../lib/platform');

const execAsync = promisify(execFile);
const SCREENSHOTS_DIR = path.join(os.homedir(), 'Screenshots');

// ── hyprctl ───────────────────────────────────────────────────────────────────

const hyprctlDefinition = {
  name: 'hyprctl',
  description: 'Dispatch a Hyprland action via hyprctl (e.g. workspace 2, movewindow l). Linux/Hyprland only.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', description: 'hyprctl dispatch action string' },
    },
    required: ['action'],
  },
};
hyprctlDefinition._tier = 'tier2';

async function hyprctlHandler({ action }) {
  if (!platform.HAS_HYPRLAND) {
    return { error: 'hyprctl is only available on Linux with Hyprland running.' };
  }
  const { stdout, stderr } = await execAsync('hyprctl', ['dispatch', ...action.split(' ')], { timeout: 5000 });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

// ── systemctl ─────────────────────────────────────────────────────────────────

const systemctlDefinition = {
  name: 'systemctl',
  description: 'Manage systemd services (Linux only). "status" is safe; start/stop/restart require confirmation.',
  input_schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['status', 'start', 'stop', 'restart'], description: 'systemctl action' },
      service: { type: 'string', description: 'Service name (e.g. bluetooth, NetworkManager)' },
    },
    required: ['action', 'service'],
  },
};
systemctlDefinition._tier = 'dynamic';

async function systemctlHandler({ action, service }) {
  if (!platform.IS_LINUX) {
    return { error: 'systemctl is only available on Linux.' };
  }
  const args = action === 'status'
    ? ['status', '--no-pager', service]
    : [action, service];
  const { stdout, stderr } = await execAsync('systemctl', args, { timeout: 10_000 });
  return { stdout: stdout.trim(), stderr: stderr.trim() };
}

// ── nvidia_smi ────────────────────────────────────────────────────────────────

const nvidiaSmiDefinition = {
  name: 'nvidia_smi',
  description: 'Query GPU name, temperature, utilisation, and VRAM usage.',
  input_schema: { type: 'object', properties: {} },
};
nvidiaSmiDefinition._tier = 'tier1';

async function nvidiaSmiHandler() {
  try {
    const { stdout } = await execAsync(
      'nvidia-smi',
      ['--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total', '--format=csv,noheader'],
      { timeout: 8000 }
    );
    const [name, temp, util, memUsed, memTotal] = stdout.trim().split(',').map(s => s.trim());
    return { name, temperature: `${temp}°C`, utilization: util, memory: `${memUsed} / ${memTotal}` };
  } catch (err) {
    return { error: `nvidia-smi failed: ${err.message}` };
  }
}

// ── clipboard_read ────────────────────────────────────────────────────────────

const clipboardReadDefinition = {
  name: 'clipboard_read',
  description: 'Read the current clipboard contents.',
  input_schema: { type: 'object', properties: {} },
};
clipboardReadDefinition._tier = 'tier1';

async function clipboardReadHandler() {
  const content = await platform.readClipboard();
  return { content };
}

// ── clipboard_write ───────────────────────────────────────────────────────────

const clipboardWriteDefinition = {
  name: 'clipboard_write',
  description: 'Write text to the clipboard.',
  input_schema: {
    type: 'object',
    properties: {
      text: { type: 'string', description: 'Text to copy to clipboard' },
    },
    required: ['text'],
  },
};
clipboardWriteDefinition._tier = 'tier1';

async function clipboardWriteHandler({ text }) {
  await platform.writeClipboard(text);
  return { success: true };
}

// ── set_volume ────────────────────────────────────────────────────────────────

const setVolumeDefinition = {
  name: 'set_volume',
  description: 'Set the system audio volume to a percentage (0–150 on Linux, 0–100 on Windows/macOS).',
  input_schema: {
    type: 'object',
    properties: {
      percent: { type: 'number', description: 'Volume percentage' },
    },
    required: ['percent'],
  },
};
setVolumeDefinition._tier = 'tier2';

async function setVolumeHandler({ percent }) {
  await platform.setVolume(percent);
  return { success: true, volume: `${percent}%` };
}

// ── screenshot ────────────────────────────────────────────────────────────────

const screenshotDefinition = {
  name: 'screenshot',
  description: 'Take a screenshot and save it to ~/Screenshots/',
  input_schema: {
    type: 'object',
    properties: {
      filename: { type: 'string', description: 'Output filename (optional, defaults to timestamp)' },
    },
  },
};
screenshotDefinition._tier = 'tier1';

async function screenshotHandler({ filename } = {}) {
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const name = filename || `screenshot_${Date.now()}.png`;
  const outPath = path.join(SCREENSHOTS_DIR, name);
  await platform.screenshot(outPath);
  return { success: true, path: outPath };
}

module.exports = {
  definitions: [
    hyprctlDefinition,
    systemctlDefinition,
    nvidiaSmiDefinition,
    clipboardReadDefinition,
    clipboardWriteDefinition,
    setVolumeDefinition,
    screenshotDefinition,
  ],
  handlers: {
    hyprctl: hyprctlHandler,
    systemctl: systemctlHandler,
    nvidia_smi: nvidiaSmiHandler,
    clipboard_read: clipboardReadHandler,
    clipboard_write: clipboardWriteHandler,
    set_volume: setVolumeHandler,
    screenshot: screenshotHandler,
  },
  tiers: {
    hyprctl: 'tier2',
    systemctl: 'dynamic',
    nvidia_smi: 'tier1',
    clipboard_read: 'tier1',
    clipboard_write: 'tier1',
    set_volume: 'tier2',
    screenshot: 'tier1',
  },
};
