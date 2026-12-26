'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const FIXTURES_ROOT = path.resolve(__dirname, '../fixtures');

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

function serveStatic(req, res, opts) {
  const urlObj = new URL(req.url, 'http://127.0.0.1');
  let pathname = decodeURIComponent(urlObj.pathname);

  if (pathname === '/env-origins.js' && opts.getOrigins) {
    const origins = opts.getOrigins();
    const body = `window.__TDD_ORIGINS = ${JSON.stringify(origins)};
`;
    res.writeHead(200, {
      'Content-Type': 'application/javascript; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(body);
    return;
  }

  if (pathname === '/') pathname = '/pages/index.html';
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.join(FIXTURES_ROOT, safePath);
  if (!fullPath.startsWith(FIXTURES_ROOT) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found: ' + pathname);
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  const mime = MIME_MAP[ext] || 'application/octet-stream';
  const stat = fs.statSync(fullPath);
  const headers = {
    'Content-Type': mime,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'no-store',
  };

  if (opts.cors === true) {
    headers['Access-Control-Allow-Origin'] = '*';
    headers['Access-Control-Allow-Methods'] = 'GET, HEAD, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Range, Origin, Accept';
    headers['Access-Control-Expose-Headers'] = 'Content-Range, Content-Length, Accept-Ranges';
    headers['Timing-Allow-Origin'] = '*';
    headers['Cross-Origin-Resource-Policy'] = 'cross-origin';
  }
  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  if (req.headers.range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
    if (m) {
      const start = m[1] ? parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
      if (start <= end && start < stat.size) {
        headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
        headers['Content-Length'] = String(end - start + 1);
        res.writeHead(206, headers);
        fs.createReadStream(fullPath, { start, end }).pipe(res);
        return;
      }
    }
  }

  headers['Content-Length'] = String(stat.size);
  res.writeHead(200, headers);
  fs.createReadStream(fullPath).pipe(res);
}

function listenServer(server, port) {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.removeListener('error', reject);
      const addr = server.address();
      resolve(addr.port);
    });
  });
}

async function startFixtureServers(opts = {}) {
  let origins = {};
  const srvMain = http.createServer((req, res) => serveStatic(req, res, { cors: false, getOrigins: () => origins }));
  const srvNoCors = http.createServer((req, res) => serveStatic(req, res, { cors: false }));
  const srvCors = http.createServer((req, res) => serveStatic(req, res, { cors: true }));

  const portMain = await listenServer(srvMain, Number(opts.portMain || process.env.SVI_TDD_PORT_MAIN || 0));
  const portNoCors = await listenServer(srvNoCors, Number(opts.portNoCors || process.env.SVI_TDD_PORT_NOCORS || 0));
  const portCors = await listenServer(srvCors, Number(opts.portCors || process.env.SVI_TDD_PORT_CORS || 0));

  origins = {
    sameOrigin: `http://127.0.0.1:${portMain}`,
    crossNoCors: `http://127.0.0.1:${portNoCors}`,
    crossCors: `http://127.0.0.1:${portCors}`,
  };

  return {
    origins,
    async close() {
      await Promise.all([srvMain, srvNoCors, srvCors].map((s) => new Promise((r) => s.close(() => r()))));
    },
  };
}

module.exports = { startFixtureServers, FIXTURES_ROOT };

if (require.main === module) {
  startFixtureServers({
    portMain: Number(process.env.SVI_TDD_PORT_MAIN || 8780),
    portNoCors: Number(process.env.SVI_TDD_PORT_NOCORS || 8781),
    portCors: Number(process.env.SVI_TDD_PORT_CORS || 8782),
  }).then(({ origins }) => {
    console.log('[fixture-server] Multi-origin TDD sandbox ready:', origins);
    console.log('[fixture-server] Open:', origins.sameOrigin + '/pages/index.html');
  });
}
