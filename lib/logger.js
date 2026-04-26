'use strict';

const pino = require('pino');
const path = require('path');
const os = require('os');
const fs = require('fs');

const LOG_DIR = path.join(os.homedir(), '.nexus');
if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });
const LOG_PATH = path.join(LOG_DIR, 'nexus.log');

// LOG_STDOUT=1 → pretty-print to terminal (debugging). Default: silent file log.
const dest = process.env.LOG_STDOUT === '1'
  ? pino.transport({ target: 'pino-pretty', options: { colorize: true, ignore: 'pid,hostname' } })
  : pino.destination(LOG_PATH);

const logger = pino({ level: process.env.LOG_LEVEL || 'info' }, dest);

module.exports = logger;
