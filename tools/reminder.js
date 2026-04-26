'use strict';

const db = require('../session/db');

// ── set_reminder ──────────────────────────────────────────────────────────────

const setReminderDefinition = {
  name: 'set_reminder',
  description:
    'Set a reminder for a specific date and time. ' +
    'The reminder fires as a desktop notification + message. ' +
    'Convert natural-language times (e.g. "in 10 mins", "tomorrow at 3pm") to ISO 8601 before calling. ' +
    'Optionally plays a Spotify song when the reminder fires.',
  input_schema: {
    type: 'object',
    properties: {
      message: {
        type: 'string',
        description: 'What to remind about',
      },
      remind_at: {
        type: 'string',
        description: 'ISO 8601 datetime string (e.g. "2025-04-25T15:00:00") in local time',
      },
      spotify_play: {
        type: 'string',
        description: 'Optional: Spotify search query to play when the reminder fires (e.g. "Blinding Lights The Weeknd")',
      },
    },
    required: ['message', 'remind_at'],
  },
};

async function setReminderHandler({ message, remind_at, spotify_play }) {
  const date = new Date(remind_at);
  if (isNaN(date.getTime())) {
    throw new Error(`Invalid datetime: "${remind_at}". Use ISO 8601 format.`);
  }

  const now = Date.now();
  if (date.getTime() <= now) {
    throw new Error(`Reminder time is in the past: ${remind_at}`);
  }

  const action = spotify_play ? { type: 'spotify_play', query: spotify_play } : null;
  const unixTs = Math.floor(date.getTime() / 1000);
  const id = db.addReminder(message, unixTs, action);

  return {
    success: true,
    id,
    message,
    remind_at: date.toLocaleString(),
    action: action || null,
  };
}

// ── list_reminders ────────────────────────────────────────────────────────────

const listRemindersDefinition = {
  name: 'list_reminders',
  description: 'List all pending (not yet delivered) reminders.',
  input_schema: { type: 'object', properties: {} },
};

async function listRemindersHandler() {
  const rows = db.getPendingReminders();
  const reminders = rows.map(r => ({
    id: r.id,
    message: r.message,
    remind_at: new Date(r.remind_at * 1000).toLocaleString(),
  }));
  return { count: reminders.length, reminders };
}

// ── cancel_reminder ───────────────────────────────────────────────────────────

const cancelReminderDefinition = {
  name: 'cancel_reminder',
  description: 'Cancel a pending reminder by its ID.',
  input_schema: {
    type: 'object',
    properties: {
      id: { type: 'number', description: 'Reminder ID (from list_reminders)' },
    },
    required: ['id'],
  },
};

async function cancelReminderHandler({ id }) {
  const deleted = db.cancelReminder(id);
  if (!deleted) return { success: false, note: `No pending reminder with ID ${id}` };
  return { success: true, cancelled_id: id };
}

// ── cancel_reminders_matching ─────────────────────────────────────────────────

const cancelRemindersMatchingDefinition = {
  name: 'cancel_reminders_matching',
  description:
    'Cancel ALL pending reminders whose message contains the given text (case-insensitive). ' +
    'Use this when Sir says "remove all X reminders" or "delete all Y reminders" or "stop reminding me about X". ' +
    'Much faster than cancelling one by one.',
  input_schema: {
    type: 'object',
    properties: {
      contains: {
        type: 'string',
        description: 'Text to match inside the reminder message (case-insensitive substring)',
      },
    },
    required: ['contains'],
  },
};

async function cancelRemindersMatchingHandler({ contains }) {
  const rows = db.getPendingReminders();
  const matching = rows.filter(r => r.message.toLowerCase().includes(contains.toLowerCase()));
  for (const r of matching) db.cancelReminder(r.id);
  return {
    cancelled: matching.length,
    ids: matching.map(r => r.id),
    note: matching.length === 0 ? `No pending reminders matched "${contains}"` : undefined,
  };
}

module.exports = {
  definitions: [setReminderDefinition, listRemindersDefinition, cancelReminderDefinition, cancelRemindersMatchingDefinition],
  handlers: {
    set_reminder: setReminderHandler,
    list_reminders: listRemindersHandler,
    cancel_reminder: cancelReminderHandler,
    cancel_reminders_matching: cancelRemindersMatchingHandler,
  },
};
