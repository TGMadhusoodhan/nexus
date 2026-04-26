'use strict';

// Single source of truth for every OS-specific operation.
// All tools import from here — never call wl-paste / notify-send / grim / sh directly.

const { execFile, spawn } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const os = require('os');
const fs = require('fs');

const execAsync = promisify(execFile);

const IS_WIN   = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';
const IS_MAC   = process.platform === 'darwin';
const HAS_HYPRLAND = IS_LINUX && !!process.env.HYPRLAND_INSTANCE_SIGNATURE;

// ── Shell ─────────────────────────────────────────────────────────────────────

function shellSpawn(command, cwd, signal) {
  const [bin, args] = IS_WIN
    ? ['cmd',  ['/c', command]]
    : ['sh',   ['-c', command]];
  return spawn(bin, args, { cwd, env: { ...process.env }, signal });
}

// ── Battery ───────────────────────────────────────────────────────────────────

async function readBattery() {
  try {
    if (IS_LINUX) {
      const cap = fs.readFileSync('/sys/class/power_supply/BAT0/capacity', 'utf8').trim();
      let status = '';
      try {
        const st = fs.readFileSync('/sys/class/power_supply/BAT0/status', 'utf8').trim();
        status = st === 'Charging' ? '⚡' : st === 'Full' ? '✓' : '';
      } catch {}
      return `${cap}%${status}`;
    }
    if (IS_WIN) {
      const { stdout } = await execAsync('powershell', [
        '-NoProfile', '-Command',
        '(Get-WmiObject -Class Win32_Battery).EstimatedChargeRemaining',
      ], { timeout: 5000 });
      const v = stdout.trim();
      return v ? `${v}%` : 'N/A';
    }
    if (IS_MAC) {
      const { stdout } = await execAsync('pmset', ['-g', 'batt'], { timeout: 5000 });
      const m = stdout.match(/(\d+)%/);
      return m ? `${m[1]}%` : 'N/A';
    }
  } catch {}
  return 'N/A';
}

// ── Clipboard ─────────────────────────────────────────────────────────────────

