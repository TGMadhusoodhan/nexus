'use strict';

const EventEmitter = require('events');
const fs = require('fs');
const path = require('path');
const os = require('os');
const qrcode = require('qrcode-terminal');
const pino = require('pino');
const { handle } = require('../orchestrator');
const logger = require('../lib/logger');

const AUTH_DIR = path.join(os.homedir(), '.nexus', 'baileys_auth');
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 300_000; // cap backoff at 5 minutes
const CHUNK_SIZE = 1500;

function splitChunks(text) {
  if (text.length <= CHUNK_SIZE) return [text];
  const chunks = [];
  let remaining = text;
  while (remaining.length > CHUNK_SIZE) {
    // Prefer splitting at a paragraph break, then a space
    let cut = remaining.lastIndexOf('\n', CHUNK_SIZE);
    if (cut < CHUNK_SIZE * 0.5) cut = remaining.lastIndexOf(' ', CHUNK_SIZE);
    if (cut < 1) cut = CHUNK_SIZE;
    chunks.push(remaining.slice(0, cut).trim());
    remaining = remaining.slice(cut).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}
const waStore = require('../lib/wa_store');
const waBridge = require('../lib/wa_bridge');
const db = require('../session/db');

// Normalize env number → @s.whatsapp.net (Baileys JID format)
function normalizeJid(raw) {
  if (!raw) return null;
  const digits = raw.replace(/@.+$/, '').replace(/\D/g, '');
  return `${digits}@s.whatsapp.net`;
}

class WhatsAppAdapter extends EventEmitter {
  constructor() {
    super();
    this.source = 'whatsapp';
    this.ALLOWED_NUMBER = normalizeJid(process.env.WHATSAPP_NUMBER);
    this._sock = null;
    this._retryCount = 0;
    this._pendingConfirm = false;
    this._stopping = false;
    this._ready = false;
    this._sentIds = new Set(); // prevent echo loops on our own replies
  }

  async start() {
    const {
      default: makeWASocket,
      useMultiFileAuthState,
      DisconnectReason,
      fetchLatestBaileysVersion,
      downloadMediaMessage,
    } = await import('@whiskeysockets/baileys');

    fs.mkdirSync(AUTH_DIR, { recursive: true });

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

    let version;
    try {
      ({ version } = await fetchLatestBaileysVersion());
    } catch {
      version = [2, 3000, 1015901307]; // safe fallback
    }

    const sock = makeWASocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      printQRInTerminal: false,
      browser: ['NEXUS', 'Desktop', '1.0.0'],
      keepAliveIntervalMs: 15_000, // ping every 15s to reduce idle disconnects
      getMessage: async () => ({ conversation: '' }),
    });

    this._sock = sock;
    this._downloadMediaMessage = downloadMediaMessage;

    sock.ev.on('creds.update', saveCreds);

    sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
      if (qr) {
        console.log('\n[NEXUS WhatsApp] Scan this QR code:\n');
        qrcode.generate(qr, { small: true });
        console.log('\n');
      }

      if (connection === 'open') {
        this._ready = true;
        this._retryCount = 0;
        waBridge.setSock(sock);
        logger.info({ event: 'whatsapp_ready', allowed: this.ALLOWED_NUMBER });
      }

      if (connection === 'close') {
        this._ready = false;
        waBridge.clearSock();
        const code = lastDisconnect?.error?.output?.statusCode;
        const loggedOut = code === DisconnectReason.loggedOut;
        logger.warn({ event: 'whatsapp_disconnected', code, loggedOut });

        if (loggedOut) {
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          logger.info({ event: 'auth_cleared_after_logout' });
          // Still reconnect — will show a new QR code
          this._retryCount = 0;
        }

        if (!this._stopping) this._scheduleReconnect();
      }
    });

    sock.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return;

      for (const msg of messages) {
        if (!msg.message) continue;

        // Buffer ONLY messages in the NEXUS control channel (self-chat).
        // Personal chats with other contacts are never stored.
        const _bufText = this._extractText(msg);
        const _bufJid = msg.key.remoteJid || '';
        if (_bufText && _bufJid === this.ALLOWED_NUMBER) {
          waStore.push({
            from: msg.key.fromMe ? 'me' : (msg.pushName || 'unknown'),
            jid: _bufJid,
            chat: null,
            is_group: false,
            text: _bufText,
            time: new Date((msg.messageTimestamp || Date.now() / 1000) * 1000).toLocaleString(),
          });
        }

        // Skip echoes of messages we sent
        if (this._sentIds.has(msg.key.id)) {
          this._sentIds.delete(msg.key.id);
          continue;
        }

        const jid = msg.key.remoteJid || '';
        const fromMe = msg.key.fromMe;

        logger.debug({ event: 'wa_msg', jid, fromMe, type: Object.keys(msg.message)[0] });

        // Accept: incoming message from ALLOWED_NUMBER
        // OR: message we sent from phone (fromMe=true) in our own chat (self-message / saved messages)
        const isIncoming = !fromMe && jid === this.ALLOWED_NUMBER;
        const isSelfCommand = fromMe && (jid === this.ALLOWED_NUMBER || jid.includes('@lid'));

        if (!isIncoming && !isSelfCommand) continue;

        // Confirmation gate
        if (this._pendingConfirm) {
          const body = this._extractText(msg);
          this._pendingConfirm = false;
          this.emit('confirm_reply', body);
          continue;
        }

        // Phone location (safety feature) — bypass orchestrator, pipe straight to CLI
        const _pipeLocation = (lat, lon) => {
          const mapsUrl = `https://maps.google.com/?q=${lat},${lon}`;
          const ts = new Date().toLocaleString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
          const output = `\u{1F4CD} Phone location [${ts}]:\n${lat.toFixed(6)}, ${lon.toFixed(6)}\n${mapsUrl}`;
          db.remember('phone_location_last', JSON.stringify({ lat, lon, time: new Date().toISOString() }));
          const reminders = require('../lib/reminders');
          const cli = reminders.getAdapter('cli');
          if (cli) cli.send(output);
          logger.info({ event: 'phone_location_received', lat, lon });
        };

        // WhatsApp native location share
        const locMsg = msg.message.locationMessage || msg.message.liveLocationMessage;
        if (locMsg) {
          _pipeLocation(locMsg.degreesLatitude, locMsg.degreesLongitude);
          continue;
        }

        // Tasker auto-reply: "LOC:{lat},{lon}"
        const rawText = this._extractText(msg);
        const taskerMatch = rawText && rawText.match(/^LOC:([-\d.]+),([-\d.]+)/i);
        if (taskerMatch) {
          _pipeLocation(parseFloat(taskerMatch[1]), parseFloat(taskerMatch[2]));
          continue;
        }

        // Voice note / audio
        const audio = msg.message.audioMessage || msg.message.pttMessage;
        if (audio) {
          try {
            const text = await this._transcribeVoice(msg);
            if (text?.trim()) await handle(text.trim(), this);
          } catch (err) {
            logger.error({ event: 'transcribe_error', err: err.message });
            this.send('Could not transcribe voice note: ' + err.message);
          }
          continue;
        }

        const text = this._extractText(msg);
        if (!text?.trim()) continue;

        try {
          await handle(text.trim(), this);
        } catch (err) {
          logger.error({ event: 'orchestrator_error', err: err.message });
          this.send('Internal error: ' + err.message);
        }
      }
    });
  }

  _extractText(msg) {
    const m = msg.message;
    return (
      m?.conversation ||
      m?.extendedTextMessage?.text ||
      m?.ephemeralMessage?.message?.conversation ||
      ''
    );
  }

  async _transcribeVoice(msg) {
    const OpenAI = require('openai');
    const openai = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

    const buffer = await this._downloadMediaMessage(msg, 'buffer', {});
    const tmpPath = path.join(os.tmpdir(), `nexus_voice_${Date.now()}.ogg`);
    fs.writeFileSync(tmpPath, buffer);

    try {
      const transcription = await openai.audio.transcriptions.create({
        file: fs.createReadStream(tmpPath),
        model: 'whisper-1',
      });
      return transcription.text;
    } finally {
      fs.unlink(tmpPath, () => {});
    }
  }

  send(text) {
    if (!this._sock || !this._ready) {
      logger.warn({ event: 'whatsapp_send_skipped', reason: 'not ready' });
      return;
    }
    if (text.startsWith('NEXUS needs confirmation:')) {
      this._pendingConfirm = true;
    }
    const chunks = splitChunks(text);
    const sendNext = (i) => {
      if (i >= chunks.length) return;
      this._sock
        .sendMessage(this.ALLOWED_NUMBER, { text: chunks[i] })
        .then(sent => {
          if (sent?.key?.id) this._sentIds.add(sent.key.id);
          if (i + 1 < chunks.length) setTimeout(() => sendNext(i + 1), 600);
        })
        .catch(err => logger.error({ event: 'whatsapp_send_error', chunk: i, err: err.message }));
    };
    sendNext(0);
  }

  _scheduleReconnect() {
    const delay = Math.min(RETRY_BASE_MS * Math.pow(2, this._retryCount), RETRY_MAX_MS);
    this._retryCount++;
    logger.info({ event: 'whatsapp_reconnect_scheduled', delayMs: delay, attempt: this._retryCount });
    setTimeout(() => {
      logger.info({ event: 'whatsapp_reconnecting', attempt: this._retryCount });
      this.start().catch(err => logger.error({ event: 'reconnect_error', err: err.message }));
    }, delay);
  }
}

module.exports = WhatsAppAdapter;
