'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { createServer } = require('http');
const { google } = require('googleapis');
const platform = require('./platform');

// Unified token covers both Drive and Calendar — one auth flow for everything.
const TOKEN_PATH = path.join(os.homedir(), '.nexus', 'google_token.json');
const LEGACY_TOKEN_PATH = path.join(os.homedir(), '.nexus', 'gdrive_token.json');
const AUTH_PORT = 3141;

const SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar',
];

function getOAuth2Client() {
  const credPath = process.env.GDRIVE_CREDENTIALS;
  if (!credPath) throw new Error('GDRIVE_CREDENTIALS must be set in .env (path to your client_secret JSON)');
  const resolved = credPath.replace(/^~/, os.homedir());
  if (!fs.existsSync(resolved)) throw new Error(`Credentials file not found: ${resolved}`);
  const creds = JSON.parse(fs.readFileSync(resolved, 'utf8'));
  const { client_id, client_secret } = creds.installed || creds.web;
  return new google.auth.OAuth2(client_id, client_secret, `http://localhost:${AUTH_PORT}`);
}

function loadToken(oauth2Client) {
  // Prefer unified token; fall back to legacy gdrive-only token
  const tokenFile = fs.existsSync(TOKEN_PATH)
    ? TOKEN_PATH
    : fs.existsSync(LEGACY_TOKEN_PATH) ? LEGACY_TOKEN_PATH : null;
  if (!tokenFile) return false;
  const token = JSON.parse(fs.readFileSync(tokenFile, 'utf8'));
  oauth2Client.setCredentials(token);
  oauth2Client.on('tokens', tokens => {
    const existing = fs.existsSync(TOKEN_PATH)
      ? JSON.parse(fs.readFileSync(TOKEN_PATH, 'utf8'))
      : {};
    fs.writeFileSync(TOKEN_PATH, JSON.stringify({ ...existing, ...tokens }));
  });
  return true;
}

function getAuthorizedClient() {
  const oauth2Client = getOAuth2Client();
  if (!loadToken(oauth2Client)) {
    throw new Error('Google not authorized. Run /google-auth in the NEXUS CLI first.');
  }
  return oauth2Client;
}

async function runAuthFlow() {
  const oauth2Client = getOAuth2Client();

  return new Promise((resolve, reject) => {
    const server = createServer(async (req, res) => {
      try {
        const url = new URL(req.url, `http://localhost:${AUTH_PORT}`);
        const code = url.searchParams.get('code');
        if (!code) { res.writeHead(400); res.end('Missing code.'); return; }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end('<h2 style="font-family:sans-serif">NEXUS: Google authorized! You can close this tab.</h2>');
        server.close();
        const { tokens } = await oauth2Client.getToken(code);
        oauth2Client.setCredentials(tokens);
        fs.mkdirSync(path.dirname(TOKEN_PATH), { recursive: true });
        fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens));
        resolve();
      } catch (err) { server.close(); reject(err); }
    });

    const timeout = setTimeout(() => { server.close(); reject(new Error('Auth timed out after 2 minutes.')); }, 120_000);
    server.on('close', () => clearTimeout(timeout));

    server.listen(AUTH_PORT, () => {
      const authUrl = oauth2Client.generateAuthUrl({ access_type: 'offline', scope: SCOPES, prompt: 'consent' });
      platform.openUrl(authUrl);
      console.log(`[NEXUS] If browser didn't open, visit:\n${authUrl}`);
    });
  });
}

module.exports = { getAuthorizedClient, runAuthFlow };
