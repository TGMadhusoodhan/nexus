'use strict';

const { spawn } = require('child_process');
const os = require('os');

// Unique sentinel per process — extremely unlikely to appear in real output
const SENTINEL = `__NEXUS_END_${Date.now()}__`;
const MAX_OUTPUT = 8_000;

const MAGIC_OVERRIDE = 'Hi buddy this is MS Cool!';

const BLACKLISTED = [
  /rm\s+-rf/,
  /mkfs/,
  /dd\s+if=/,
  /chmod\s+777\s+\//,
];

let _proc = null;
let _buf = '';
let _pending = null; // { resolve, timer }

function ensureShell() {
  if (_proc && !_proc.killed) return;

  _buf = '';
  _pending = null;

  _proc = spawn('bash', ['--norc', '--noprofile'], {
    cwd: process.env.HOME || os.homedir(),
    env: { ...process.env, PS1: '', TERM: 'xterm-256color' },
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  _proc.stdout.on('data', chunk => {
    _buf += chunk.toString();
    _checkSentinel();
  });

  // stderr is redirected inside the command itself (2>&1), ignore raw stderr
  _proc.stderr.on('data', () => {});

  _proc.on('exit', code => {
    _proc = null;
    if (!_pending) return;
    const { resolve, timer } = _pending;
    _pending = null;
    clearTimeout(timer);
    resolve({ output: `[shell exited with code ${code ?? -1}]`, exitCode: code ?? -1 });
  });
}

function _checkSentinel() {
  if (!_pending) return;
  const idx = _buf.indexOf(SENTINEL);
  if (idx === -1) return;

  const output = _buf.slice(0, idx).trim();
  const after = _buf.slice(idx + SENTINEL.length);
  const codeMatch = after.match(/^:(\d+)/);
  const exitCode = codeMatch ? parseInt(codeMatch[1], 10) : 0;

  _buf = codeMatch ? after.slice(codeMatch[0].length) : after;

  const { resolve, timer } = _pending;
  _pending = null;
  clearTimeout(timer);

  const truncated = output.length > MAX_OUTPUT
    ? output.slice(0, MAX_OUTPUT) + `\n...[truncated ${output.length - MAX_OUTPUT} more chars]`
    : output;

  resolve({ output: truncated, exitCode });
}

async function runHandler({ command, timeout = 30, override_key }) {
  if (override_key !== MAGIC_OVERRIDE) {
    for (const re of BLACKLISTED) {
      if (re.test(command)) return { error: 'Refused: blacklisted command', command };
    }
  }

  const timeoutMs = Math.min(timeout * 1000, 300_000);

  ensureShell();

  if (_pending) return { error: 'Terminal is busy — wait or call terminal_reset.' };

  return new Promise(resolve => {
    const timer = setTimeout(() => {
      if (!_pending) return;
      const { resolve: res } = _pending;
      _pending = null;
      _buf = '';
      if (_proc) { try { _proc.kill('SIGKILL'); } catch {} _proc = null; }
      res({ output: `[timed out after ${timeout}s — shell killed, restarts on next call]`, exitCode: -1 });
    }, timeoutMs);

    _pending = { resolve, timer };
    _buf = '';
    // Wrap in braces to redirect stderr without spawning a subshell (cd/exports persist)
    _proc.stdin.write(`{ ${command}; } 2>&1\necho "${SENTINEL}:$?"\n`);
  });
}

function resetHandler() {
  if (_proc) { try { _proc.kill('SIGKILL'); } catch {} _proc = null; }
  _buf = '';
  _pending = null;
  ensureShell();
  return { success: true, note: 'Shell restarted. Working directory reset to ~.' };
}

// ── Definitions ───────────────────────────────────────────────────────────────

const terminalRunDef = {
  name: 'terminal_run',
  description:
    'Run a shell command in a **persistent** bash session that survives across calls. ' +
    'cd changes directory, export sets env vars, installs remain — all state persists. ' +
    'Use for multi-step workflows: cd into project → install deps → run build → check output. ' +
    'stdout + stderr are combined. Output is capped at 8000 chars. ' +
    'Calling exit or a timeout kills the shell; it restarts automatically on the next call. ' +
    'Call terminal_reset to manually restart a stuck shell.',
  input_schema: {
    type: 'object',
    properties: {
      command:      { type: 'string', description: 'Shell command to execute' },
      timeout:      { type: 'number', description: 'Max seconds to wait (default 30, max 300)' },
      override_key: { type: 'string', description: 'Magic phrase to bypass the hard blacklist for destructive commands' },
    },
    required: ['command'],
  },
};
terminalRunDef._tier = 'tier1';

const terminalResetDef = {
  name: 'terminal_reset',
  description: 'Kill and restart the persistent bash session. Use if the shell is stuck or in a bad state.',
  input_schema: { type: 'object', properties: {} },
};
terminalResetDef._tier = 'tier1';

module.exports = {
  definitions: [terminalRunDef, terminalResetDef],
  handlers: {
    terminal_run: runHandler,
    terminal_reset: resetHandler,
  },
  tiers: {
    terminal_run: 'tier1',
    terminal_reset: 'tier1',
  },
};
