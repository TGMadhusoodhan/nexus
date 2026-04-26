'use strict';

function stripMarkdown(text) {
  return text
    .replace(/```[\s\S]*?```/g, '[code block — ask for file]')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '• ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/_{1,2}([^_]+)_{1,2}/g, '$1')
    .trim();
}

function formatReply(text, adapter) {
  if (adapter.source === 'cli') return text;
  // WhatsApp: strip markdown only — chunking is handled by the WA adapter's send()
  return stripMarkdown(text);
}

module.exports = { formatReply };
