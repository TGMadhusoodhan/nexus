'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

const HOME = os.homedir();

function assertUnderHome(filePath) {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(HOME + path.sep) && resolved !== HOME) {
    throw new Error(`Path must be under home directory (~). Got: ${resolved}`);
  }
  return resolved;
}

// ── readFile ──────────────────────────────────────────────────────────────────

const readFileDefinition = {
  name: 'readFile',
  description: 'Read the contents of any file and return it as a string.',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Absolute or home-relative path to the file' },
    },
    required: ['path'],
  },
};

async function readFileHandler({ path: filePath }) {
  const resolved = path.resolve(filePath.replace(/^~/, HOME));
  const content = fs.readFileSync(resolved, 'utf8');
  return { content, path: resolved };
}

// ── writeFile ─────────────────────────────────────────────────────────────────

const writeFileDefinition = {
  name: 'writeFile',
  description: 'Write content to a file. Only paths under ~/ are allowed.',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path (must be under ~/)' },
      content: { type: 'string', description: 'Content to write' },
    },
    required: ['path', 'content'],
  },
};

async function writeFileHandler({ path: filePath, content }) {
  const resolved = assertUnderHome(filePath.replace(/^~/, HOME));
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  fs.writeFileSync(resolved, content, 'utf8');
  return { success: true, path: resolved, bytes: Buffer.byteLength(content, 'utf8') };
}

// ── listDir ───────────────────────────────────────────────────────────────────

const listDirDefinition = {
  name: 'listDir',
  description: 'List filenames in a directory.',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Directory path' },
    },
    required: ['path'],
  },
};

async function listDirHandler({ path: dirPath }) {
  const resolved = path.resolve(dirPath.replace(/^~/, HOME));
  const entries = fs.readdirSync(resolved, { withFileTypes: true });
  return {
    path: resolved,
    entries: entries.map(e => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' })),
  };
}

// ── patchFile ─────────────────────────────────────────────────────────────────

const patchFileDefinition = {
  name: 'patchFile',
  description: 'Replace a unique string in a file with a new string. Errors if old_str appears zero or more than once.',
  input_schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'File path (must be under ~/)' },
      old_str: { type: 'string', description: 'Exact string to find (must appear exactly once)' },
      new_str: { type: 'string', description: 'Replacement string' },
    },
    required: ['path', 'old_str', 'new_str'],
  },
};

async function patchFileHandler({ path: filePath, old_str, new_str }) {
  const resolved = assertUnderHome(filePath.replace(/^~/, HOME));
  const original = fs.readFileSync(resolved, 'utf8');

  const occurrences = original.split(old_str).length - 1;
  if (occurrences === 0) throw new Error(`old_str not found in ${resolved}`);
  if (occurrences > 1) throw new Error(`old_str appears ${occurrences} times — must be unique`);

  const patched = original.replace(old_str, new_str);
  fs.writeFileSync(resolved, patched, 'utf8');
  return { success: true, path: resolved };
}

module.exports = {
  definitions: [readFileDefinition, writeFileDefinition, listDirDefinition, patchFileDefinition],
  handlers: {
    readFile: readFileHandler,
    writeFile: writeFileHandler,
    listDir: listDirHandler,
    patchFile: patchFileHandler,
  },
};
