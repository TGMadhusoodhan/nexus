'use strict';

/**
 * think_exec — meta-reasoning tool.
 *
 * When Haiku doesn't know how to accomplish something, it calls this tool.
 * Sonnet figures out the exact shell commands for Arch Linux + Hyprland,
 * they get executed locally, and the result is returned to Haiku to report.
 */

const Anthropic = require('@anthropic-ai/sdk');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const platform = require('../lib/platform');

const SOLVER_MODEL = 'claude-haiku-4-5-20251001';
const DEFAULT_CWD = path.join(os.homedir(), 'projects');

const SOLVER_SYSTEM = platform.IS_WIN
  ? `You are a Windows automation expert for Madhusoodhan's machine.
- OS: Windows, PowerShell + cmd available
- Home: ${os.homedir()}
- Tools: powershell, cmd, ffmpeg, node, python, git, taskkill, start, clip, nircmd (if installed)
Your job: given a task, respond with ONLY the shell commands to accomplish it.
Rules:
- One command per line, no numbering, no explanation, no markdown, no code blocks
- Use powershell -Command "..." for PowerShell-specific tasks
- Background GUI commands with: start "" /B command
- If the task is impossible or dangerous, reply with exactly: IMPOSSIBLE: <reason>`

  : platform.IS_MAC
  ? `You are a macOS automation expert for Madhusoodhan's machine.
- OS: macOS, zsh/bash available
- Home: ${os.homedir()}
- Tools: open, osascript, pbcopy, pbpaste, screencapture, ffmpeg, node, python, git, brew
Your job: given a task, respond with ONLY the shell commands to accomplish it.
Rules:
- One command per line, no numbering, no explanation, no markdown, no code blocks
- Background GUI commands with " &"
- If the task is impossible or dangerous, reply with exactly: IMPOSSIBLE: <reason>`

  : `You are an Arch Linux automation expert for Madhusoodhan's machine.
- OS: Arch Linux, Hyprland (Wayland)
- Hardware: AMD Ryzen 7000, RTX 3050, Lenovo LOQ
- Home: /home/MadhuArch
- Tools: brave, mpv, yt-dlp, hyprctl, wl-copy, wl-paste, grim, pactl, systemctl, git, node, python, ffmpeg, notify-send
- Display: Wayland (use wl-* tools, not xclip/xdotool)
Your job: given a task, respond with ONLY the shell commands to accomplish it.
Rules:
- One command per line, no numbering, no explanation, no markdown, no code blocks
- Background GUI/media commands with " &"
- Prefer mpv + yt-dlp for YouTube, brave for browsing, hyprctl for window management
- If the task is impossible or dangerous, reply with exactly: IMPOSSIBLE: <reason>`;

const DANGEROUS = [/rm\s+-rf/, /mkfs/, /dd\s+if=/, /chmod\s+777\s+\//];

function isSafe(cmd) {
  return !DANGEROUS.some(re => re.test(cmd));
}

function runCommand(command, cwd) {
  return new Promise(resolve => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);

    const proc = platform.shellSpawn(command, cwd || DEFAULT_CWD, controller.signal);

    let stdout = '';
    let stderr = '';

    proc.stdout.on('data', d => { stdout += d.toString(); });
    proc.stderr.on('data', d => { stderr += d.toString(); });

    proc.on('close', code => {
      clearTimeout(timeout);
      resolve({ command, stdout: stdout.trim(), stderr: stderr.trim(), exitCode: code });
    });

    proc.on('error', err => {
      clearTimeout(timeout);
      if (controller.signal.aborted) {
        resolve({ command, stdout: '', stderr: 'Timed out after 15s', exitCode: -1 });
      } else {
        resolve({ command, stdout: '', stderr: err.message, exitCode: -1 });
      }
    });
  });
}

const definition = {
  name: 'think_exec',
  description:
    "Use this when you don't know how to accomplish a task with your existing tools. " +
    "Describe the task in plain English — a smarter model will work out the exact shell commands for this Arch Linux machine, " +
    "execute them, and return the results. Good for: complex automation, unfamiliar CLI tools, " +
    "multi-step tasks (open app + navigate + do something), anything you're uncertain about.",
  input_schema: {
    type: 'object',
    properties: {
      task: {
        type: 'string',
        description: 'Plain-English description of what you want to accomplish on this machine.',
      },
    },
    required: ['task'],
  },
};

async function handler({ task }) {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

  // Step 1 — ask Sonnet how to do it
  const solverResp = await client.messages.create({
    model: SOLVER_MODEL,
    max_tokens: 512,
    system: SOLVER_SYSTEM,
    messages: [{ role: 'user', content: task }],
  });

  const raw = solverResp.content[0]?.text?.trim() || '';

  if (raw.startsWith('IMPOSSIBLE:')) {
    return { success: false, reason: raw.replace('IMPOSSIBLE:', '').trim(), commands: [] };
  }

  // Step 2 — parse commands (non-empty lines, strip any accidental markdown fences)
  const commands = raw
    .split('\n')
    .map(l => l.replace(/^```.*/, '').trim())
    .filter(l => l && !l.startsWith('#') && !l.startsWith('```'));

  if (!commands.length) {
    return { success: false, reason: 'Solver returned no commands.', raw };
  }

  // Step 3 — safety check every command before touching the shell
  for (const cmd of commands) {
    if (!isSafe(cmd)) {
      return { success: false, reason: `Blocked dangerous command: ${cmd}`, commands };
    }
  }

  // Step 4 — execute
  const results = [];
  for (const cmd of commands) {
    const result = await runCommand(cmd);
    results.push(result);
    // stop chain on hard failure (non-zero exit and has stderr)
    if (result.exitCode !== 0 && result.stderr && result.exitCode !== null) {
      results[results.length - 1].note = 'Chain stopped here due to non-zero exit.';
      break;
    }
  }

  const allOk = results.every(r => r.exitCode === 0 || r.exitCode === null);
  return {
    success: allOk,
    solver_model: 'haiku',
    commands,
    results,
  };
}

module.exports = { definition, handler };