async function readClipboard() {
  if (IS_LINUX) {
    const { stdout } = await execAsync('wl-paste', [], { timeout: 5000 });
    return stdout;
  }
  if (IS_WIN) {
    const { stdout } = await execAsync('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { timeout: 5000 });
    return stdout;
  }
  if (IS_MAC) {
    const { stdout } = await execAsync('pbpaste', [], { timeout: 5000 });
    return stdout;
  }
  throw new Error('Clipboard not supported on this platform.');
}

async function writeClipboard(text) {
  if (IS_LINUX) {
    return new Promise((resolve, reject) => {
      const proc = spawn('wl-copy', [], { stdio: ['pipe', 'inherit', 'inherit'] });
      proc.stdin.write(text);
      proc.stdin.end();
      proc.on('close', resolve);
      proc.on('error', reject);
    });
  }
  if (IS_WIN) {
    // Escape single quotes for PowerShell
    const escaped = text.replace(/'/g, "''");
    await execAsync('powershell', ['-NoProfile', '-Command', `Set-Clipboard -Value '${escaped}'`], { timeout: 5000 });
    return;
  }
  if (IS_MAC) {
    return new Promise((resolve, reject) => {
      const proc = spawn('pbcopy', [], { stdio: ['pipe', 'inherit', 'inherit'] });
      proc.stdin.write(text);
      proc.stdin.end();
      proc.on('close', resolve);
      proc.on('error', reject);
    });
  }
  throw new Error('Clipboard not supported on this platform.');
}

// ── Screenshot ────────────────────────────────────────────────────────────────

async function screenshot(outPath) {
  if (IS_LINUX) {
    await execAsync('grim', [outPath], { timeout: 10_000 });
    return;
  }
  if (IS_WIN) {
    const ps = [
      'Add-Type -Assembly System.Windows.Forms,System.Drawing;',
      `$b = New-Object Drawing.Bitmap([Windows.Forms.Screen]::PrimaryScreen.Bounds.Width,[Windows.Forms.Screen]::PrimaryScreen.Bounds.Height);`,
      '$g = [Drawing.Graphics]::FromImage($b);',
      '$g.CopyFromScreen(0,0,0,0,$b.Size);',
      `$b.Save(${JSON.stringify(outPath)});`,
      '$g.Dispose(); $b.Dispose()',
    ].join(' ');
    await execAsync('powershell', ['-NoProfile', '-Command', ps], { timeout: 15_000 });
    return;
  }
  if (IS_MAC) {
    await execAsync('screencapture', ['-x', outPath], { timeout: 10_000 });
    return;
  }
  throw new Error('Screenshot not supported on this platform.');
}

// ── Volume ────────────────────────────────────────────────────────────────────

async function setVolume(percent) {
  if (percent < 0 || percent > 150) throw new Error('Volume must be 0–150');
  if (IS_LINUX) {
    await execAsync('pactl', ['set-sink-volume', '@DEFAULT_SINK@', `${percent}%`], { timeout: 5000 });
    return;
  }
  if (IS_WIN) {
    // waveOutSetVolume: range 0–65535; pack same value into low and high word
    const raw = Math.round(Math.min(percent, 100) / 100 * 65535);
    const ps = [
      `Add-Type -MemberDefinition '[DllImport("winmm.dll")]public static extern int waveOutSetVolume(IntPtr h,uint v);' -Name WM -Namespace Win;`,
      `[Win.WM]::waveOutSetVolume([IntPtr]::Zero,[uint](${raw}+(${raw}*65536)))`,
    ].join(' ');
    await execAsync('powershell', ['-NoProfile', '-Command', ps], { timeout: 8_000 });
    return;
  }
  if (IS_MAC) {
    await execAsync('osascript', ['-e', `set volume output volume ${Math.min(percent, 100)}`], { timeout: 5000 });
    return;
  }
  throw new Error('Volume control not supported on this platform.');
}

// ── Desktop notification ──────────────────────────────────────────────────────

function notify(title, body, urgency = 'normal') {
  if (IS_LINUX) {
    execFile('notify-send', [title, body, `--urgency=${urgency}`], () => {});
    return;
  }
  if (IS_WIN) {
    const safeTitle = title.replace(/'/g, "''");
    const safeBody  = body.replace(/'/g, "''");
    const ps = [
      `$null = [Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms');`,
      `$n = New-Object System.Windows.Forms.NotifyIcon;`,
      `$n.Icon = [System.Drawing.SystemIcons]::Information;`,
      `$n.Visible = $true;`,
      `$n.BalloonTipTitle = '${safeTitle}';`,
      `$n.BalloonTipText  = '${safeBody}';`,
      `$n.ShowBalloonTip(5000);`,
      `Start-Sleep -Milliseconds 5500;`,
      `$n.Dispose()`,
    ].join(' ');
    spawn('powershell', ['-NoProfile', '-WindowStyle', 'Hidden', '-Command', ps], {
      detached: true, stdio: 'ignore',
    }).unref();
    return;
  }
  if (IS_MAC) {
    execFile('osascript', [
      '-e', `display notification ${JSON.stringify(body)} with title ${JSON.stringify(title)}`,
    ], () => {});
  }
}

// ── Open URL ──────────────────────────────────────────────────────────────────

function openUrl(url, newWindow = false) {
  if (IS_LINUX) {
    const flag = newWindow ? '--new-window' : '--new-tab';
    spawn('brave', [flag, url], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  if (IS_WIN) {
    // "start" opens the URL in the default browser
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
    return;
  }
  if (IS_MAC) {
    spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
  }
}

// ── Kill process by name ──────────────────────────────────────────────────────

async function killProcess(name) {
  if (IS_WIN) {
    await execAsync('taskkill', ['/F', '/IM', `${name}.exe`], { timeout: 5000 });
  } else {
    await execAsync('pkill', ['-x', name], { timeout: 5000 });
  }
}

// ── Camera ffmpeg args ────────────────────────────────────────────────────────

// Returns the ffmpeg input args for the platform's default webcam.
// device param is the Linux /dev/video* path or Windows "Camera Name" string.
function cameraArgs(device) {
  if (IS_LINUX) return ['-f', 'v4l2', '-i', device || '/dev/video0'];
  if (IS_WIN)   return ['-f', 'dshow', '-i', `video=${device || 'Integrated Camera'}`];
  if (IS_MAC)   return ['-f', 'avfoundation', '-i', device || '0'];
  return ['-f', 'v4l2', '-i', device || '/dev/video0'];
}

// ── Platform description (for system prompts) ─────────────────────────────────

function describe() {
  if (IS_WIN)   return 'Windows';
  if (IS_MAC)   return 'macOS';
  if (HAS_HYPRLAND) return 'Arch Linux (Hyprland/Wayland)';
  return 'Linux';
}

module.exports = {
  IS_WIN, IS_LINUX, IS_MAC, HAS_HYPRLAND,
  shellSpawn,
  readBattery, readClipboard, writeClipboard,
  screenshot, setVolume, notify, openUrl, killProcess,
  cameraArgs, describe,
};
