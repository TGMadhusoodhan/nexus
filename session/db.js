'use strict';

// Uses Node 22.5+ built-in SQLite — no native compilation needed.
const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');

const DB_DIR = path.join(process.env.HOME || '/home/MadhuArch', '.nexus');
const DB_PATH = path.join(DB_DIR, 'nexus.db');
const SESSION_ID = 'madhusoodhan';
const MAX_HISTORY = 8;

if (!fs.existsSync(DB_DIR)) fs.mkdirSync(DB_DIR, { recursive: true });

const db = new DatabaseSync(DB_PATH);

db.exec(`PRAGMA journal_mode = WAL;`);
db.exec(`PRAGMA foreign_keys = ON;`);

db.exec(`
  CREATE TABLE IF NOT EXISTS reminders (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    message     TEXT    NOT NULL,
    remind_at   INTEGER NOT NULL,
    action_json TEXT,
    delivered   INTEGER NOT NULL DEFAULT 0,
    created_at  INTEGER NOT NULL DEFAULT (unixepoch())
  );
`);

// Migrate existing installs that don't have action_json yet
try { db.exec(`ALTER TABLE reminders ADD COLUMN action_json TEXT`); } catch {}

db.exec(`
  CREATE TABLE IF NOT EXISTS conversations (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT    NOT NULL,
    role       TEXT    NOT NULL,
    content    TEXT    NOT NULL,
    timestamp  INTEGER NOT NULL DEFAULT (unixepoch())
  );

  CREATE TABLE IF NOT EXISTS memory (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    key        TEXT    NOT NULL UNIQUE,
    value      TEXT    NOT NULL,
    updated_at INTEGER NOT NULL DEFAULT (unixepoch())
  );
`);

const stmtInsert = db.prepare(
  `INSERT INTO conversations (session_id, role, content) VALUES (?, ?, ?)`
);

const stmtTrim = db.prepare(`
  DELETE FROM conversations
  WHERE session_id = ?
    AND id NOT IN (
      SELECT id FROM conversations
      WHERE session_id = ?
      ORDER BY id DESC
      LIMIT ?
    )
`);

const stmtGetHistory = db.prepare(
  `SELECT role, content FROM conversations WHERE session_id = ? ORDER BY id ASC`
);

function appendMessage(role, content) {
  stmtInsert.run(SESSION_ID, role, typeof content === 'string' ? content : JSON.stringify(content));
  stmtTrim.run(SESSION_ID, SESSION_ID, MAX_HISTORY);
}

function getHistory() {
  const rows = stmtGetHistory.all(SESSION_ID);
  return rows.map(r => {
    let parsed;
    try { parsed = JSON.parse(r.content); } catch { parsed = r.content; }
    return { role: r.role, content: parsed };
  });
}

function clearHistory() {
  db.prepare(`DELETE FROM conversations WHERE session_id = ?`).run(SESSION_ID);
}

const stmtRemember = db.prepare(
  `INSERT INTO memory (key, value, updated_at) VALUES (?, ?, unixepoch())
   ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = unixepoch()`
);
const stmtRecall = db.prepare(`SELECT value FROM memory WHERE key = ?`);
const stmtRecallAll = db.prepare(`SELECT key, value FROM memory ORDER BY updated_at DESC`);
const stmtForget = db.prepare(`DELETE FROM memory WHERE key = ?`);

function remember(key, value) {
  stmtRemember.run(key, value);
}

function recall(key) {
  const row = stmtRecall.get(key);
  return row ? row.value : null;
}

function recallAll() {
  return stmtRecallAll.all();
}

function forget(key) {
  stmtForget.run(key);
}

const stmtAddReminder = db.prepare(
  `INSERT INTO reminders (message, remind_at, action_json) VALUES (?, ?, ?) RETURNING id`
);
const stmtDueReminders = db.prepare(
  `SELECT id, message, remind_at, action_json FROM reminders WHERE delivered = 0 AND remind_at <= unixepoch()`
);
const stmtPendingReminders = db.prepare(
  `SELECT id, message, remind_at, action_json FROM reminders WHERE delivered = 0 ORDER BY remind_at ASC`
);
const stmtMarkDelivered = db.prepare(`UPDATE reminders SET delivered = 1 WHERE id = ?`);
const stmtCancelReminder = db.prepare(`DELETE FROM reminders WHERE id = ? AND delivered = 0`);

function addReminder(message, remindAtUnix, action = null) {
  const row = stmtAddReminder.get(message, remindAtUnix, action ? JSON.stringify(action) : null);
  return row.id;
}
function getDueReminders() { return stmtDueReminders.all(); }
function getPendingReminders() { return stmtPendingReminders.all(); }
function markDelivered(id) { stmtMarkDelivered.run(id); }
function cancelReminder(id) { return stmtCancelReminder.run(id).changes > 0; }

module.exports = {
  getHistory, appendMessage, clearHistory,
  remember, recall, recallAll, forget,
  addReminder, getDueReminders, getPendingReminders, markDelivered, cancelReminder,
};
