'use strict';

const waStore = require('../lib/wa_store');
const waBridge = require('../lib/wa_bridge');

// ── wa_messages ───────────────────────────────────────────────────────────────

const waMessagesDefinition = {
  name: 'wa_messages',
  description:
    'List recent messages from the NEXUS control channel (self-chat) since this session started. ' +
    'Returns sender name, JID, message text, and timestamp. ' +
    'Only self-chat messages are stored — personal chats with other contacts are never buffered.',
  input_schema: {
    type: 'object',
    properties: {
      limit: { type: 'number', description: 'Max messages to return (default 20, max 100)' },
    },
  },
};
waMessagesDefinition._tier = 'tier1';

async function waMessagesHandler({ limit = 20 } = {}) {
  const msgs = waStore.getRecent(limit);
  if (!msgs.length) {
    return {
      connected: waBridge.isReady(),
      note: waBridge.isReady()
        ? 'WhatsApp is connected but no messages have arrived since NEXUS started.'
        : 'WhatsApp is not connected. No messages available.',
      messages: [],
    };
  }
  return { count: msgs.length, messages: msgs };
}

// ── wa_send ───────────────────────────────────────────────────────────────────

const waSendDefinition = {
  name: 'wa_send',
  description:
    'Send a WhatsApp message to any contact or group. ' +
    'Get the JID from wa_messages output. ' +
    'Individual format: "919876543210@s.whatsapp.net". Group format: "...@g.us". ' +
    'Always requires confirmation before sending.',
  input_schema: {
    type: 'object',
    properties: {
      jid: {
        type: 'string',
        description: 'Recipient JID from wa_messages (individual @s.whatsapp.net or group @g.us)',
      },
      message: {
        type: 'string',
        description: 'Message text to send',
      },
    },
    required: ['jid', 'message'],
  },
};
waSendDefinition._tier = 'tier2';

async function waSendHandler({ jid, message }) {
  if (!waBridge.isReady()) {
    throw new Error('WhatsApp is not connected. Cannot send message.');
  }
  const sent = await waBridge.sendMessage(jid, message);
  return {
    success: true,
    sent_to: jid,
    message_id: sent?.key?.id || null,
  };
}

module.exports = {
  definitions: [waMessagesDefinition, waSendDefinition],
  handlers: {
    wa_messages: waMessagesHandler,
    wa_send: waSendHandler,
  },
};
