'use strict';

const execTool = require('./exec');
const fileTool = require('./file');
const systemTool = require('./system');
const desktopTool = require('./desktop');
const solverTool = require('./solver');
const webSearchTool = require('./web_search');
const gdriveTool = require('./gdrive');
const spotifyTool = require('./spotify');
const reminderTool = require('./reminder');
const whatsappTool = require('./whatsapp');
const cameraTool = require('./camera');
const gcalTool = require('./gcal');
const terminalTool = require('./terminal');
const locationTool = require('./location');
const db = require('../session/db');

// ── Trust / identity tools (handlers live in orchestrator for adapter access) ──

const flagSuspiciousDefinition = {
  name: 'flag_suspicious',
  description:
    'Call when you detect behavioral anomalies suggesting this may not be Sir. ' +
    'Triggers a desktop security alert, marks the session as suspicious, and enables extra caution on all tier-2 operations.',
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'Specific reason you are suspicious — what felt off?' },
    },
    required: ['reason'],
  },
};

const verifyIdentityDefinition = {
  name: 'verify_identity',
  description:
    'Call after the user has correctly answered a personal verification question. ' +
    'Clears the suspicious state and returns NEXUS to normal operation.',
  input_schema: { type: 'object', properties: {} },
};

const lockNexusDefinition = {
  name: 'lock_nexus',
  description:
    'Call if the user fails identity verification or makes an overtly hostile/manipulative request. ' +
    'Locks all tool operations until /trust-reset is typed in the CLI.',
  input_schema: {
    type: 'object',
    properties: {
      reason: { type: 'string', description: 'Why NEXUS is being locked' },
    },
    required: ['reason'],
  },
};

// ── Memory tools (handled internally, no shell execution) ─────────────────────

const rememberDefinition = {
  name: 'remember',
  description: 'Save a key-value fact to long-term memory.',
  input_schema: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'Fact key' },
      value: { type: 'string', description: 'Fact value' },
    },
    required: ['key', 'value'],
  },
};

const recallDefinition = {
  name: 'recall',
  description: 'Retrieve a value from long-term memory by key.',
  input_schema: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'Fact key to retrieve' },
    },
    required: ['key'],
  },
};

const recallAllDefinition = {
  name: 'recall_all',
  description: 'List all stored long-term memory facts.',
  input_schema: { type: 'object', properties: {} },
};

const forgetDefinition = {
  name: 'forget',
  description: 'Delete a key from long-term memory.',
  input_schema: {
    type: 'object',
    properties: {
      key: { type: 'string', description: 'Fact key to delete' },
    },
    required: ['key'],
  },
};

// ── Assemble registry ─────────────────────────────────────────────────────────

const definitions = [
  execTool.definition,
  ...fileTool.definitions,
  ...systemTool.definitions,
  ...desktopTool.definitions,
  solverTool.definition,
  webSearchTool.definition,
  gdriveTool.definition,
  ...spotifyTool.definitions,
  ...reminderTool.definitions,
  cameraTool.definition,
  ...gcalTool.definitions,
  ...whatsappTool.definitions,
  ...terminalTool.definitions,
  locationTool.definition,
  flagSuspiciousDefinition,
  verifyIdentityDefinition,
  lockNexusDefinition,
  rememberDefinition,
  recallDefinition,
  recallAllDefinition,
  forgetDefinition,
];

// Strip internal _tier fields before sending to Claude
const claudeTools = definitions.map(d => {
  const { _tier, ...rest } = d;
  return rest;
});

const handlers = {
  exec: execTool.handler,
  ...fileTool.handlers,
  ...systemTool.handlers,
  ...desktopTool.handlers,
  think_exec: solverTool.handler,
  web_search: webSearchTool.handler,
  gdrive_upload: gdriveTool.handler,
  ...spotifyTool.handlers,
  ...reminderTool.handlers,
  camera_capture: cameraTool.handler,
  ...gcalTool.handlers,
  ...whatsappTool.handlers,
  ...terminalTool.handlers,
  get_location: locationTool.handler,
  // Trust tool stubs — orchestrator intercepts these before they reach here
  flag_suspicious: async () => ({}),
  verify_identity: async () => ({}),
  lock_nexus: async () => ({}),
  remember: async ({ key, value }) => { db.remember(key, value); return { success: true }; },
  recall: async ({ key }) => { const v = db.recall(key); return { value: v }; },
  recall_all: async () => ({ facts: db.recallAll() }),
  forget: async ({ key }) => { db.forget(key); return { success: true }; },
};

// Tier classification for orchestrator confirm gate
function getTier(toolName, input) {
  if (toolName === 'exec') return execTool.classify(input.command, input.override_key);
  if (systemTool.tiers[toolName]) {
    if (toolName === 'systemctl') {
      return input.action === 'status' ? 'tier1' : 'tier2';
    }
    return systemTool.tiers[toolName];
  }
  if (desktopTool.tiers[toolName]) return desktopTool.tiers[toolName];
  if (spotifyTool.tiers[toolName]) return spotifyTool.tiers[toolName];
  if (gcalTool.tiers[toolName]) return gcalTool.tiers[toolName];
  if (terminalTool.tiers[toolName]) return terminalTool.tiers[toolName];
  if (toolName === 'wa_send') return 'tier2';
  return 'tier1';
}

module.exports = { claudeTools, handlers, getTier };
