'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  initDatabase,
  createDeviceRecord,
  updateDeviceStatus,
  getDashboardStats,
  submitThirdPartyReport,
  getCertificateById,
  verifyCertificateCandidate,
  verifyEntireChain
} = require('../src/db');
const { computePayloadHash } = require('../src/crypto');
const { base58Encode, base58Decode, buildSignedMemoTransaction } = require('../src/solana');

const tmpDbPath = path.join(os.tmpdir(), `securecycle-test-${Date.now()}.db`);

(async () => {
  try {
    const db = initDatabase(tmpDbPath);

    // 1. Seeded dashboard stats & chain integrity
    const stats0 = getDashboardStats(db);
    assert.equal(stats0.totalDevices, 4, 'Expected 4 seeded devices (2 certified, 2 pending)');
    assert.equal(stats0.certified, 2);
    assert.equal(stats0.wiped, 2);
    assert.equal(stats0.pending, 2);

    const initialChain = verifyEntireChain(db);
    assert.equal(initialChain.valid, true, 'Initial seeded hash chain must be valid');
    assert.equal(initialChain.blockCount, 3, 'Expected genesis + 2 certificate blocks');

    // 2. Pickup booking + status transition
    const booking = createDeviceRecord(db, {
      ownerName: 'Kiran Rao',
      ownerContact: 'kiran@example.com',
      phoneModel: 'iphone-15',
      condition: 'Working',
      dataStillInside: 'Yes',
      pickupCity: 'Hyderabad'
    });
    assert.equal(booking.status, 'Pickup Scheduled');
    const updated = updateDeviceStatus(db, booking.id, 'Picked Up');
    assert.equal(updated.status, 'Picked Up');
    assert.equal(getDashboardStats(db).pending, 3);
    // Manual Wiped and Certified status changes must be rejected.
assert.throws(
  () => updateDeviceStatus(db, booking.id, 'Wiped'),
  /verified sanitization report and certificate workflow/
);

assert.throws(
  () => updateDeviceStatus(db, booking.id, 'Certified'),
  /verified sanitization report and certificate workflow/
);

    // 3. Submit 3rd-party wipe report -> Auto SHA-256 + Solana anchor + Certified
    const reportRes = await submitThirdPartyReport(db, {
      deviceRecordId: booking.id,
      sanitizationMethod: 'NIST SP 800-88 Rev. 1 (Purge)',
      completionDate: '2026-12-22',
      reportReference: 'NIST-HYD-901',
      notes: 'Verified zero-sector scan.'
    });
    assert.equal(reportRes.certificate.deviceRecordId, booking.id);
    assert.equal(reportRes.certificate.blockIndex, 3);
    assert.ok(reportRes.certificate.payloadHash.length === 64);
    assert.ok(reportRes.certificate.solanaSignature.length >= 64);
    assert.ok(reportRes.certificate.solanaTxUrl.includes('solscan.io/tx/'));
    assert.ok(reportRes.certificate.solanaTxUrl.includes('cluster=devnet'));

    const stats1 = getDashboardStats(db);
    assert.equal(stats1.totalDevices, 5);
    assert.equal(stats1.certified, 3);
    assert.equal(stats1.wiped, 3);
    assert.equal(stats1.pending, 2);

    // 4. Verify SC-2026-0001 -> AUTHENTIC, 1-letter edit -> FAKE, Dec 20 -> Dec 21 -> FAKE
    const cert1 = getCertificateById(db, 'SC-2026-0001');
    const okRes = verifyCertificateCandidate(db, cert1);
    assert.equal(okRes.verdict, 'AUTHENTIC');
    assert.equal(okRes.verified, true);

    const oneLetterFake = verifyCertificateCandidate(db, { ...cert1, ownerName: 'Aarav Sharmb' });
    assert.equal(oneLetterFake.verdict, 'FAKE');
    assert.equal(oneLetterFake.verified, false);

    const dateFake = verifyCertificateCandidate(db, { ...cert1, completionDate: '2026-12-21' });
    assert.equal(dateFake.verdict, 'FAKE');
    assert.equal(dateFake.verified, false);
    assert.ok(dateFake.hashDiff.bitDiffPercent > 25);

    // 5. Base58 round-trip & real Ed25519 Solana Memo transaction builder
    const rand = crypto.randomBytes(32);
    assert.deepEqual(base58Decode(base58Encode(rand)), rand);
    const dummyBlockhash = base58Encode(crypto.randomBytes(32));
    const tx = buildSignedMemoTransaction({
      seed32: crypto.randomBytes(32),
      recentBlockhashBase58: dummyBlockhash,
      memoText: `SecureCycle|${cert1.certificateId}|${cert1.payloadHash}`
    });
    assert.ok(tx.txBase64.length > 100);
    assert.ok(tx.signatureBase58.length >= 64);

    // 6. Key-order invariance
    const h1 = computePayloadHash(cert1);
    const h2 = computePayloadHash({
      trustPremiumInr: cert1.trustPremiumInr,
      valueEstimateInr: cert1.valueEstimateInr,
      sanitizationMethod: cert1.sanitizationMethod,
      reportReference: cert1.reportReference,
      providerName: cert1.providerName,
      deviceRecordId: cert1.deviceRecordId,
      deviceCondition: cert1.deviceCondition,
      deviceModel: cert1.deviceModel,
      ownerName: cert1.ownerName,
      completionDate: cert1.completionDate,
      certificateId: cert1.certificateId
    });
    assert.equal(h1.payloadHash, h2.payloadHash);

    // 7. Direct SQL mutation MUST fail full chain audit
    db.prepare(`UPDATE certificates SET completion_date = '2026-12-21' WHERE certificate_id = 'SC-2026-0001'`).run();
    const brokenChain = verifyEntireChain(db);
    assert.equal(brokenChain.valid, false);

    db.close();
    console.log('ALL TESTS PASSED:');
    console.log(`- Dashboard KPIs verified (5 total, 3 wiped, 3 certified, 2 pending)`);
    console.log(`- 3rd-party report auto-hashed & anchored (${reportRes.certificate.solanaStatus})`);
    console.log(`- 1-letter edit flagged FAKE (${oneLetterFake.hashDiff.bitDiffPercent}% bits changed)`);
    console.log(`- Date edit (Dec 20 -> Dec 21) flagged FAKE (${dateFake.hashDiff.bitDiffPercent}% bits changed)`);
    console.log(`- Solana Ed25519 Memo transaction builder & base58 verified`);
    console.log(`- Direct SQL mutation detected by full chain audit`);
  } finally {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = tmpDbPath + suffix;
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
  }
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
