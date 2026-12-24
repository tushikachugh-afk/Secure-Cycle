
'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const {
  VALID_DEVICE_STATUSES,
  initDatabase,
  createDeviceRecord,
  updateDeviceStatus,
  listDevices,
  listReports,
  getDashboardStats,
  issueCertificateWithSolana,
  submitThirdPartyReport,
  getCertificateById,
  listCertificates,
  verifyCertificateCandidate,
  verifyEntireChain
} = require('./src/db');

const {
  PHONE_MODELS,
  SANITIZATION_METHODS,
  VERIFIED_PROVIDERS,
  calculateValuation
} = require('./src/catalog');

const { getSolanaConfigSummary } = require('./src/solana');

const PORT = Number(process.env.PORT || 3456);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.SECURECYCLE_DB ||
  path.join(__dirname, 'data', 'securecycle.db');

const PUBLIC_DIR = path.join(__dirname, 'public');
const FRONTEND_DIR = path.join(__dirname, 'frontend');

const db = initDatabase(DB_PATH);

// Demo-only admin session. Not production authentication.
let adminUsername = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon'
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload, null, 2);

  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });

  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on('data', (chunk) => {
      total += chunk.length;

      if (total > 1024 * 1024) {
        reject(new Error('Request payload too large.'));
        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('Invalid JSON body.'));
      }
    });

    req.on('error', reject);
  });
}

