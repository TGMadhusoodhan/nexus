'use strict';

const db = require('../session/db');

function isOnboarded() {
  return db.recall('onboarded') === 'true';
}

function markOnboarded() {
  db.remember('onboarded', 'true');
}

// Sent as the first "user" message on first run to trigger the onboarding conversation.
const FIRST_RUN_TRIGGER = '[NEXUS_FIRST_RUN]';

// Sent periodically on WhatsApp to stay curious and keep the connection warm.
const CHECKIN_TRIGGER = '[NEXUS_CHECKIN]';

module.exports = { isOnboarded, markOnboarded, FIRST_RUN_TRIGGER, CHECKIN_TRIGGER };
