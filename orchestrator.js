'use strict';

const Anthropic = require('@anthropic-ai/sdk');
const platform = require('./lib/platform');
const { getSystemPrompt } = require('./system_prompt');
const { getContext } = require('./lib/context');
const { formatReply } = require('./lib/format');
const { requestConfirmation } = require('./lib/confirm');
const { claudeTools, handlers, getTier } = require('./tools/index');
const trust = require('./lib/trust');
const db = require('./session/db');
const logger = require('./lib/logger');

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 120_000 });
const MODEL = 'claude-haiku-4-5-20251001';
const MAX_TOOL_ROUNDS = 10;

// ── Global request queue ──────────────────────────────────────────────────────
// Serialises all handle() calls so CLI + WhatsApp + cron never burst the API
// simultaneously (which blows the 10k input-tokens-per-minute limit).

let _queueRunning = false;
const _queue = [];

function enqueue(fn) {
  return new Promise((resolve, reject) => {
    _queue.push({ fn, resolve, reject });
    drainQueue();
  });
}

async function drainQueue() {
  if (_queueRunning || !_queue.length) return;
  _queueRunning = true;
  const { fn, resolve, reject } = _queue.shift();
  try { resolve(await fn()); }
  catch (err) { reject(err); }
  finally { _queueRunning = false; drainQueue(); }
}

// ── API call with 429 retry ───────────────────────────────────────────────────

async function callAPI(params, adapter, attempt = 1) {
  try {
    return await client.messages.create(params);
  } catch (err) {
    if (err.status === 429 && attempt <= 3) {
      // Honour retry-after header if present, else default 65 s
      const retryAfter = parseInt(err.headers?.['retry-after'] ?? '65', 10);
      const waitMs = (retryAfter + 5) * 1000;
      logger.warn({ event: 'rate_limited', attempt, waitMs });
      if (attempt === 1) {
        adapter.send(`Rate limited — giving it ${retryAfter}s, Sir. Hang tight.`);
      }
      await new Promise(r => setTimeout(r, waitMs));
      return callAPI(params, adapter, attempt + 1);
    }
    throw err;
  }
}

// ── Trust tools ───────────────────────────────────────────────────────────────

const TRUST_TOOLS = new Set(['flag_suspicious', 'verify_identity', 'lock_nexus']);

function desktopAlert(title, body, urgency = 'normal') {
  platform.notify(title, body, urgency);
}

async function handleTrustTool(toolName, toolInput) {
  if (toolName === 'flag_suspicious') {
    trust.setLevel('suspicious', toolInput.reason);
    desktopAlert('⚠ NEXUS Security', `Suspicious: ${toolInput.reason}`, 'critical');
    logger.warn({ event: 'trust_flagged', reason: toolInput.reason });
    return { success: true, trust_level: 'suspicious' };
  }
  if (toolName === 'verify_identity') {
    trust.reset();
    logger.info({ event: 'trust_verified' });
    return { success: true, trust_level: 'trusted' };
  }
  if (toolName === 'lock_nexus') {
    trust.setLevel('locked', toolInput.reason);
    desktopAlert('🔒 NEXUS LOCKED', toolInput.reason, 'critical');
    logger.warn({ event: 'trust_locked', reason: toolInput.reason });
    return { success: true, trust_level: 'locked' };
  }
}

// ── Tool dispatch ─────────────────────────────────────────────────────────────

async function callTool(toolName, toolInput, adapter) {
  if (TRUST_TOOLS.has(toolName)) return handleTrustTool(toolName, toolInput);

  const trustLevel = trust.getLevel();
  if (trustLevel === 'locked') {
    return { error: 'NEXUS is locked. Type /trust-reset in the CLI to unlock.' };
  }

  const tier = getTier(toolName, toolInput);
  if (tier === 'blacklisted') return { error: 'Refused: blacklisted command' };

  if (toolName === 'camera_capture' && trustLevel === 'suspicious') {
    return { error: 'Camera blocked — suspicious session active.' };
  }

  if (tier === 'tier2') {
    const base = toolName === 'exec' ? toolInput.command : `${toolName}(${JSON.stringify(toolInput)})`;
    const label = trustLevel === 'suspicious' ? `[⚠ SUSPICIOUS] ${base}` : base;
    const confirmed = await requestConfirmation(label, adapter);
    if (!confirmed) return { error: 'User declined.' };
  }

  const handler = handlers[toolName];
  if (!handler) return { error: `Unknown tool: ${toolName}` };
  try { return await handler(toolInput); }
  catch (err) { return { error: err.message }; }
}

// ── Core handle (runs inside the queue) ──────────────────────────────────────

async function handleImpl(userMessage, adapter) {
  const startMs = Date.now();

  db.appendMessage('user', userMessage);

  const context = await getContext();
  const systemPrompt = getSystemPrompt(context);

  const messages = db.getHistory().map(m => ({
    role: m.role === 'tool_result' ? 'user' : m.role,
    content: m.content,
  }));

  let totalInputTokens = 0;
  let totalOutputTokens = 0;
  const toolCallsMade = [];

  const cachedSystem = [{ type: 'text', text: systemPrompt, cache_control: { type: 'ephemeral' } }];
  const cachedTools = claudeTools.map((t, i) =>
    i === claudeTools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t
  );

  const baseParams = { model: MODEL, max_tokens: 4096, system: cachedSystem, tools: cachedTools };

  let response = await callAPI({ ...baseParams, messages }, adapter);
  totalInputTokens  += response.usage?.input_tokens  || 0;
  totalOutputTokens += response.usage?.output_tokens || 0;

  let rounds = 0;
  while (response.stop_reason === 'tool_use' && rounds < MAX_TOOL_ROUNDS) {
    rounds++;

    const toolResults = [];
    for (const block of response.content.filter(b => b.type === 'tool_use')) {
      toolCallsMade.push(block.name);
      const result = await callTool(block.name, block.input, adapter);
      toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(result) });
    }

    messages.push({ role: 'assistant', content: response.content });
    messages.push({ role: 'user', content: toolResults });

    response = await callAPI({ ...baseParams, messages }, adapter);
    totalInputTokens  += response.usage?.input_tokens  || 0;
    totalOutputTokens += response.usage?.output_tokens || 0;
  }

  const textBlock = response.content.find(b => b.type === 'text');
  let replyText;
  if (textBlock?.text?.trim()) {
    replyText = textBlock.text;
  } else if (rounds >= MAX_TOOL_ROUNDS) {
    replyText = 'Hit the tool-call limit without finishing — try again with a simpler request, Sir.';
  } else {
    replyText = 'Done.';
  }

  db.appendMessage('assistant', replyText);

  logger.info({
    event: 'llm_call',
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cacheRead: response.usage?.cache_read_input_tokens || 0,
    toolCalls: toolCallsMade,
    rounds,
    latencyMs: Date.now() - startMs,
    adapter: adapter.source,
  });

  adapter.send(formatReply(replyText, adapter));
}

// Public entry — always goes through the queue
function handle(userMessage, adapter) {
  return enqueue(() => handleImpl(userMessage, adapter));
}

module.exports = { handle };
