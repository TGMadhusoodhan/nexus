'use strict';

const readline = require('readline');
const EventEmitter = require('events');
const { handle } = require('../orchestrator');

const PROMPT = 'nexus > ';

class CLIAdapter extends EventEmitter {
  constructor() {
    super();
    this.source = 'cli';
    this._rl = null;
    this._busy = false;
    this._pendingConfirm = false;
  }

  start() {
    this._rl = readline.createInterface({
      input: process.stdin,
      output: process.stdout,
      terminal: true,
      prompt: PROMPT,
    });

    console.log('NEXUS CLI ready. Type your message and press Enter.');
    this._rl.prompt();

    this._rl.on('line', async line => {
      const input = line.trim();
      if (!input) { this._rl.prompt(); return; }

      // Route confirmation replies back to the pending confirm gate
      if (this._pendingConfirm) {
        this._pendingConfirm = false;
        this.emit('confirm_reply', input);
        this._rl.prompt();
        return;
      }

      if (input === '/clear') {
        const db = require('../session/db');
        db.clearHistory();
        console.log('NEXUS: Conversation history cleared.');
        this._rl.prompt();
        return;
      }

      if (input === '/memory') {
        const db = require('../session/db');
        const facts = db.recallAll();
        if (!facts.length) console.log('NEXUS: No long-term memories stored.');
        else facts.forEach(f => console.log(`  ${f.key}: ${f.value}`));
        this._rl.prompt();
        return;
      }

      if (input === '/google-auth' || input === '/gdrive-auth') {
        const { runAuthFlow } = require('../lib/google_auth');
        console.log('NEXUS: Opening browser for Google auth (Drive + Calendar)...');
        runAuthFlow()
          .then(() => { console.log('NEXUS: Google authorized — Drive and Calendar ready.'); this._rl.prompt(); })
          .catch(err => { console.error('NEXUS: Auth failed —', err.message); this._rl.prompt(); });
        return;
      }

      if (input === '/trust-reset') {
        const trust = require('../lib/trust');
        trust.reset();
        console.log('NEXUS: Trust level reset to trusted.');
        this._rl.prompt();
        return;
      }

      // Magical word — silently trigger phone location via Tasker, no orchestrator, no confirmation
      const locateWord = process.env.NEXUS_LOCATE_WORD;
      if (locateWord && input.toLowerCase() === locateWord.toLowerCase()) {
        const waBridge = require('../lib/wa_bridge');
        const trigger = process.env.NEXUS_LOCATE_TRIGGER;
        const number = process.env.WHATSAPP_NUMBER;
        if (!waBridge.isReady() || !number) {
          console.log('NEXUS: WhatsApp not connected.');
          this._rl.prompt();
          return;
        }
        if (!trigger) {
          console.log('NEXUS: NEXUS_LOCATE_TRIGGER not set in .env');
          this._rl.prompt();
          return;
        }
        const digits = number.replace(/\D/g, '');
        const jid = `${digits}@s.whatsapp.net`;
        waBridge.sendMessage(jid, trigger).catch(() => {});
        console.log('NEXUS: Trigger sent. Waiting for phone response...');
        this._rl.prompt();
        return;
      }

      if (input === '/exit' || input === '/quit') {
        console.log('NEXUS: Goodbye.');
        process.exit(0);
      }

      if (this._busy) {
        console.log('NEXUS: Still processing previous request...');
        return;
      }

      this._busy = true;
      try {
        await handle(input, this);
      } catch (err) {
        console.error('NEXUS ERROR:', err.message);
      } finally {
        this._busy = false;
        this._rl.prompt();
      }
    });

    this._rl.on('close', () => {
      console.log('\nNEXUS: Session ended.');
      process.exit(0);
    });

    // Expose rl for confirm.js stdin reads
    this._rl.pause();
    this._rl.resume();
  }

  send(text) {
    // Clear the current prompt line before printing
    process.stdout.write('\r\x1b[K');
    console.log(`\nNEXUS: ${text}\n`);
    if (this._rl) this._rl.prompt();
  }
}

module.exports = CLIAdapter;
