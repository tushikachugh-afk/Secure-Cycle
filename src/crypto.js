'use strict';

const crypto = require('node:crypto');

/**
 * Recursively sorts object keys so canonical serialization is deterministic
 * across servers, databases, and client-side Web Crypto verification.
 */
function sortObjectDeep(value) {
  if (Array.isArray(value)) {
    return value.map(sortObjectDeep);
  }
  if (value !== null && typeof value === 'object') {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) {
        sorted[key] = sortObjectDeep(value[key]);
      }
    }
    return sorted;
  }
  return value;
}

/**
 * Produces the canonical JSON string for a certificate's signed credential fields.
 * Changing even a single character (for example, completionDate from 2026-12-20
 * to 2026-12-21) produces a completely different SHA-256 digest.
 */
function buildCanonicalPayload(fields) {
  const normalized = {
    certificateId: String(fields.certificateId || '').trim(),
    completionDate: String(fields.completionDate || '').trim(),
    deviceCondition: String(fields.deviceCondition || '').trim(),
    deviceModel: String(fields.deviceModel || '').trim(),
    deviceRecordId: String(fields.deviceRecordId || '').trim(),
    ownerName: String(fields.ownerName || '').trim(),
    providerName: String(fields.providerName || '').trim(),
    reportReference: String(fields.reportReference || '').trim(),
    sanitizationMethod: String(fields.sanitizationMethod || '').trim(),
    trustPremiumInr: Number(fields.trustPremiumInr || 0),
    valueEstimateInr: Number(fields.valueEstimateInr || 0)
  };
  return JSON.stringify(sortObjectDeep(normalized));
}

function sha256Hex(input) {
  return crypto.createHash('sha256').update(String(input), 'utf8').digest('hex');
}

function computePayloadHash(fields) {
  const canonicalPayload = buildCanonicalPayload(fields);
  return {
    canonicalPayload,
    payloadHash: sha256Hex(canonicalPayload)
  };
}

/**
 * Computes a ledger block's linking hash from its header and payload digest.
 * Any modification to a historical block breaks both its own blockHash and the
 * previousHash pointer of every subsequent block.
 */
function computeBlockHash({ blockIndex, timestamp, certificateId, payloadHash, previousHash }) {
  const preimage = [
    Number(blockIndex),
    String(timestamp),
    String(certificateId),
    String(payloadHash),
    String(previousHash)
  ].join('|');
  return sha256Hex(preimage);
}

/**
 * Computes the percentage of hexadecimal characters and bits that differ
 * between two SHA-256 hex strings (to visualize the avalanche effect).
 */
function computeHashDiff(expectedHex, actualHex) {
  const a = String(expectedHex || '').toLowerCase();
  const b = String(actualHex || '').toLowerCase();
  const maxLen = Math.max(a.length, b.length, 64);
  let charDiff = 0;
  let bitDiff = 0;

  for (let i = 0; i < maxLen; i++) {
    const ca = a[i] || '';
    const cb = b[i] || '';
    if (ca !== cb) {
      charDiff++;
      const na = parseInt(ca || '0', 16);
      const nb = parseInt(cb || '0', 16);
      let x = (Number.isNaN(na) ? 0 : na) ^ (Number.isNaN(nb) ? 0 : nb);
      while (x > 0) {
        bitDiff += x & 1;
        x >>= 1;
      }
    }
  }

  return {
    changedChars: charDiff,
    totalChars: maxLen,
    changedBits: bitDiff,
    totalBits: maxLen * 4,
    bitDiffPercent: Number(((bitDiff / (maxLen * 4)) * 100).toFixed(1))
  };
}

module.exports = {
  sortObjectDeep,
  buildCanonicalPayload,
  sha256Hex,
  computePayloadHash,
  computeBlockHash,
  computeHashDiff
};
