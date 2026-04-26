'use strict';

const cron = require('node-cron');
const platform = require('./platform');
const db = require('../session/db');
const logger = require('./logger');

const _adapters = [];

function registerAdapter(adapter) {
  _adapters.push(adapter);
}

function getAdapter(source) {
  return _adapters.find(a => a.source === source) || null;
}

async function runAction(action) {
  if (!action) return;
  try {
    if (action.type === 'spotify_play') {
      const { handlers } = require('../tools/index');
      await handlers.spotify_play({ query: action.query });
    }
  } catch (err) {
    logger.error({ event: 'reminder_action_error', action, err: err.message });
  }
}

async function deliver(reminder) {
  const msg = `⏰ Reminder: ${reminder.message}`;

  platform.notify('NEXUS Reminder', reminder.message);

  // Send to all active adapters (CLI + WhatsApp)
  for (const adapter of _adapters) {
    try { adapter.send(msg); } catch {}
  }

  // Run associated action (e.g. play a Spotify song)
  const action = reminder.action_json ? JSON.parse(reminder.action_json) : null;
  await runAction(action);

  db.markDelivered(reminder.id);
  logger.info({ event: 'reminder_delivered', id: reminder.id, message: reminder.message, action });
}

function start() {
  // Check every minute for due reminders
  cron.schedule('* * * * *', async () => {
    const due = db.getDueReminders();
    for (const r of due) {
      await deliver(r);
    }
  });

  logger.info({ event: 'reminder_scheduler_started' });
}

module.exports = { start, registerAdapter, getAdapter };
