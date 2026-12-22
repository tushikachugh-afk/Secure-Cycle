(function (global) {
  'use strict';

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatInr(amount) {
    return '₹' + Number(amount || 0).toLocaleString('en-IN');
  }

  function sortObjectDeep(value) {
    if (Array.isArray(value)) return value.map(sortObjectDeep);
    if (value !== null && typeof value === 'object') {
      const sorted = {};
      for (const key of Object.keys(value).sort()) {
        if (value[key] !== undefined) sorted[key] = sortObjectDeep(value[key]);
      }
      return sorted;
    }
    return value;
  }

  function buildCanonicalPayload(fields) {
    return JSON.stringify(
      sortObjectDeep({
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
      })
    );
  }

  async function sha256Hex(str) {
    const data = new TextEncoder().encode(String(str));
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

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

  function renderHighlightedHash(referenceHex, actualHex) {
    const ref = String(referenceHex || '').toLowerCase();
    const act = String(actualHex || '').toLowerCase();
    if (!act) return '—';
    let out = '';
    for (let i = 0; i < act.length; i++) {
      const ch = escHtml(act[i]);
      out += act[i] !== ref[i] ? `<span class="ch-diff">${ch}</span>` : `<span class="ch-match">${ch}</span>`;
    }
    return out;
  }

  function solanaBadgeHtml(status) {
    if (status === 'CONFIRMED_DEVNET') {
      return '<span class="pill pill-solana-live">Solana Devnet Live</span>';
    }
    return '<span class="pill pill-warn" title="Set SOLANA_PRIVATE_KEY on server for live Devnet broadcast">Simulated Devnet</span>';
  }

  function solscanButtonHtml(url, signature, label = 'View on Solscan') {
    const safeUrl =
      url ||
      (signature
        ? `https://solscan.io/tx/${encodeURIComponent(signature)}?cluster=devnet`
        : 'https://solscan.io/?cluster=devnet');
    return `<a class="btn btn-solscan btn-sm" href="${escHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(label)} ↗</a>`;
  }

  function statusPillClass(status) {
    if (status === 'Certified') return 'pill-ok';
    if (status === 'Wiped') return 'pill-info';
    if (status === 'Picked Up') return 'pill-warn';
    return 'pill-neutral';
  }

  function shortHash(h, head = 10, tail = 8) {
    const s = String(h || '');
    if (s.length <= head + tail + 3) return s;
    return `${s.slice(0, head)}…${s.slice(-tail)}`;
  }

  global.SC = {
    escHtml,
    formatInr,
    buildCanonicalPayload,
    sha256Hex,
    computeHashDiff,
    renderHighlightedHash,
    solanaBadgeHtml,
    solscanButtonHtml,
    statusPillClass,
    shortHash
  };
})(window);
