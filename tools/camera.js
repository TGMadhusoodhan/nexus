'use strict';

const { execFile } = require('child_process');
const { promisify } = require('util');
const path = require('path');
const os = require('os');
const fs = require('fs');
const platform = require('../lib/platform');

const execAsync = promisify(execFile);
const PHOTOS_DIR = path.join(os.homedir(), 'Pictures', 'NEXUS');

const definition = {
  name: 'camera_capture',
  description:
    'Take a photo using the laptop webcam. ' +
    'Saves to ~/Pictures/NEXUS/ by default. ' +
    'Set upload_to_drive=true to upload to Google Drive and get a shareable link ' +
    '(useful for sending photos via WhatsApp).',
  input_schema: {
    type: 'object',
    properties: {
      upload_to_drive: {
        type: 'boolean',
        description: 'Upload to Google Drive and return a shareable link (default false)',
      },
      device: {
        type: 'string',
        description: 'Video device path (default /dev/video0)',
      },
    },
  },
};
definition._tier = 'tier1';

async function handler({ upload_to_drive = false, device = '/dev/video0' } = {}) {
  fs.mkdirSync(PHOTOS_DIR, { recursive: true });

  const filename = `photo_${Date.now()}.jpg`;
  const outPath = path.join(PHOTOS_DIR, filename);

  try {
    const inputArgs = platform.cameraArgs(device);
    await execAsync('ffmpeg', [
      ...inputArgs,
      '-frames:v', '1',
      '-q:v', '2',
      '-y',
      outPath,
    ], { timeout: 15_000 });
  } catch (err) {
    return {
      success: false,
      error: `Camera capture failed: ${err.message}. Check that the webcam is connected and not in use by another app.`,
    };
  }

  if (upload_to_drive) {
    try {
      const { handler: gdriveHandler } = require('./gdrive');
      const result = await gdriveHandler({ file_path: outPath, file_name: filename });
      fs.unlink(outPath, () => {});
      return { success: true, ...result };
    } catch (err) {
      // Drive failed — keep the local file and report both outcomes
      return {
        success: true,
        path: outPath,
        note: `Saved locally — Drive upload failed: ${err.message}`,
      };
    }
  }

  return { success: true, path: outPath, filename };
}

module.exports = { definition, handler };
