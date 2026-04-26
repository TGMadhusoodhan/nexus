'use strict';

const { google } = require('googleapis');
const { getAuthorizedClient } = require('../lib/google_auth');

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;

function getCalendar() {
  return google.calendar({ version: 'v3', auth: getAuthorizedClient() });
}

function formatEvent(e) {
  return {
    id: e.id,
    title: e.summary || '(no title)',
    start: e.start?.dateTime || e.start?.date,
    end: e.end?.dateTime || e.end?.date,
    location: e.location || null,
    description: e.description || null,
    link: e.htmlLink || null,
  };
}

// ── cal_list ──────────────────────────────────────────────────────────────────

const calListDefinition = {
  name: 'cal_list',
  description:
    'List upcoming Google Calendar events. Returns event IDs needed for cal_update and cal_delete. ' +
    'Use this to answer "what do I have today/this week" questions.',
  input_schema: {
    type: 'object',
    properties: {
      days_ahead: { type: 'number', description: 'How many days ahead to look (default 7)' },
      max_results: { type: 'number', description: 'Maximum events to return (default 10)' },
      calendar_id: { type: 'string', description: 'Calendar ID — omit to use primary calendar' },
    },
  },
};

async function calListHandler({ days_ahead = 7, max_results = 10, calendar_id = 'primary' } = {}) {
  const cal = getCalendar();
  const now = new Date();
  const timeMax = new Date(now.getTime() + days_ahead * 86_400_000);

  const res = await cal.events.list({
    calendarId: calendar_id,
    timeMin: now.toISOString(),
    timeMax: timeMax.toISOString(),
    maxResults: max_results,
    singleEvents: true,
    orderBy: 'startTime',
  });

  const events = (res.data.items || []).map(formatEvent);
  return { count: events.length, events };
}

// ── cal_create ────────────────────────────────────────────────────────────────

const calCreateDefinition = {
  name: 'cal_create',
  description:
    'Create a Google Calendar event. Convert all natural-language times to ISO 8601 before calling ' +
    '(e.g. "tomorrow 3pm" → "2025-04-26T15:00:00"). Requires user confirmation (tier-2).',
  _tier: 'tier2',
  input_schema: {
    type: 'object',
    properties: {
      title:       { type: 'string', description: 'Event title' },
      start:       { type: 'string', description: 'Start time ISO 8601, e.g. "2025-04-26T14:00:00"' },
      end:         { type: 'string', description: 'End time ISO 8601, e.g. "2025-04-26T15:00:00"' },
      description: { type: 'string', description: 'Optional event description' },
      location:    { type: 'string', description: 'Optional event location' },
      calendar_id: { type: 'string', description: 'Calendar ID — omit for primary' },
    },
    required: ['title', 'start', 'end'],
  },
};

async function calCreateHandler({ title, start, end, description, location, calendar_id = 'primary' }) {
  const cal = getCalendar();
  const body = {
    summary: title,
    start: { dateTime: start, timeZone: TZ },
    end:   { dateTime: end,   timeZone: TZ },
  };
  if (description) body.description = description;
  if (location)    body.location    = location;

  const res = await cal.events.insert({ calendarId: calendar_id, requestBody: body });
  return { success: true, event: formatEvent(res.data) };
}

// ── cal_update ────────────────────────────────────────────────────────────────

const calUpdateDefinition = {
  name: 'cal_update',
  description:
    'Update an existing Google Calendar event. Get the event ID from cal_list first. ' +
    'Only pass the fields you want to change. Requires user confirmation (tier-2).',
  _tier: 'tier2',
  input_schema: {
    type: 'object',
    properties: {
      event_id:    { type: 'string', description: 'Event ID from cal_list' },
      title:       { type: 'string', description: 'New title (optional)' },
      start:       { type: 'string', description: 'New start time ISO 8601 (optional)' },
      end:         { type: 'string', description: 'New end time ISO 8601 (optional)' },
      description: { type: 'string', description: 'New description (optional)' },
      location:    { type: 'string', description: 'New location (optional)' },
      calendar_id: { type: 'string', description: 'Calendar ID — omit for primary' },
    },
    required: ['event_id'],
  },
};

async function calUpdateHandler({ event_id, title, start, end, description, location, calendar_id = 'primary' }) {
  const cal = getCalendar();
  const existing = (await cal.events.get({ calendarId: calendar_id, eventId: event_id })).data;

  if (title)       existing.summary     = title;
  if (start)       existing.start       = { dateTime: start, timeZone: TZ };
  if (end)         existing.end         = { dateTime: end,   timeZone: TZ };
  if (description !== undefined) existing.description = description;
  if (location    !== undefined) existing.location    = location;

  const res = await cal.events.update({ calendarId: calendar_id, eventId: event_id, requestBody: existing });
  return { success: true, event: formatEvent(res.data) };
}

// ── cal_delete ────────────────────────────────────────────────────────────────

const calDeleteDefinition = {
  name: 'cal_delete',
  description:
    'Delete a Google Calendar event by ID. Get the event ID from cal_list first. ' +
    'Requires user confirmation (tier-2).',
  _tier: 'tier2',
  input_schema: {
    type: 'object',
    properties: {
      event_id:    { type: 'string', description: 'Event ID from cal_list' },
      calendar_id: { type: 'string', description: 'Calendar ID — omit for primary' },
    },
    required: ['event_id'],
  },
};

async function calDeleteHandler({ event_id, calendar_id = 'primary' }) {
  const cal = getCalendar();
  await cal.events.delete({ calendarId: calendar_id, eventId: event_id });
  return { success: true, deleted_id: event_id };
}

// ── exports ───────────────────────────────────────────────────────────────────

module.exports = {
  definitions: [calListDefinition, calCreateDefinition, calUpdateDefinition, calDeleteDefinition],
  handlers: {
    cal_list:   calListHandler,
    cal_create: calCreateHandler,
    cal_update: calUpdateHandler,
    cal_delete: calDeleteHandler,
  },
  tiers: {
    cal_list:   'tier1',
    cal_create: 'tier2',
    cal_update: 'tier2',
    cal_delete: 'tier2',
  },
};
