(() => {
  'use strict';

  const { escHtml, formatInr, solanaBadgeHtml, solscanButtonHtml, statusPillClass } = window.SC;

  const CONDITION_MULT = { Working: 1.0, Cracked: 0.62, Dead: 0.28 };
  const state = {
    catalog: { models: [], sanitizationMethods: [], providers: [], statuses: [] },
    dashboard: { totalDevices: 0, wiped: 0, certified: 0, pending: 0, solana: {} },
    devices: [],
    certificates: [],
    reports: [],
    blocks: [],
    selectedCertId: null
  };

  function calculateValuation(modelIdOrName, condition, dataStillInside) {
    const model =
      state.catalog.models.find((m) => m.id === modelIdOrName || m.name === modelIdOrName) ||
      state.catalog.models[0];
    if (!model) return { modelId: '', modelName: '', condition, dataStillInside: false, partsValueInr: 0, trustPremiumInr: 0, totalEstimatedInr: 0 };
    const validCond = CONDITION_MULT[condition] ? condition : 'Working';
    const partsValueInr = Math.round((model.basePartsInr * CONDITION_MULT[validCond]) / 100) * 100;
    const dataCleared = dataStillInside === false || dataStillInside === 'No';
    const trustFactor = validCond === 'Dead' ? 0.45 : validCond === 'Cracked' ? 0.8 : 1.0;
    const trustPremiumInr =
      Math.round((model.trustBonusInr * trustFactor * (dataCleared ? 1.0 : 0.6)) / 50) * 50;
    return {
      modelId: model.id,
      modelName: model.name,
      condition: validCond,
      dataStillInside: !dataCleared,
      partsValueInr,
      trustPremiumInr,
      totalEstimatedInr: partsValueInr + trustPremiumInr
    };
  }

  async function fetchState() {
    const res = await fetch('/api/state', { cache: 'no-store' });
    if (!res.ok) throw new Error('Failed to load backend state');
    const data = await res.json();
    state.catalog = data.catalog;
    state.dashboard = data.dashboard;
    state.devices = data.devices;
    state.certificates = data.certificates;
    state.reports = data.reports || [];
    state.blocks = data.blocks;

    const badge = document.getElementById('storage-mode-badge');
    badge.textContent = data.dashboard?.solana?.liveSigningConfigured ? 'SQLite + Solana Live' : 'SQLite + Sim Devnet';
  }

  async function refreshHealth() {
    const res = await fetch('/api/ledger/verify', { cache: 'no-store' });
    const chain = await res.json();
    document.getElementById('stat-block-count').textContent = String(chain.blockCount);
    const statusEl = document.getElementById('stat-chain-status');
    statusEl.textContent = chain.valid ? 'Verified ✓' : 'Broken ✕';
    statusEl.className = 'status-text ' + (chain.valid ? 'ok' : 'bad');
  }

  function populateSelects() {
    document.getElementById('calc-model').innerHTML = state.catalog.models
      .map((m) => `<option value="${escHtml(m.id)}">${escHtml(m.name)}</option>`)
      .join('');
    document.getElementById('calc-model').value = 'iphone-14';

    const providerOpts = state.catalog.providers
      .map((p) => `<option value="${escHtml(p)}">${escHtml(p)}</option>`)
      .join('');
    document.getElementById('pickup-provider').innerHTML = providerOpts;
    document.getElementById('rep-provider').innerHTML = providerOpts;

    document.getElementById('rep-method').innerHTML = state.catalog.sanitizationMethods
      .map((m) => `<option value="${escHtml(m)}">${escHtml(m)}</option>`)
      .join('');
  }

  function updateCalculator() {
    const modelId = document.getElementById('calc-model').value;
    const condition = document.querySelector('input[name="condition"]:checked')?.value || 'Working';
    const dataInside = document.querySelector('input[name="dataInside"]:checked')?.value || 'No';
    const val = calculateValuation(modelId, condition, dataInside);
    document.getElementById('est-parts').textContent = formatInr(val.partsValueInr);
    document.getElementById('est-trust').textContent = `+${formatInr(val.trustPremiumInr)}`;
    document.getElementById('est-total').textContent = formatInr(val.totalEstimatedInr);
    return val;
  }

  function renderDashboard() {
    const d = state.dashboard;
    document.getElementById('kpi-total').textContent = String(d.totalDevices);
    document.getElementById('kpi-wiped').textContent = String(d.wiped);
    document.getElementById('kpi-certified').textContent = String(d.certified);
    document.getElementById('kpi-pending').textContent = String(d.pending);

    const banner = document.getElementById('solana-mode-banner');
    const text = document.getElementById('solana-mode-text');
    if (d.solana?.liveSigningConfigured) {
      banner.classList.add('live');
      text.innerHTML = `<strong>Live Solana Devnet Active:</strong> Reports broadcast Memo transactions from wallet <code>${escHtml(d.solana.walletAddress)}</code>.`;
    } else {
      banner.classList.remove('live');
      text.innerHTML = `<strong>Solana Devnet Demo Mode (Simulated):</strong> Every report auto-generates a SHA-256 hash and simulated Devnet signature + Solscan link. Set <code>SOLANA_PRIVATE_KEY</code> env var on the server to broadcast live Devnet transactions.`;
    }
  }

  function renderPickupManagement() {
    const query = document.getElementById('pickup-search').value.trim().toLowerCase();
    const filter = document.getElementById('pickup-status-filter').value;
    const filtered = state.devices.filter((dev) => {
      if (filter && dev.status !== filter) return false;
      if (!query) return true;
      const hay = `${dev.id} ${dev.owner_name} ${dev.phone_model} ${dev.pickup_city} ${dev.provider_name}`.toLowerCase();
      return hay.includes(query);
    });

    const statuses = state.catalog.statuses.length
      ? state.catalog.statuses
      : ['Pickup Scheduled', 'Picked Up', 'Wiped', 'Certified'];

    const tbody = document.getElementById('pickups-tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--ink-faint);padding:1.25rem;">No pickup bookings match your filter.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((dev) => {
        const opts = statuses
          .map((s) => `<option value="${escHtml(s)}" ${dev.status === s ? 'selected' : ''}>${escHtml(s)}</option>`)
          .join('');
        const certAction = dev.certificate_id
          ? `<button type="button" class="btn btn-secondary btn-xs" data-view-cert="${escHtml(dev.certificate_id)}">View Cert</button>
             <a class="btn btn-secondary btn-xs" href="/verify?id=${encodeURIComponent(dev.certificate_id)}">Verify</a>`
          : `<button type="button" class="btn btn-primary btn-xs" data-add-report="${escHtml(dev.id)}">Add Report</button>`;

        return `
          <tr>
            <td class="mono" style="white-space:nowrap;"><strong>${escHtml(dev.id)}</strong></td>
            <td>
              <div style="font-weight:600;">${escHtml(dev.owner_name)}</div>
              <div style="font-size:0.78rem;color:var(--ink-muted);">${escHtml(dev.phone_model)} · ${escHtml(dev.device_condition)}${dev.pickup_city ? ' · ' + escHtml(dev.pickup_city) : ''}</div>
            </td>
            <td class="mono">${formatInr(dev.total_estimate_inr)}</td>
            <td>
              <select class="status-select" data-status-id="${escHtml(dev.id)}" aria-label="Status for ${escHtml(dev.id)}">${opts}</select>
            </td>
            <td><div class="table-actions">${certAction}</div></td>
          </tr>`;
      })
      .join('');

    // Populate Device ID dropdown in Add 3rd Party Report form
    const repSelect = document.getElementById('rep-device-id');
    const prev = repSelect.value;
    const sortedForReport = [...state.devices].sort((a, b) => {
      const aPend = a.certificate_id ? 1 : 0;
      const bPend = b.certificate_id ? 1 : 0;
      return aPend - bPend;
    });
    repSelect.innerHTML = sortedForReport
      .map(
        (d) =>
          `<option value="${escHtml(d.id)}">${escHtml(d.id)} · ${escHtml(d.phone_model)} (${escHtml(d.owner_name)}) — ${escHtml(d.status)}</option>`
      )
      .join('');
    if (prev && state.devices.some((d) => d.id === prev)) {
      repSelect.value = prev;
    }
  }

  function getSelectedCertificate() {
    if (!state.certificates.length) return null;
    return state.certificates.find((c) => c.certificateId === state.selectedCertId) || state.certificates[0];
  }

  function renderCertificateSection() {
    const select = document.getElementById('cert-select');
    select.innerHTML = state.certificates
      .map(
        (c) =>
          `<option value="${escHtml(c.certificateId)}">${escHtml(c.certificateId)} · ${escHtml(c.deviceModel)} (${escHtml(c.completionDate)})</option>`
      )
      .join('');

    const cert = getSelectedCertificate();
    if (!cert) return;
    state.selectedCertId = cert.certificateId;
    select.value = cert.certificateId;

    document.getElementById('cert-id').textContent = cert.certificateId;
    document.getElementById('cert-device-id').textContent = cert.deviceRecordId;
    document.getElementById('cert-block-index').textContent = `#${cert.blockIndex}`;
    document.getElementById('cert-block-num').textContent = `#${cert.blockIndex}`;
    document.getElementById('cert-owner').textContent = cert.ownerName;
    document.getElementById('cert-device').textContent = `${cert.deviceModel} (${cert.deviceCondition})`;
    document.getElementById('cert-provider').textContent = cert.providerName;
    document.getElementById('cert-report').textContent = cert.reportReference;
    document.getElementById('cert-method').textContent = cert.sanitizationMethod;
    document.getElementById('cert-date').textContent = cert.completionDate;
    document.getElementById('cert-value').textContent = formatInr(cert.valueEstimateInr);
    document.getElementById('cert-trust').textContent = formatInr(cert.trustPremiumInr);
    document.getElementById('cert-payload-hash').textContent = cert.payloadHash;
    document.getElementById('cert-prev-hash').textContent = cert.previousHash;
    document.getElementById('cert-solana-badge').innerHTML = solanaBadgeHtml(cert.solanaStatus);
    document.getElementById('cert-solana-sig').textContent = cert.solanaSignature || 'Pending';
    document.getElementById('cert-solscan-link').href = cert.solanaTxUrl || 'https://solscan.io/?cluster=devnet';
    document.getElementById('cert-verify-link').href = `/verify?id=${encodeURIComponent(cert.certificateId)}`;
  }

  function renderAll() {
    renderDashboard();
    renderPickupManagement();
    renderCertificateSection();
  }

  function wireEvents() {
    document.getElementById('value-form').addEventListener('change', updateCalculator);
    document.getElementById('pickup-search').addEventListener('input', renderPickupManagement);
    document.getElementById('pickup-status-filter').addEventListener('change', renderPickupManagement);

    // Inline status updates & quick actions in Pickup Management table
    document.getElementById('pickups-tbody').addEventListener('change', async (e) => {
      const sel = e.target.closest('select[data-status-id]');
      if (!sel) return;
      const id = sel.dataset.statusId;
      const res = await fetch(`/api/pickups/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: sel.value })
      });
      if (res.ok) {
        await fetchState();
        renderAll();
      }
    });

    document.getElementById('pickups-tbody').addEventListener('click', (e) => {
      const reportBtn = e.target.closest('button[data-add-report]');
      if (reportBtn) {
        const devId = reportBtn.dataset.addReport;
        document.getElementById('rep-device-id').value = devId;
        const dev = state.devices.find((d) => d.id === devId);
        if (dev) document.getElementById('rep-provider').value = dev.provider_name;
        document.getElementById('add-report').scrollIntoView({ behavior: 'smooth' });
        return;
      }
      const viewBtn = e.target.closest('button[data-view-cert]');
      if (viewBtn) {
        state.selectedCertId = viewBtn.dataset.viewCert;
        renderCertificateSection();
        document.getElementById('certificate').scrollIntoView({ behavior: 'smooth' });
      }
    });

    // Submit 3rd-party wipe report -> Auto SHA-256 + Solana Devnet
    document.getElementById('report-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const fb = document.getElementById('report-feedback');
      const card = document.getElementById('report-success-card');
      const submitBtn = document.getElementById('rep-submit-btn');
      fb.classList.remove('error');
      card.classList.add('hidden');
      submitBtn.disabled = true;
      fb.textContent = 'Generating SHA-256 hash and anchoring to Solana Devnet…';

      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceRecordId: document.getElementById('rep-device-id').value,
            sanitizationMethod: document.getElementById('rep-method').value,
            completionDate: document.getElementById('rep-date').value,
            reportReference: document.getElementById('rep-ref').value.trim(),
            providerName: document.getElementById('rep-provider').value,
            notes: document.getElementById('rep-notes').value.trim()
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not submit report');

        await fetchState();
        await refreshHealth();
        state.selectedCertId = data.certificate.certificateId;
        renderAll();

        fb.textContent = '';
        card.classList.remove('hidden');
        card.innerHTML = `
          <div style="font-weight:700;color:#0a4632;margin-bottom:0.3rem;">
            Report Saved → ${escHtml(data.certificate.certificateId)} Certified!
          </div>
          <div class="mono" style="font-size:0.74rem;word-break:break-all;margin-bottom:0.4rem;">
            SHA-256: ${escHtml(data.certificate.payloadHash)}
          </div>
          <div style="display:flex;gap:0.45rem;flex-wrap:wrap;align-items:center;">
            ${solanaBadgeHtml(data.certificate.solanaStatus)}
            ${solscanButtonHtml(data.certificate.solanaTxUrl, data.certificate.solanaSignature)}
            <a class="btn btn-secondary btn-sm" href="/verify?id=${encodeURIComponent(data.certificate.certificateId)}">Verify</a>
          </div>
        `;
        document.getElementById('rep-ref').value = '';
        document.getElementById('rep-notes').value = '';
      } catch (err) {
        fb.classList.add('error');
        fb.textContent = err.message || 'Failed to submit report.';
      } finally {
        submitBtn.disabled = false;
      }
    });

    // Certificate picker, copy, download, print
    document.getElementById('cert-select').addEventListener('change', (e) => {
      state.selectedCertId = e.target.value;
      renderCertificateSection();
    });

    document.getElementById('copy-payload-hash').addEventListener('click', async (e) => {
      const hash = document.getElementById('cert-payload-hash').textContent;
      try {
        await navigator.clipboard.writeText(hash);
        e.target.textContent = 'Copied';
        setTimeout(() => (e.target.textContent = 'Copy'), 1200);
      } catch {
        e.target.textContent = 'Err';
      }
    });

    document.getElementById('download-cert-btn').addEventListener('click', () => {
      const cert = getSelectedCertificate();
      if (!cert) return;
      const blob = new Blob([JSON.stringify(cert, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${cert.certificateId}-demo-certificate.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('print-cert-btn').addEventListener('click', () => window.print());

    // Pickup modal
    const modal = document.getElementById('pickup-modal');
    const openModal = () => {
      const val = updateCalculator();
      document.getElementById('modal-device-label').textContent = `${val.modelName} · ${val.condition}`;
      document.getElementById('modal-estimate-label').textContent = formatInr(val.totalEstimatedInr);
      document.getElementById('pickup-feedback').textContent = '';
      modal.showModal();
    };
    document.getElementById('open-pickup-btn').addEventListener('click', openModal);
    document.getElementById('calc-pickup-btn').addEventListener('click', openModal);
    document.getElementById('ops-new-pickup-btn').addEventListener('click', openModal);
    document.getElementById('close-pickup-btn').addEventListener('click', () => modal.close());
    document.getElementById('cancel-pickup-btn').addEventListener('click', () => modal.close());

    document.getElementById('pickup-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = updateCalculator();
      const fb = document.getElementById('pickup-feedback');
      fb.classList.remove('error');
      try {
        const res = await fetch('/api/pickups', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ownerName: document.getElementById('pickup-owner').value.trim(),
            ownerContact: document.getElementById('pickup-contact').value.trim(),
            pickupCity: document.getElementById('pickup-city').value.trim(),
            providerName: document.getElementById('pickup-provider').value,
            phoneModel: val.modelId,
            condition: val.condition,
            dataStillInside: val.dataStillInside ? 'Yes' : 'No'
          })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Could not save pickup.');

        await fetchState();
        renderAll();
        document.getElementById('rep-device-id').value = data.device.id;
        fb.textContent = `Booking ${data.device.id} saved!`;
        setTimeout(() => {
          modal.close();
          document.getElementById('dashboard').scrollIntoView({ behavior: 'smooth' });
        }, 550);
      } catch (err) {
        fb.classList.add('error');
        fb.textContent = err.message || 'Could not save pickup.';
      }
    });
  }

  async function init() {
    await fetchState();
    populateSelects();
    updateCalculator();
    renderAll();
    await refreshHealth();
    wireEvents();
  }

  init().catch((err) => {
    console.error(err);
    document.getElementById('storage-mode-badge').textContent = 'API Offline';
  });
})();
