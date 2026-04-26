'use strict';

// Trust levels:
//   trusted    — normal operation
//   suspicious — NEXUS has detected anomalies; tier-2 gets extra warning, camera blocked
//   locked     — NEXUS refuses all tool operations until process restart or /trust-reset

let _level = 'trusted';
let _reason = null;
let _flaggedAt = null;

function getLevel() { return _level; }
function getReason() { return _reason; }
function getFlaggedAt() { return _flaggedAt; }

function setLevel(level, reason = null) {
  _level = level;
  _reason = reason;
  _flaggedAt = level !== 'trusted' ? new Date().toISOString() : null;
}

function reset() {
  _level = 'trusted';
  _reason = null;
  _flaggedAt = null;
}

module.exports = { getLevel, getReason, getFlaggedAt, setLevel, reset };
