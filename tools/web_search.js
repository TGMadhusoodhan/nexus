'use strict';

const https = require('https');
const querystring = require('querystring');

const definition = {
  name: 'web_search',
  description: 'Search the web using DuckDuckGo (free, no API key) and return the top results.',
  input_schema: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Search query' },
    },
    required: ['query'],
  },
};

function httpsPost(hostname, path, body, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { hostname, path, method: 'POST', headers },
      res => {
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      }
    );
    req.on('error', reject);
    req.setTimeout(12_000, () => req.destroy(new Error('Request timed out')));
    req.write(body);
    req.end();
  });
}

function parseResults(html) {
  const results = [];

  // DuckDuckGo HTML: each result block starts with class="result results_links"
  // We extract title, URL, and snippet using targeted regex patterns.
  const blockRe = /<a[^>]+class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snippetRe = /<a[^>]+class="result__snippet"[^>]*>([\s\S]*?)<\/a>/g;
  const urlRe = /<a[^>]+class="result__url"[^>]*>([\s\S]*?)<\/a>/g;

  const titles = [];
  const hrefs = [];
  const snippets = [];
  const displayUrls = [];

  let m;

  while ((m = blockRe.exec(html)) !== null) {
    hrefs.push(m[1]);
    titles.push(stripTags(m[2]).trim());
  }

  while ((m = snippetRe.exec(html)) !== null) {
    snippets.push(stripTags(m[1]).trim());
  }

  while ((m = urlRe.exec(html)) !== null) {
    displayUrls.push(stripTags(m[1]).trim());
  }

  const count = Math.min(hrefs.length, 5);
  for (let i = 0; i < count; i++) {
    const href = hrefs[i];
    // DDG wraps outbound links — unwrap uddg= param if present
    let url = href;
    try {
      const u = new URL(href.startsWith('//') ? 'https:' + href : href);
      const uddg = u.searchParams.get('uddg');
      if (uddg) url = decodeURIComponent(uddg);
    } catch {}

    results.push({
      title: titles[i] || '',
      url,
      description: snippets[i] || displayUrls[i] || '',
    });
  }

  return results;
}

function stripTags(s) {
  return s.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ');
}

async function handler({ query }) {
  const body = querystring.stringify({ q: query, b: '', kl: '' });

  const html = await httpsPost(
    'html.duckduckgo.com',
    '/html/',
    body,
    {
      'Content-Type': 'application/x-www-form-urlencoded',
      'Content-Length': Buffer.byteLength(body),
      'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0 Safari/537.36',
      'Accept': 'text/html,application/xhtml+xml',
      'Accept-Language': 'en-US,en;q=0.9',
    }
  );

  const results = parseResults(html);

  if (!results.length) {
    return { query, results: [], note: 'No results parsed — DDG may have changed their HTML.' };
  }

  return { query, results };
}

module.exports = { definition, handler };
