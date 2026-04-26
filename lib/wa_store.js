'use strict';

// Rolling in-memory buffer of WhatsApp messages seen this session.
// WhatsApp adapter pushes here; wa_messages tool reads from here.

const MAX = 100;
const _messages = [];

function push(entry) {
  _messages.push(entry);
  if (_messages.length > MAX) _messages.shift();
}

function getRecent(n = 30) {
  return _messages.slice(-Math.min(n, MAX));
}

module.exports = { push, getRecent };
