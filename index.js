#!/usr/bin/env node
'use strict';

require('dotenv').config({ path: require('path').join(__dirname, '.env') });

const cron = require('node-cron');
const CLIAdapter = require('./adapters/cli');
const logger = require('./lib/logger');
const reminders = require('./lib/reminders');
const { isOnboarded, markOnboarded, FIRST_RUN_TRIGGER, CHECKIN_TRIGGER } = require('./lib/onboarding');
const { handle } = require('./orchestrator');

function validateEnv() {
  if (!process.env.ANTHROPIC_API_KEY) {
    console.error('ERROR: ANTHROPIC_API_KEY is not set in .env');
    process.exit(1);
  }
}

async function main() {
  validateEnv();

  const headless = process.env.NEXUS_HEADLESS === 'true';
  logger.info({ event: 'nexus_start', whatsapp: process.env.WHATSAPP_ENABLED === 'true', headless });

  let cli = null;
  if (!headless) {
    cli = new CLIAdapter();
    cli.start();
    reminders.registerAdapter(cli);
  }

  let waAdapter = null;

  if (process.env.WHATSAPP_ENABLED === 'true') {
    if (!process.env.WHATSAPP_NUMBER) {
      logger.warn({ event: 'whatsapp_no_number', msg: 'WHATSAPP_NUMBER not set — WhatsApp disabled' });
    } else {
      const WhatsAppAdapter = require('./adapters/whatsapp');
      waAdapter = new WhatsAppAdapter();
      logger.info({ event: 'whatsapp_starting' });
      waAdapter.start().catch(err => logger.error({ event: 'whatsapp_start_error', err: err.message }));
      reminders.registerAdapter(waAdapter);
    }
  }

  reminders.start();

  // ── First-run onboarding ───────────────────────────────────────────────────
  const onboardingAdapter = cli || waAdapter;
  if (!isOnboarded() && onboardingAdapter) {
    markOnboarded();
    setTimeout(async () => {
      try {
        await handle(FIRST_RUN_TRIGGER, onboardingAdapter);
      } catch (err) {
        logger.error({ event: 'onboarding_error', err: err.message });
      }
    }, 800);
  }

  // ── Periodic WhatsApp check-ins (keeps connection alive + builds personality)
  // Fires at 9am, 1pm, 6pm, 10pm every day — only when WA is connected
  if (process.env.WHATSAPP_ENABLED === 'true') {
    cron.schedule('0 9,13,18,22 * * *', async () => {
      const wa = reminders.getAdapter('whatsapp');
      if (!wa || !wa._ready) return;
      try {
        await handle(CHECKIN_TRIGGER, wa);
      } catch (err) {
        logger.error({ event: 'checkin_error', err: err.message });
      }
    });
  }

  process.on('uncaughtException', err => {
    logger.error({ event: 'uncaught_exception', err: err.message, stack: err.stack });
  });

  process.on('unhandledRejection', (reason) => {
    logger.error({ event: 'unhandled_rejection', reason: String(reason) });
  });
}

main();
