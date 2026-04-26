'use strict';

const CONFIRM_TIMEOUT_MS = 60_000;

async function requestConfirmation(command, adapter) {
  if (adapter.source === 'cli') {
    return new Promise(resolve => {
      process.stdout.write(`\n⚠  About to run: ${command}\nConfirm? (y/n): `);
      adapter._pendingConfirm = true;

      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        adapter._pendingConfirm = false;
        adapter.removeListener('confirm_reply', handler);
        console.log('\nConfirmation timed out. Command cancelled.');
        resolve(false);
      }, CONFIRM_TIMEOUT_MS);

      function handler(reply) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(reply.trim().toLowerCase() === 'y');
      }

      adapter.once('confirm_reply', handler);
    });
  }

  if (adapter.source === 'whatsapp') {
    return new Promise(resolve => {
      adapter.send(
        `NEXUS needs confirmation:\n${command}\nReply YES to proceed or NO to cancel`
      );

      let settled = false;

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        adapter.removeListener('confirm_reply', handler);
        adapter.send('Confirmation timed out. Command cancelled.');
        resolve(false);
      }, CONFIRM_TIMEOUT_MS);

      function handler(reply) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(reply.trim().toUpperCase() === 'YES');
      }

      adapter.once('confirm_reply', handler);
    });
  }

  return false;
}

module.exports = { requestConfirmation };
