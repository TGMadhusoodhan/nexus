'use strict';

const { execFile } = require('child_process');
const path = require('path');
const { promisify } = require('util');
const trust = require('./trust');
const platform = require('./platform');
const { getCached: getLocationCached } = require('../tools/location');

const execFileAsync = promisify(execFile);

async function readBattery() {
  return platform.readBattery();
}

async function readGitBranch() {
  try {
    const { stdout } = await execFileAsync('git', ['branch', '--show-current'], {
      cwd: process.cwd(),
      timeout: 3000,
    });
    return stdout.trim() || 'detached';
  } catch {
    return 'N/A';
  }
}

async function readGpuInfo() {
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=temperature.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'],
      { timeout: 5000 }
    );
    const [temp, memUsed, memTotal] = stdout.trim().split(',').map(s => s.trim());
    return `${temp}°C ${memUsed}MB/${memTotal}MB`;
  } catch {
    return 'N/A';
  }
}

function formatTime() {
  return new Date().toLocaleString('en-US', {
    weekday: 'short',
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZoneName: 'short',
  });
}

function shortenDir(dir) {
  const home = process.env.HOME || '/home/MadhuArch';
  return dir.startsWith(home) ? dir.replace(home, '~') : dir;
}

async function getContext() {
  const [battery, branch, gpu, loc] = await Promise.all([
    readBattery(),
    readGitBranch(),
    readGpuInfo(),
    getLocationCached(),
  ]);

  const time = formatTime();
  const dir = shortenDir(process.cwd());

  const locStr = loc ? ` | Location: ${loc.city}, ${loc.country}` : '';

  const trustLevel = trust.getLevel();
  const trustStr = trustLevel !== 'trusted'
    ? ` | Trust: ${trustLevel.toUpperCase()} (${trust.getReason() || 'unknown reason'})`
    : '';

  return `[Time: ${time} | Battery: ${battery} | Dir: ${dir} | Branch: ${branch} | GPU: ${gpu}${locStr}${trustStr}]`;
}

module.exports = { getContext };
