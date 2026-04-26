'use strict';

// Shared bridge between the WhatsApp adapter and the wa_send tool.
// The adapter populates _sock; tools call sendMessage() through here.

let _sock = null;
const _groupNames = new Map(); // jid → group subject (cached)

function setSock(sock) { _sock = sock; }
function clearSock() { _sock = null; }
function isReady() { return _sock !== null; }

async function sendMessage(jid, text) {
  if (!_sock) throw new Error('WhatsApp is not connected.');
  const sent = await _sock.sendMessage(jid, { text });
  return sent;
}

function cacheGroupName(jid, name) {
  _groupNames.set(jid, name);
}

function getGroupName(jid) {
  return _groupNames.get(jid) || null;
}

// Fetches and caches group name once; silently ignores errors.
async function resolveGroupName(jid) {
  if (_groupNames.has(jid) || !_sock) return _groupNames.get(jid) || null;
  try {
    const meta = await _sock.groupMetadata(jid);
    _groupNames.set(jid, meta.subject);
    return meta.subject;
  } catch {
    return null;
  }
}

module.exports = { setSock, clearSock, isReady, sendMessage, cacheGroupName, getGroupName, resolveGroupName };
