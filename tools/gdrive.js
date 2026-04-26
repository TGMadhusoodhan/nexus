'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { google } = require('googleapis');
const { getAuthorizedClient, runAuthFlow } = require('../lib/google_auth');

// ── MIME type lookup ──────────────────────────────────────────────────────────

const MIME_MAP = {
  '.pdf':  'application/pdf',
  '.txt':  'text/plain',
  '.md':   'text/markdown',
  '.json': 'application/json',
  '.js':   'text/javascript',
  '.ts':   'text/typescript',
  '.py':   'text/x-python',
  '.sh':   'application/x-sh',
  '.html': 'text/html',
  '.css':  'text/css',
  '.csv':  'text/csv',
  '.png':  'image/png',
  '.jpg':  'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif':  'image/gif',
  '.webp': 'image/webp',
  '.svg':  'image/svg+xml',
  '.mp4':  'video/mp4',
  '.mp3':  'audio/mpeg',
  '.ogg':  'audio/ogg',
  '.zip':  'application/zip',
  '.tar':  'application/x-tar',
  '.gz':   'application/gzip',
};

function getMimeType(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_MAP[ext] || 'application/octet-stream';
}

// ── Tool definition ───────────────────────────────────────────────────────────

const definition = {
  name: 'gdrive_upload',
  description:
    'Upload a local file to Google Drive and return a shareable link. ' +
    'Use this when the user asks to "send a file" via WhatsApp — ' +
    'upload it here and reply with the view/download links instead of attaching directly.',
  input_schema: {
    type: 'object',
    properties: {
      file_path: {
        type: 'string',
        description: 'Absolute or home-relative (~) path to the local file to upload',
      },
      file_name: {
        type: 'string',
        description: 'Override filename shown in Drive (optional, defaults to original name)',
      },
    },
    required: ['file_path'],
  },
};

async function handler({ file_path, file_name }) {
  const HOME = os.homedir();
  const resolved = path.resolve(file_path.replace(/^~/, HOME));

  if (!fs.existsSync(resolved)) {
    throw new Error(`File not found: ${resolved}`);
  }

  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Path is not a file: ${resolved}`);
  }

  const oauth2Client = getAuthorizedClient();
  const drive = google.drive({ version: 'v3', auth: oauth2Client });

  const name = file_name || path.basename(resolved);
  const mimeType = getMimeType(resolved);

  // Upload
  const uploadRes = await drive.files.create({
    requestBody: { name, mimeType },
    media: { mimeType, body: fs.createReadStream(resolved) },
    fields: 'id,name',
  });

  const fileId = uploadRes.data.id;

  // Make publicly readable (anyone with the link)
  await drive.permissions.create({
    fileId,
    requestBody: { role: 'reader', type: 'anyone' },
  });

  // Fetch the shareable links
  const meta = await drive.files.get({
    fileId,
    fields: 'webViewLink,webContentLink',
  });

  return {
    success: true,
    name,
    file_id: fileId,
    view_link: meta.data.webViewLink,
    download_link: meta.data.webContentLink,
    size_bytes: stat.size,
  };
}

module.exports = { definition, handler, runAuthFlow };