function serveStatic(res, pathname) {
  let baseDir = PUBLIC_DIR;
  let targetRel = pathname;

  if (pathname === '/frontend' || pathname === '/frontend/') {
    baseDir = FRONTEND_DIR;
    targetRel = '/index.html';
  } else if (pathname.startsWith('/frontend/')) {
    baseDir = FRONTEND_DIR;
    targetRel = pathname.slice('/frontend'.length);
  } else if (pathname === '/') {
    targetRel = '/index.html';
  } else if (pathname === '/home' || pathname === '/home/') {
    targetRel = '/home.html';
  } else if (
    pathname === '/ledger' ||
    pathname === '/secureledger'
  ) {
    targetRel = '/ledger.html';
  } else if (pathname === '/verify') {
    targetRel = '/verify.html';
  }

  const root = path.resolve(baseDir);
  const resolved = path.resolve(root, `.${targetRel}`);

  if (
    resolved !== root &&
    !resolved.startsWith(root + path.sep)
  ) {
    sendJson(res, 403, { error: 'Forbidden' });
    return;
  }

  fs.readFile(resolved, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        sendJson(res, 404, { error: 'Not found' });
      } else {
        sendJson(res, 500, {
          error: 'Failed to read static asset'
        });
      }

      return;
    }

    const ext = path.extname(resolved).toLowerCase();

    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] ||
        'application/octet-stream',
      'Cache-Control': 'no-cache'
    });

    res.end(content);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(
    req.url,
    `http://${req.headers.host || 'localhost'}`
  );

  const pathname = url.pathname;
  const method = req.method || 'GET';

  try {

    // ADMIN LOGIN - DEMO ONLY
    if (
      method === 'POST' &&
      pathname === '/api/admin/login'
    ) {
      const body = await readJsonBody(req);
      const username = String(body.username || '').trim();

      if (username.toLowerCase() !== 'admin') {
        return sendJson(res, 401, {
          error: 'Use admin as the demo username.'
        });
      }

      adminUsername = username;

      return sendJson(res, 200, {
        authenticated: true,
        username: adminUsername
      });
    }

    // ADMIN LOGOUT
    if (
      method === 'POST' &&
      pathname === '/api/admin/logout'
    ) {
      adminUsername = null;

      return sendJson(res, 200, {
        success: true
      });
    }

    // ADMIN SESSION STATUS
    if (
      method === 'GET' &&
      pathname === '/api/admin/session'
    ) {
      return sendJson(res, 200, {
        authenticated: Boolean(adminUsername),
        username: adminUsername
      });
    }

    // HEALTH CHECK
    if (
      method === 'GET' &&
      pathname === '/api/health'
    ) {
      const chain = verifyEntireChain(db);

      return sendJson(res, 200, {
        status: 'ok',
        database: path.basename(DB_PATH),
        blocks: chain.blockCount,
        chainValid: chain.valid,
        solana: getSolanaConfigSummary()
      });
    }

    // DASHBOARD
    if (
      method === 'GET' &&
      pathname === '/api/dashboard'
    ) {
      return sendJson(res, 200, getDashboardStats(db));
    }

    // SOLANA STATUS
    if (
      method === 'GET' &&
      pathname === '/api/solana/status'
    ) {
      return sendJson(res, 200, getSolanaConfigSummary());
    }

    // CATALOG
    if (
      method === 'GET' &&
      pathname === '/api/catalog'
    ) {
      return sendJson(res, 200, {
        models: PHONE_MODELS,
        sanitizationMethods: SANITIZATION_METHODS,
        providers: VERIFIED_PROVIDERS,
        statuses: VALID_DEVICE_STATUSES
      });
    }

    // ESTIMATE
    if (
      method === 'GET' &&
      pathname === '/api/estimate'
    ) {
      const model =
        url.searchParams.get('model') || 'iphone-14';

      const condition =
        url.searchParams.get('condition') || 'Working';

      const dataInside =
        url.searchParams.get('dataInside') || 'No';

      return sendJson(
        res,
        200,
        calculateValuation(model, condition, dataInside)
      );
    }

    // COMPLETE APPLICATION STATE
    if (
      method === 'GET' &&
      pathname === '/api/state'
    ) {
      const devices = listDevices(db);
      const certificates = listCertificates(db);
      const reports = listReports(db);

      const blocks = db.prepare(
        `SELECT * FROM ledger_blocks ORDER BY block_index ASC`
      ).all();

      const audit = db.prepare(
        `SELECT * FROM audit_log ORDER BY id DESC LIMIT 50`
      ).all();

      return sendJson(res, 200, {
        dashboard: getDashboardStats(db),

        catalog: {
          models: PHONE_MODELS,
          sanitizationMethods: SANITIZATION_METHODS,
          providers: VERIFIED_PROVIDERS,
          statuses: VALID_DEVICE_STATUSES
        },

        devices,
        reports,
        certificates,
        blocks,
        audit
      });
    }

    // GET PICKUPS
    if (
      method === 'GET' &&
      pathname === '/api/pickups'
    ) {
      return sendJson(res, 200, {
        pickups: listDevices(db)
      });
    }

    // CREATE PICKUP
    if (
      method === 'POST' &&
      pathname === '/api/pickups'
    ) {
      const body = await readJsonBody(req);
      const device = createDeviceRecord(db, body);

      return sendJson(res, 201, { device });
    }

    // UPDATE PICKUP STATUS
    if (
      method === 'PATCH' &&
      /^\/api\/pickups\/[^/]+\/status$/.test(pathname)
    ) {
      const id = decodeURIComponent(
        pathname.split('/')[3]
      );

      const body = await readJsonBody(req);
      const device = updateDeviceStatus(db, id, body.status);

      return sendJson(res, 200, { device });
    }

    // GET REPORTS
    if (
      method === 'GET' &&
      pathname === '/api/reports'
    ) {
      return sendJson(res, 200, {
        reports: listReports(db)
      });
    }

    // SUBMIT REPORT
    if (
      method === 'POST' &&
      pathname === '/api/reports'
    ) {
      const body = await readJsonBody(req);
      const result = await submitThirdPartyReport(db, body);

      return sendJson(res, 201, result);
    }

    // GET CERTIFICATES
    if (
      method === 'GET' &&
      pathname === '/api/certificates'
    ) {
      return sendJson(res, 200, {
        certificates: listCertificates(db)
      });
    }

    // CREATE CERTIFICATE
    if (
      method === 'POST' &&
      pathname === '/api/certificates'
    ) {
      const body = await readJsonBody(req);

      const result = await issueCertificateWithSolana(
        db,
        body
      );

      return sendJson(res, 201, result);
    }

    // GET SINGLE CERTIFICATE
    if (
      method === 'GET' &&
      pathname.startsWith('/api/certificates/')
    ) {
      const id = decodeURIComponent(
        pathname.slice('/api/certificates/'.length)
      );

      const certificate = getCertificateById(db, id);

      if (!certificate) {
        return sendJson(res, 404, {
          error: 'Certificate not found'
        });
      }

      return sendJson(res, 200, { certificate });
    }

    // VERIFY CERTIFICATE
    if (
      method === 'POST' &&
      pathname === '/api/verify'
    ) {
      const body = await readJsonBody(req);
      const result = verifyCertificateCandidate(db, body);

      return sendJson(res, 200, result);
    }

    // GET LEDGER
    if (
      method === 'GET' &&
      pathname === '/api/ledger'
    ) {
      const blocks = db.prepare(
        `SELECT * FROM ledger_blocks ORDER BY block_index ASC`
      ).all();

      const certificates = listCertificates(db);

      return sendJson(res, 200, {
        blocks,
        certificates,
        solana: getSolanaConfigSummary()
      });
    }

    // VERIFY LEDGER
    if (
      method === 'GET' &&
      pathname === '/api/ledger/verify'
    ) {
      return sendJson(res, 200, verifyEntireChain(db));
    }

    // AUDIT LOG
    if (
      method === 'GET' &&
      pathname === '/api/audit'
    ) {
      const audit = db.prepare(
        `SELECT * FROM audit_log ORDER BY id DESC LIMIT 60`
      ).all();

      return sendJson(res, 200, { audit });
    }

    // STATIC FRONTEND FILES
    if (method === 'GET') {
      return serveStatic(res, pathname);
    }

    sendJson(res, 404, {
      error: 'Route not found'
    });

  } catch (err) {
    sendJson(res, 400, {
      error: err.message || 'Bad request'
    });
  }
});

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    const sol = getSolanaConfigSummary();

    console.log(
      `SecureCycle server listening at http://${HOST}:${PORT}`
    );

    console.log(
      'Public pages: / | /home | /ledger | /verify | /frontend'
    );

    console.log(`SQLite ledger database: ${DB_PATH}`);
    console.log(`Solana anchoring mode: ${sol.modeLabel}`);
  });
}

module.exports = { server, db };
