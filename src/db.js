'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { computePayloadHash, computeBlockHash, computeHashDiff } = require('./crypto');
const { calculateValuation, VERIFIED_PROVIDERS, SANITIZATION_METHODS } = require('./catalog');
const { buildSimulatedAnchor, anchorHashToSolanaDevnet, getSolanaConfigSummary } = require('./solana');

const GENESIS_PREV_HASH = '0'.repeat(64);
const VALID_DEVICE_STATUSES = ['Pickup Scheduled', 'Picked Up', 'Wiped', 'Certified'];

function ensureColumn(db, table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function initDatabase(dbPath) {
  const dir = path.dirname(dbPath);
  fs.mkdirSync(dir, { recursive: true });

  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode = WAL;`);
  db.exec(`PRAGMA foreign_keys = ON;`);

  db.exec(`
    CREATE TABLE IF NOT EXISTS device_records (
      id TEXT PRIMARY KEY,
      owner_name TEXT NOT NULL,
      owner_contact TEXT NOT NULL,
      phone_model TEXT NOT NULL,
      device_condition TEXT NOT NULL,
      data_still_inside INTEGER NOT NULL,
      parts_value_inr INTEGER NOT NULL,
      trust_premium_inr INTEGER NOT NULL,
      total_estimate_inr INTEGER NOT NULL,
      provider_name TEXT NOT NULL,
      pickup_city TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'Pickup Scheduled',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ledger_blocks (
      block_index INTEGER PRIMARY KEY,
      timestamp TEXT NOT NULL,
      certificate_id TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      previous_hash TEXT NOT NULL,
      block_hash TEXT NOT NULL,
      note TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS certificates (
      certificate_id TEXT PRIMARY KEY,
      device_record_id TEXT NOT NULL,
      owner_name TEXT NOT NULL,
      device_model TEXT NOT NULL,
      device_condition TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      report_reference TEXT NOT NULL,
      sanitization_method TEXT NOT NULL,
      completion_date TEXT NOT NULL,
      value_estimate_inr INTEGER NOT NULL,
      trust_premium_inr INTEGER NOT NULL,
      canonical_payload TEXT NOT NULL,
      payload_hash TEXT NOT NULL,
      block_index INTEGER NOT NULL UNIQUE,
      issued_at TEXT NOT NULL,
      solana_signature TEXT,
      solana_cluster TEXT DEFAULT 'devnet',
      solana_status TEXT DEFAULT 'SIMULATED',
      solana_tx_url TEXT,
      solana_memo TEXT,
      solana_slot INTEGER,
      evidence_notes TEXT DEFAULT '',
      FOREIGN KEY (device_record_id) REFERENCES device_records(id),
      FOREIGN KEY (block_index) REFERENCES ledger_blocks(block_index)
    );

    CREATE TABLE IF NOT EXISTS sanitization_reports (
      report_id TEXT PRIMARY KEY,
      device_record_id TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      report_reference TEXT NOT NULL,
      sanitization_method TEXT NOT NULL,
      completion_date TEXT NOT NULL,
      notes TEXT DEFAULT '',
      certificate_id TEXT,
      created_at TEXT NOT NULL,
      FOREIGN KEY (device_record_id) REFERENCES device_records(id),
      FOREIGN KEY (certificate_id) REFERENCES certificates(certificate_id)
    );

    CREATE TABLE IF NOT EXISTS audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      event_type TEXT NOT NULL,
      certificate_id TEXT,
      result TEXT NOT NULL,
      details TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safe migrations for any existing DB created before Solana/reports upgrade.
  ensureColumn(db, 'certificates', 'solana_signature', 'TEXT');
  ensureColumn(db, 'certificates', 'solana_cluster', "TEXT DEFAULT 'devnet'");
  ensureColumn(db, 'certificates', 'solana_status', "TEXT DEFAULT 'SIMULATED'");
  ensureColumn(db, 'certificates', 'solana_tx_url', 'TEXT');
  ensureColumn(db, 'certificates', 'solana_memo', 'TEXT');
  ensureColumn(db, 'certificates', 'solana_slot', 'INTEGER');
  ensureColumn(db, 'certificates', 'evidence_notes', "TEXT DEFAULT ''");

  seedIfEmpty(db);
  backfillSolanaAndReports(db);
  return db;
}

function logAudit(db, eventType, certificateId, result, details) {
  db.prepare(`
    INSERT INTO audit_log (event_type, certificate_id, result, details, created_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(eventType, certificateId || null, result, details, new Date().toISOString());
}

function nextSequence(db, table, prefix, year = 2026) {
  const row = db.prepare(`SELECT COUNT(*) AS cnt FROM ${table}`).get();
  const num = Number(row.cnt || 0) + 1;
  return `${prefix}-${year}-${String(num).padStart(4, '0')}`;
}

function appendBlock(db, { timestamp, certificateId, payloadHash, note }) {
  const tip = db.prepare(`SELECT block_index, block_hash FROM ledger_blocks ORDER BY block_index DESC LIMIT 1`).get();
  const blockIndex = tip ? Number(tip.block_index) + 1 : 0;
  const previousHash = tip ? tip.block_hash : GENESIS_PREV_HASH;
  const blockHash = computeBlockHash({
    blockIndex,
    timestamp,
    certificateId,
    payloadHash,
    previousHash
  });

  db.prepare(`
    INSERT INTO ledger_blocks (block_index, timestamp, certificate_id, payload_hash, previous_hash, block_hash, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(blockIndex, timestamp, certificateId, payloadHash, previousHash, blockHash, note);

  return { blockIndex, timestamp, certificateId, payloadHash, previousHash, blockHash, note };
}

function createDeviceRecord(db, input) {
  const valuation = calculateValuation(input.phoneModel, input.condition, input.dataStillInside);
  const id = nextSequence(db, 'device_records', 'DEV');
  const createdAt = input.createdAt || new Date().toISOString();
  const providerName = String(input.providerName || VERIFIED_PROVIDERS[0]).trim();
  const ownerName = String(input.ownerName || '').trim();
  const ownerContact = String(input.ownerContact || '').trim();
  const pickupCity = String(input.pickupCity || '').trim();
  const status = VALID_DEVICE_STATUSES.includes(input.status) ? input.status : 'Pickup Scheduled';

  if (!ownerName) {
    throw new Error('Owner name is required.');
  }
  if (!ownerContact) {
    throw new Error('Contact email or phone is required.');
  }

  db.prepare(`
    INSERT INTO device_records (
      id, owner_name, owner_contact, phone_model, device_condition, data_still_inside,
      parts_value_inr, trust_premium_inr, total_estimate_inr, provider_name, pickup_city, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    ownerName,
    ownerContact,
    valuation.modelName,
    valuation.condition,
    valuation.dataStillInside ? 1 : 0,
    valuation.partsValueInr,
    valuation.trustPremiumInr,
    valuation.totalEstimatedInr,
    providerName,
    pickupCity,
    status,
    createdAt
  );

  logAudit(db, 'PICKUP_CREATED', null, 'OK', `Device booking ${id} created for ${valuation.modelName} (${ownerName}).`);
  return db.prepare(`SELECT * FROM device_records WHERE id = ?`).get(id);
}

function updateDeviceStatus(db, deviceId, status) {
  const normalized = String(status || '').trim();

  if (!VALID_DEVICE_STATUSES.includes(normalized)) {
    throw new Error(`Invalid status. Use one of: ${VALID_DEVICE_STATUSES.join(', ')}`);
  }

  const existing = db.prepare(
    `SELECT * FROM device_records WHERE id = ?`
  ).get(deviceId);

  if (!existing) {
    throw new Error(`Device record ${deviceId} not found.`);
  }

  if (normalized === 'Wiped' || normalized === 'Certified') {
    throw new Error(
      'Wiped and Certified statuses can only be assigned through the verified sanitization report and certificate workflow.'
    );
  }

  if (existing.status === 'Certified') {
    throw new Error('A certified device cannot be moved to another status.');
  }

  db.prepare(
    `UPDATE device_records SET status = ? WHERE id = ?`
  ).run(normalized, deviceId);

  logAudit(
    db,
    'STATUS_UPDATED',
    null,
    'OK',
    `${deviceId} status changed: ${existing.status} → ${normalized}.`
  );

  return db.prepare(
    `SELECT * FROM device_records WHERE id = ?`
  ).get(deviceId);
}

function listDevices(db) {
  return db.prepare(`
    SELECT
      d.*,
      (SELECT c.certificate_id FROM certificates c WHERE c.device_record_id = d.id ORDER BY c.block_index DESC LIMIT 1) AS certificate_id,
      (SELECT r.report_id FROM sanitization_reports r WHERE r.device_record_id = d.id ORDER BY r.created_at DESC LIMIT 1) AS report_id
    FROM device_records d
    ORDER BY d.created_at DESC
  `).all();
}

function listReports(db) {
  return db.prepare(`
    SELECT
      r.*,
      d.owner_name,
      d.phone_model,
      d.device_condition,
      c.payload_hash,
      c.solana_status,
      c.solana_tx_url
    FROM sanitization_reports r
    LEFT JOIN device_records d ON d.id = r.device_record_id
    LEFT JOIN certificates c ON c.certificate_id = r.certificate_id
    ORDER BY r.created_at DESC
  `).all();
}

function getDashboardStats(db) {
  const devices = db.prepare(`SELECT status FROM device_records`).all();
  const totalDevices = devices.length;
  const certified = devices.filter((d) => d.status === 'Certified' || d.status === 'Sanitized & Certified').length;
  const wiped = devices.filter((d) => d.status === 'Wiped' || d.status === 'Certified' || d.status === 'Sanitized & Certified').length;
  const pending = devices.filter((d) => d.status === 'Pickup Scheduled' || d.status === 'Picked Up').length;

  const certRows = db.prepare(`SELECT solana_status FROM certificates`).all();
  const liveAnchors = certRows.filter((c) => c.solana_status === 'CONFIRMED_DEVNET').length;
  const simulatedAnchors = certRows.length - liveAnchors;

  const blockCount = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM ledger_blocks`).get().cnt || 0);
  const reportCount = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM sanitization_reports`).get().cnt || 0);

  return {
    totalDevices,
    wiped,
    certified,
    pending,
    totalCertificates: certRows.length,
    totalBlocks: blockCount,
    totalReports: reportCount,
    liveAnchors,
    simulatedAnchors,
    solana: getSolanaConfigSummary()
  };
}

function issueCertificateSync(db, input, solanaOverride = null) {
  const deviceRecordId = String(input.deviceRecordId || '').trim();
  let device = deviceRecordId
    ? db.prepare(`SELECT * FROM device_records WHERE id = ?`).get(deviceRecordId)
    : null;

  if (!device) {
    device = createDeviceRecord(db, {
      ownerName: input.ownerName,
      ownerContact: input.ownerContact || 'demo@securecycle.local',
      phoneModel: input.deviceModel || 'Apple iPhone 14',
      condition: input.deviceCondition || 'Working',
      dataStillInside: input.dataStillInside === undefined ? 'No' : input.dataStillInside,
      providerName: input.providerName || VERIFIED_PROVIDERS[0],
      pickupCity: input.pickupCity || 'Bengaluru',
      status: 'Wiped'
    });
  }

  const certificateId = nextSequence(db, 'certificates', 'SC');
  const issuedAt = input.issuedAt || new Date().toISOString();
  const reportReference =
    String(input.reportReference || '').trim() ||
    `RPT-${certificateId.replace('SC-', '')}-DEMO`;
  const sanitizationMethod = String(input.sanitizationMethod || SANITIZATION_METHODS[0]).trim();
  const providerName = String(input.providerName || device.provider_name || VERIFIED_PROVIDERS[0]).trim();
  const completionDate = String(input.completionDate || new Date().toISOString().slice(0, 10)).trim();
  const evidenceNotes = String(input.notes || input.evidenceNotes || '').trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(completionDate)) {
    throw new Error('Completion date must use YYYY-MM-DD format.');
  }

  const fields = {
    certificateId,
    completionDate,
    deviceCondition: input.deviceCondition || device.device_condition,
    deviceModel: input.deviceModel || device.phone_model,
    deviceRecordId: device.id,
    ownerName: input.ownerName || device.owner_name,
    providerName,
    reportReference,
    sanitizationMethod,
    trustPremiumInr: Number(input.trustPremiumInr ?? device.trust_premium_inr),
    valueEstimateInr: Number(input.valueEstimateInr ?? device.total_estimate_inr)
  };

  const { canonicalPayload, payloadHash } = computePayloadHash(fields);

  db.exec('BEGIN IMMEDIATE');
  try {
    const block = appendBlock(db, {
      timestamp: issuedAt,
      certificateId,
      payloadHash,
      note: `DEMO certificate issued for ${fields.deviceModel} (${fields.completionDate})`
    });

    const solana =
      solanaOverride ||
      buildSimulatedAnchor({
        certificateId,
        payloadHash,
        blockIndex: block.blockIndex
      });

    db.prepare(`
      INSERT INTO certificates (
        certificate_id, device_record_id, owner_name, device_model, device_condition,
        provider_name, report_reference, sanitization_method, completion_date,
        value_estimate_inr, trust_premium_inr, canonical_payload, payload_hash, block_index, issued_at,
        solana_signature, solana_cluster, solana_status, solana_tx_url, solana_memo, solana_slot, evidence_notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      certificateId,
      fields.deviceRecordId,
      fields.ownerName,
      fields.deviceModel,
      fields.deviceCondition,
      fields.providerName,
      fields.reportReference,
      fields.sanitizationMethod,
      fields.completionDate,
      fields.valueEstimateInr,
      fields.trustPremiumInr,
      canonicalPayload,
      payloadHash,
      block.blockIndex,
      issuedAt,
      solana.solanaSignature,
      solana.solanaCluster,
      solana.solanaStatus,
      solana.solanaTxUrl,
      solana.solanaMemo,
      solana.solanaSlot,
      evidenceNotes
    );

    const reportId = nextSequence(db, 'sanitization_reports', 'WPR');
    db.prepare(`
      INSERT INTO sanitization_reports (
        report_id, device_record_id, provider_name, report_reference,
        sanitization_method, completion_date, notes, certificate_id, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      reportId,
      device.id,
      fields.providerName,
      fields.reportReference,
      fields.sanitizationMethod,
      fields.completionDate,
      evidenceNotes,
      certificateId,
      issuedAt
    );

    db.prepare(`UPDATE device_records SET status = 'Certified' WHERE id = ?`).run(device.id);
    logAudit(
      db,
      'CERTIFICATE_ISSUED',
      certificateId,
      solana.isLive ? 'SOLANA_DEVNET' : 'ANCHORED_SIM',
      `Block #${block.blockIndex} · SHA-256 ${payloadHash.slice(0, 14)}… · Solana: ${solana.solanaStatus}`
    );
    db.exec('COMMIT');

    return { certificate: getCertificateById(db, certificateId), reportId, solana };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

async function issueCertificateWithSolana(db, input) {
  const { certificate, reportId } = issueCertificateSync(db, input);
  const solana = await anchorHashToSolanaDevnet({
    certificateId: certificate.certificateId,
    payloadHash: certificate.payloadHash,
    blockIndex: certificate.blockIndex
  });

  db.prepare(`
    UPDATE certificates
    SET solana_signature = ?, solana_cluster = ?, solana_status = ?,
        solana_tx_url = ?, solana_memo = ?, solana_slot = ?
    WHERE certificate_id = ?
  `).run(
    solana.solanaSignature,
    solana.solanaCluster,
    solana.solanaStatus,
    solana.solanaTxUrl,
    solana.solanaMemo,
    solana.solanaSlot,
    certificate.certificateId
  );

  if (solana.isLive || solana.solanaError) {
    logAudit(
      db,
      'SOLANA_ANCHOR',
      certificate.certificateId,
      solana.isLive ? 'CONFIRMED' : 'FALLBACK',
      solana.note
    );
  }

  return {
    certificate: getCertificateById(db, certificate.certificateId),
    reportId,
    solana
  };
}

async function submitThirdPartyReport(db, input) {
  const deviceRecordId = String(input.deviceRecordId || '').trim();
  if (!deviceRecordId) {
    throw new Error('Please select a Device ID for the 3rd-party wipe report.');
  }
  const device = db.prepare(`SELECT * FROM device_records WHERE id = ?`).get(deviceRecordId);
  if (!device) {
    throw new Error(`Device ID "${deviceRecordId}" was not found in pickup bookings.`);
  }

  // Mark wiped first before certification so status history is explicit
  db.prepare(`UPDATE device_records SET status = 'Wiped' WHERE id = ?`).run(deviceRecordId);
  logAudit(
    db,
    'THIRD_PARTY_REPORT',
    null,
    'RECEIVED',
    `3rd-party wipe report received for ${deviceRecordId} (${input.sanitizationMethod || SANITIZATION_METHODS[0]}).`
  );

  return issueCertificateWithSolana(db, {
    deviceRecordId,
    providerName: input.providerName || device.provider_name,
    reportReference: input.reportReference,
    sanitizationMethod: input.sanitizationMethod || SANITIZATION_METHODS[0],
    completionDate: input.completionDate,
    notes: input.notes || ''
  });
}

function getCertificateById(db, certificateId) {
  const row = db
    .prepare(`
      SELECT
        c.*,
        b.timestamp AS block_timestamp,
        b.previous_hash,
        b.block_hash,
        b.note AS block_note
      FROM certificates c
      JOIN ledger_blocks b ON b.block_index = c.block_index
      WHERE c.certificate_id = ?
    `)
    .get(certificateId);
  return row ? formatCertificate(row) : null;
}

function listCertificates(db) {
  const rows = db
    .prepare(`
      SELECT
        c.*,
        b.timestamp AS block_timestamp,
        b.previous_hash,
        b.block_hash,
        b.note AS block_note
      FROM certificates c
      JOIN ledger_blocks b ON b.block_index = c.block_index
      ORDER BY c.block_index DESC
    `)
    .all();
  return rows.map(formatCertificate);
}

function formatCertificate(row) {
  const solanaSig = row.solana_signature || null;
  const solanaUrl =
    row.solana_tx_url ||
    (solanaSig ? `https://solscan.io/tx/${encodeURIComponent(solanaSig)}?cluster=devnet` : null);

  return {
    certificateId: row.certificate_id,
    deviceRecordId: row.device_record_id,
    ownerName: row.owner_name,
    deviceModel: row.device_model,
    deviceCondition: row.device_condition,
    providerName: row.provider_name,
    reportReference: row.report_reference,
    sanitizationMethod: row.sanitization_method,
    completionDate: row.completion_date,
    valueEstimateInr: row.value_estimate_inr,
    trustPremiumInr: row.trust_premium_inr,
    canonicalPayload: row.canonical_payload,
    payloadHash: row.payload_hash,
    blockIndex: row.block_index,
    blockTimestamp: row.block_timestamp,
    previousHash: row.previous_hash,
    blockHash: row.block_hash,
    blockNote: row.block_note,
    issuedAt: row.issued_at,
    solanaSignature: solanaSig,
    solanaCluster: row.solana_cluster || 'devnet',
    solanaStatus: row.solana_status || 'SIMULATED',
    solanaTxUrl: solanaUrl,
    solanaMemo: row.solana_memo || `SecureCycle|${row.certificate_id}|${row.payload_hash}`,
    solanaSlot: row.solana_slot ?? null,
    evidenceNotes: row.evidence_notes || '',
    demoNotice: 'DEMO — NOT A VALID CERTIFICATE'
  };
}

function verifyCertificateCandidate(db, candidateFields) {
  const certificateId = String(candidateFields.certificateId || '').trim();
  const anchored = getCertificateById(db, certificateId);

  if (!anchored) {
    logAudit(db, 'VERIFY_CHECK', certificateId || 'UNKNOWN', 'FAKE', 'Certificate ID not found in ledger.');
    return {
      status: 'NOT_FOUND',
      verdict: 'FAKE',
      verified: false,
      certificateId,
      message: 'FAKE: No certificate with this ID exists in the SecureCycle ledger.'
    };
  }

  const { canonicalPayload, payloadHash: recomputedPayloadHash } = computePayloadHash(candidateFields);
  const recomputedBlockHash = computeBlockHash({
    blockIndex: anchored.blockIndex,
    timestamp: anchored.blockTimestamp,
    certificateId: anchored.certificateId,
    payloadHash: recomputedPayloadHash,
    previousHash: anchored.previousHash
  });

  const payloadMatches = recomputedPayloadHash === anchored.payloadHash;
  const blockMatches = recomputedBlockHash === anchored.blockHash;
  const verified = payloadMatches && blockMatches;

  const changedFields = [];
  const comparedKeys = [
    'ownerName',
    'deviceModel',
    'deviceCondition',
    'deviceRecordId',
    'providerName',
    'reportReference',
    'sanitizationMethod',
    'completionDate',
    'valueEstimateInr',
    'trustPremiumInr'
  ];

  for (const key of comparedKeys) {
    const expectedVal = String(anchored[key] ?? '');
    const actualVal = String(candidateFields[key] ?? '');
    if (expectedVal !== actualVal) {
      changedFields.push({ field: key, expected: expectedVal, submitted: actualVal });
    }
  }

  const hashDiff = computeHashDiff(anchored.payloadHash, recomputedPayloadHash);

  logAudit(
    db,
    'VERIFY_CHECK',
    certificateId,
    verified ? 'AUTHENTIC' : 'FAKE',
    verified
      ? `SHA-256 matched Block #${anchored.blockIndex}.`
      : `FAKE (${hashDiff.bitDiffPercent}% bits changed). Modified: ${changedFields.map((f) => f.field).join(', ') || 'payload/block'}.`
  );

  return {
    status: verified ? 'VERIFIED' : 'TAMPERED',
    verdict: verified ? 'AUTHENTIC' : 'FAKE',
    verified,
    certificateId,
    blockIndex: anchored.blockIndex,
    expectedPayloadHash: anchored.payloadHash,
    recomputedPayloadHash,
    expectedBlockHash: anchored.blockHash,
    recomputedBlockHash,
    previousHash: anchored.previousHash,
    solanaSignature: anchored.solanaSignature,
    solanaStatus: anchored.solanaStatus,
    solanaTxUrl: anchored.solanaTxUrl,
    canonicalPayloadSubmitted: canonicalPayload,
    canonicalPayloadAnchored: anchored.canonicalPayload,
    changedFields,
    hashDiff,
    message: verified
      ? 'AUTHENTIC: Every field matches the SHA-256 hash anchored on the SecureCycle ledger.'
      : 'FAKE: Even a single changed character altered the SHA-256 hash. This certificate has been tampered with.'
  };
}

function verifyEntireChain(db) {
  const blocks = db.prepare(`SELECT * FROM ledger_blocks ORDER BY block_index ASC`).all();
  const certMap = new Map(
    db
      .prepare(`SELECT * FROM certificates`)
      .all()
      .map((c) => [c.certificate_id, c])
  );

  const issues = [];
  let expectedPrevHash = GENESIS_PREV_HASH;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (Number(block.block_index) !== i) {
      issues.push({ blockIndex: block.block_index, reason: `Unexpected block index (expected ${i}).` });
    }
    if (block.previous_hash !== expectedPrevHash) {
      issues.push({
        blockIndex: block.block_index,
        reason: `Broken previousHash link (expected ${expectedPrevHash.slice(0, 12)}…, found ${block.previous_hash.slice(0, 12)}…).`
      });
    }

    const recomputedBlockHash = computeBlockHash({
      blockIndex: block.block_index,
      timestamp: block.timestamp,
      certificateId: block.certificate_id,
      payloadHash: block.payload_hash,
      previousHash: block.previous_hash
    });

    if (recomputedBlockHash !== block.block_hash) {
      issues.push({
        blockIndex: block.block_index,
        reason: `Block hash mismatch on Block #${block.block_index}.`
      });
    }

    if (i > 0) {
      const cert = certMap.get(block.certificate_id);
      if (!cert) {
        issues.push({
          blockIndex: block.block_index,
          reason: `Referenced certificate ${block.certificate_id} is missing.`
        });
      } else {
        const { payloadHash } = computePayloadHash({
          certificateId: cert.certificate_id,
          completionDate: cert.completion_date,
          deviceCondition: cert.device_condition,
          deviceModel: cert.device_model,
          deviceRecordId: cert.device_record_id,
          ownerName: cert.owner_name,
          providerName: cert.provider_name,
          reportReference: cert.report_reference,
          sanitizationMethod: cert.sanitization_method,
          trustPremiumInr: cert.trust_premium_inr,
          valueEstimateInr: cert.value_estimate_inr
        });
        if (payloadHash !== block.payload_hash || cert.payload_hash !== block.payload_hash) {
          issues.push({
            blockIndex: block.block_index,
            reason: `Certificate ${cert.certificate_id} payload was altered in database storage.`
          });
        }
      }
    }

    expectedPrevHash = block.block_hash;
  }

  const valid = issues.length === 0;
  logAudit(
    db,
    'CHAIN_AUDIT',
    null,
    valid ? 'VALID' : 'BROKEN',
    valid
      ? `Verified all ${blocks.length} blocks from Genesis (#0) to #${Math.max(blocks.length - 1, 0)}.`
      : `Detected ${issues.length} integrity issue(s) across ${blocks.length} blocks.`
  );

  return {
    valid,
    blockCount: blocks.length,
    genesisHash: blocks[0]?.block_hash || null,
    tipHash: blocks[blocks.length - 1]?.block_hash || null,
    checkedAt: new Date().toISOString(),
    issues
  };
}

function backfillSolanaAndReports(db) {
  // Normalize old 'Sanitized & Certified' status label to 'Certified'
  db.prepare(`UPDATE device_records SET status = 'Certified' WHERE status = 'Sanitized & Certified'`).run();

  const missingSolana = db.prepare(`SELECT * FROM certificates WHERE solana_signature IS NULL OR solana_signature = ''`).all();
  for (const cert of missingSolana) {
    const sim = buildSimulatedAnchor({
      certificateId: cert.certificate_id,
      payloadHash: cert.payload_hash,
      blockIndex: cert.block_index
    });
    db.prepare(`
      UPDATE certificates
      SET solana_signature = ?, solana_cluster = ?, solana_status = ?,
          solana_tx_url = ?, solana_memo = ?
      WHERE certificate_id = ?
    `).run(
      sim.solanaSignature,
      sim.solanaCluster,
      sim.solanaStatus,
      sim.solanaTxUrl,
      sim.solanaMemo,
      cert.certificate_id
    );
  }

  const existingReportsCount = Number(db.prepare(`SELECT COUNT(*) AS cnt FROM sanitization_reports`).get().cnt || 0);
  if (existingReportsCount === 0) {
    const certs = db.prepare(`SELECT * FROM certificates ORDER BY block_index ASC`).all();
    certs.forEach((c, idx) => {
      db.prepare(`
        INSERT OR IGNORE INTO sanitization_reports (
          report_id, device_record_id, provider_name, report_reference,
          sanitization_method, completion_date, notes, certificate_id, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        `WPR-2026-${String(idx + 1).padStart(4, '0')}`,
        c.device_record_id,
        c.provider_name,
        c.report_reference,
        c.sanitization_method,
        c.completion_date,
        'Seeded demo 3rd-party sanitization report',
        c.certificate_id,
        c.issued_at
      );
    });
  }
}

function seedIfEmpty(db) {
  const existing = db.prepare(`SELECT COUNT(*) AS cnt FROM ledger_blocks`).get();
  if (Number(existing.cnt) > 0) return;

  const genesisTimestamp = '2026-12-18T09:00:00.000Z';
  const genesisPayloadHash = computePayloadHash({
    certificateId: 'GENESIS',
    completionDate: '2026-12-18',
    deviceCondition: 'System',
    deviceModel: 'SecureCycle Genesis Block',
    deviceRecordId: 'SYS-0000',
    ownerName: 'SecureCycle Protocol',
    providerName: 'SecureCycle Demo Registry',
    reportReference: 'GENESIS-ANCHOR-0000',
    sanitizationMethod: 'SHA-256 Hash Chain Initialization',
    trustPremiumInr: 0,
    valueEstimateInr: 0
  }).payloadHash;

  appendBlock(db, {
    timestamp: genesisTimestamp,
    certificateId: 'GENESIS',
    payloadHash: genesisPayloadHash,
    note: 'SecureCycle demo ledger genesis block'
  });

  // Certified device dated 2026-12-20 (for Dec 20 -> Dec 21 tamper check)
  const dev1 = createDeviceRecord(db, {
    ownerName: 'Aarav Sharma',
    ownerContact: 'aarav.sharma@example.com',
    phoneModel: 'Apple iPhone 14',
    condition: 'Working',
    dataStillInside: 'No',
    providerName: VERIFIED_PROVIDERS[0],
    pickupCity: 'Bengaluru',
    createdAt: '2026-12-19T11:30:00.000Z'
  });
  issueCertificateSync(db, {
    deviceRecordId: dev1.id,
    providerName: VERIFIED_PROVIDERS[0],
    reportReference: 'GL-2026-8841-DEMO',
    sanitizationMethod: SANITIZATION_METHODS[0],
    completionDate: '2026-12-20',
    notes: 'Factory purge verified via demo 3rd-party log.',
    issuedAt: '2026-12-20T14:20:00.000Z'
  });

  // Certified device dated 2026-12-21
  const dev2 = createDeviceRecord(db, {
    ownerName: 'Priya Nair',
    ownerContact: 'priya.nair@example.com',
    phoneModel: 'Samsung Galaxy S23',
    condition: 'Cracked',
    dataStillInside: 'Yes',
    providerName: VERIFIED_PROVIDERS[1],
    pickupCity: 'Pune',
    createdAt: '2026-12-21T08:15:00.000Z'
  });
  issueCertificateSync(db, {
    deviceRecordId: dev2.id,
    providerName: VERIFIED_PROVIDERS[1],
    reportReference: 'EV-2026-4192-DEMO',
    sanitizationMethod: SANITIZATION_METHODS[2],
    completionDate: '2026-12-21',
    notes: 'Crypto-erase keys destroyed (demo record).',
    issuedAt: '2026-12-21T16:45:00.000Z'
  });

  // Pending pickups so the Dashboard & Pickup Management immediately look alive!
  createDeviceRecord(db, {
    ownerName: 'Rohan Kulkarni',
    ownerContact: 'rohan.k@example.com',
    phoneModel: 'OnePlus 12',
    condition: 'Working',
    dataStillInside: 'Yes',
    providerName: VERIFIED_PROVIDERS[0],
    pickupCity: 'Mumbai',
    status: 'Picked Up',
    createdAt: '2026-12-22T09:10:00.000Z'
  });

  createDeviceRecord(db, {
    ownerName: 'Ananya Verma',
    ownerContact: 'ananya.v@example.com',
    phoneModel: 'Google Pixel 8',
    condition: 'Cracked',
    dataStillInside: 'Yes',
    providerName: VERIFIED_PROVIDERS[2],
    pickupCity: 'Delhi',
    status: 'Pickup Scheduled',
    createdAt: '2026-12-22T11:25:00.000Z'
  });
}

module.exports = {
  GENESIS_PREV_HASH,
  VALID_DEVICE_STATUSES,
  initDatabase,
  createDeviceRecord,
  updateDeviceStatus,
  listDevices,
  listReports,
  getDashboardStats,
  issueCertificate: issueCertificateSync,
  issueCertificateWithSolana,
  submitThirdPartyReport,
  getCertificateById,
  listCertificates,
  verifyCertificateCandidate,
  verifyEntireChain
};
