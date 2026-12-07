'use strict';

const https = require('https');
const { execFile } = require('child_process');
const { promisify } = require('util');
const platform = require('../lib/platform');

const execAsync = promisify(execFile);

const CACHE_TTL = 5 * 60 * 1000;
let _cache = null;
let _cacheTime = 0;

function httpsGet(url) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (fn, val) => { if (!done) { done = true; fn(val); } };

    const timer = setTimeout(() => finish(reject, new Error('Request timed out')), 8000);

    const req = https.get(url, res => {
      if (res.statusCode !== 200) {
        clearTimeout(timer);
        res.resume();
        return finish(reject, new Error(`HTTP ${res.statusCode}`));
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('error', err => { clearTimeout(timer); finish(reject, err); });
      res.on('end', () => {
        clearTimeout(timer);
        try { finish(resolve, JSON.parse(Buffer.concat(chunks).toString())); }
        catch (e) { finish(reject, e); }
      });
    });

    req.on('error', err => { clearTimeout(timer); finish(reject, err); });
  });
}

async function fromIpInfo() {
  const d = await httpsGet('https://ipinfo.io/json');
  const [lat, lon] = (d.loc || '0,0').split(',').map(Number);
  return { city: d.city, region: d.region, country: d.country, lat, lon, isp: d.org, ip: d.ip };
}

async function fromIpApi() {
  const d = await httpsGet('https://ip-api.com/json/?fields=status,country,regionName,city,lat,lon,isp,query');
  if (d.status !== 'success') throw new Error('ip-api returned failure');
  return { city: d.city, region: d.regionName, country: d.country, lat: d.lat, lon: d.lon, isp: d.isp, ip: d.query };
}

async function getIpLocation() {
  // Try providers in order, return first success
  for (const fn of [fromIpInfo, fromIpApi]) {
    try { return await fn(); } catch {}
  }
  throw new Error('All geolocation providers failed.');
}

async function scanWifi() {
  if (!platform.IS_LINUX) return [];
  try {
    const { stdout } = await execAsync(
      'nmcli', ['-t', '-f', 'BSSID,SIGNAL,SSID', 'device', 'wifi', 'list'],
      { timeout: 8000 }
    );
    return stdout.trim().split('\n').filter(Boolean).map(line => {
      // nmcli -t escapes colons in field values as \:
      const unescaped = line.replace(/\\:/g, '\x00');
      const parts = unescaped.split(':');
      const restore = s => s.replace(/\x00/g, ':');
      return {
        bssid: restore(parts[0]),
        signal: parseInt(parts[1], 10),
        ssid: restore(parts.slice(2).join(':')),
      };
    }).filter(n => !isNaN(n.signal)).sort((a, b) => b.signal - a.signal).slice(0, 5);
  } catch {
    return [];
  }
}

const definition = {
  name: 'get_location',
  description:
    'Get the current approximate location of the laptop using IP geolocation (city-level accuracy). ' +
    'Also lists nearby WiFi networks for context. Result is cached for 5 minutes.',
  input_schema: { type: 'object', properties: {} },
};

async function handler() {
  const now = Date.now();
  if (_cache && now - _cacheTime < CACHE_TTL) return _cache;

  const [ipLoc, wifi] = await Promise.all([getIpLocation(), scanWifi()]);

  const result = {
    method: 'ip_geolocation',
    accuracy: 'city-level (~1–20km)',
    ...ipLoc,
    nearby_wifi: wifi.map(n => ({ ssid: n.ssid, signal_percent: n.signal })),
  };

  _cache = result;
  _cacheTime = now;
  return result;
}

// Used by lib/context.js — never throws, returns stale cache on error.
async function getCached() {
  const now = Date.now();
  if (_cache && now - _cacheTime < CACHE_TTL) return _cache;
  try { return await handler(); } catch { return _cache || null; }
}

module.exports = { definition, handler, getCached };
