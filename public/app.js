(() => {
  'use strict';

  const { escHtml, formatInr, solanaBadgeHtml, solscanButtonHtml, statusPillClass } = window.SC;

  function getTodayIsoDate() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const CONDITION_MULT = { Working: 1.0, Cracked: 0.62, Dead: 0.28 };
  const state = {
    catalog: { models: [], sanitizationMethods: [], providers: [], statuses: [] },
    dashboard: { totalDevices: 0, wiped: 0, certified: 0, pending: 0, solana: {} },
    devices: [],
    certificates: [],
    reports: [],
    blocks: [],
    selectedCertId: null,
    admin: { authenticated: false, username: null }
  };

  function calculateValuation(modelIdOrName, condition, dataStillInside) {
    const query = String(modelIdOrName || '').trim();
    const model = state.catalog.models.find(
      (m) => m.id === query || m.name.toLowerCase() === query.toLowerCase() ||
        m.name.toLowerCase() === `${m.brand} ${query}`.toLowerCase()
    );
    if (!model) return { modelId: '', modelName: query, condition, dataStillInside: false, partsValueInr: 0, trustPremiumInr: 0, totalEstimatedInr: 0 };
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

  }

  async function fetchAdminSession() {
    const res = await fetch('/api/admin/session', { cache: 'no-store' });
    if (res.ok) {
      state.admin = await res.json();
    } else {
      state.admin = { authenticated: false, username: null };
    }
    renderAdminStatus();
  }

  function renderAdminStatus() {
    const isAdmin = state.admin.authenticated;
    const user = sessionStorage.getItem('sc_user');
    document.getElementById('admin-status-badge').textContent = isAdmin
      ? `Admin: ${state.admin.username || 'admin'}`
      : user ? `User: ${user}` : 'Guest';
    document.getElementById('logout-btn').textContent = hasSession() ? 'Log out' : 'Log in';
    document.querySelector('.site-nav a[data-section-tab="dashboard"]').classList.toggle('hidden', !isAdmin);
  }

  function hasSession() {
    return state.admin.authenticated || sessionStorage.getItem('sc_role') === 'user';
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
    document.getElementById('calc-model-options').innerHTML = state.catalog.models
      .map((model) => `<option value="${escHtml(model.name)}"></option>`).join('');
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
    const priced = val.totalEstimatedInr > 0;
    document.getElementById('est-parts').textContent = priced ? formatInr(val.partsValueInr) : '—';
    document.getElementById('est-trust').textContent = priced ? `+${formatInr(val.trustPremiumInr)}` : '—';
    document.getElementById('est-total').textContent = priced
      ? formatInr(val.totalEstimatedInr)
      : modelId.trim() ? 'To be confirmed' : '—';
    return val;
  }

  function renderDashboard() {
    const d = state.dashboard;
    document.getElementById('kpi-total').textContent = String(d.totalDevices);
    document.getElementById('kpi-wiped').textContent = String(d.wiped);
    document.getElementById('kpi-certified').textContent = String(d.certified);
    document.getElementById('kpi-pending').textContent = String(d.pending);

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
            <td class="mono">${dev.total_estimate_inr ? formatInr(dev.total_estimate_inr) : 'To be confirmed'}</td>
            <td>
              <select class="status-select" data-status-id="${escHtml(dev.id)}" aria-label="Status for ${escHtml(dev.id)}">${opts}</select>
            </td>
            <td><div class="table-actions">${certAction}</div></td>
          </tr>`;
      })
      .join('');

  }

  function renderReportDeviceOptions() {
    document.getElementById('report-device-options').innerHTML = state.devices
      .filter((device) => !device.certificate_id && device.status !== 'Certified')
      .map((device) => `<option value="${escHtml(device.id)}" label="${escHtml(device.phone_model)}"></option>`)
      .join('');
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
    document.getElementById('cert-value').textContent = cert.valueEstimateInr ? formatInr(cert.valueEstimateInr) : 'To be confirmed';
    document.getElementById('cert-trust').textContent = formatInr(cert.trustPremiumInr);
    document.getElementById('cert-payload-hash').textContent = cert.payloadHash;
    document.getElementById('cert-prev-hash').textContent = cert.previousHash;
    document.getElementById('cert-solana-badge').innerHTML = solanaBadgeHtml(cert.solanaStatus);
    const isLiveSolana = cert.solanaStatus === 'CONFIRMED_DEVNET' && Boolean(cert.solanaTxUrl);
    document.getElementById('cert-solana-sig').textContent = isLiveSolana ? cert.solanaSignature : '—';
    const solscanLink = document.getElementById('cert-solscan-link');
    solscanLink.classList.toggle('hidden', !isLiveSolana);
    if (isLiveSolana) solscanLink.href = cert.solanaTxUrl;
    else solscanLink.removeAttribute('href');
    document.getElementById('cert-verify-link').href = `/verify?id=${encodeURIComponent(cert.certificateId)}`;
  }

  function renderAll() {
    renderDashboard();
    renderPickupManagement();
    renderReportDeviceOptions();
    renderCertificateSection();
  }

  const HOME_SECTIONS = ['calculator', 'dashboard', 'certificate'];

  function activateSection(sectionId, scrollToTop = true) {
    let target = HOME_SECTIONS.includes(sectionId) ? sectionId : 'calculator';
    if (target === 'dashboard' && !state.admin.authenticated) target = 'calculator';
    for (const id of HOME_SECTIONS) {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', id !== target);
    }
    document.getElementById('how').classList.toggle('hidden', target !== 'calculator');
    const cyscanEl = document.getElementById('cyscan');
    if (cyscanEl) {
      cyscanEl.classList.toggle('hidden', target !== 'calculator');
    }
    document.querySelectorAll('.site-nav a[data-section-tab]').forEach((link) => {
      const active = link.dataset.sectionTab === target;
      link.classList.toggle('nav-active', active);
      if (active) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (scrollToTop) window.scrollTo({ top: 0, behavior: 'instant' });
  }

  function wireEvents() {
    document.querySelectorAll('.site-nav a[data-section-tab]').forEach((link) => {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const tab = link.dataset.sectionTab;
        history.replaceState(null, '', `#${tab}`);
        activateSection(tab);
      });
    });

    window.addEventListener('hashchange', () => {
      const hashId = window.location.hash.replace('#', '');
      if (HOME_SECTIONS.includes(hashId)) {
        activateSection(hashId);
      }
    });

    document.getElementById('value-form').addEventListener('input', updateCalculator);
    document.getElementById('value-form').addEventListener('change', updateCalculator);
    document.getElementById('value-form').addEventListener('submit', (e) => e.preventDefault());
    document.getElementById('pickup-search').addEventListener('input', renderPickupManagement);
    document.getElementById('pickup-status-filter').addEventListener('change', renderPickupManagement);

    // Inline status updates & quick actions in Pickup Management table
    document.getElementById('pickups-tbody').addEventListener('change', async (e) => {
      const sel = e.target.closest('select[data-status-id]');
      if (!sel) return;
      const id = sel.dataset.statusId;
      const fb = document.getElementById('pickup-status-feedback');
      fb.classList.remove('error');
      fb.textContent = `Updating ${id} status…`;

      try {
        const res = await fetch(`/api/pickups/${encodeURIComponent(id)}/status`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: sel.value })
        });
        const data = await res.json().catch(() => ({}));

        if (res.status === 401) {
          location.href = '/';
          return;
        }

        if (!res.ok) {
          await fetchState();
          renderAll();
          fb.classList.add('error');
          fb.textContent = data.error || `Failed to update status for ${id}.`;
          return;
        }

        await fetchState();
        renderAll();
        fb.classList.remove('error');
        fb.textContent = `Updated ${data.device?.id || id} status to "${data.device?.status || sel.value}".`;
      } catch (err) {
        await fetchState().catch(() => {});
        renderAll();
        fb.classList.add('error');
        fb.textContent = err.message || `Failed to update status for ${id}.`;
      }
    });

    document.getElementById('pickups-tbody').addEventListener('click', (e) => {
      const reportBtn = e.target.closest('button[data-add-report]');
      if (reportBtn) {
        const devId = reportBtn.dataset.addReport;
        document.getElementById('rep-device-id').value = devId;
        const dev = state.devices.find((d) => d.id === devId);
        if (dev) document.getElementById('rep-provider').value = dev.provider_name;
        document.getElementById('rep-device-id').focus();
        return;
      }
      const viewBtn = e.target.closest('button[data-view-cert]');
      if (viewBtn) {
        state.selectedCertId = viewBtn.dataset.viewCert;
        renderCertificateSection();
        history.replaceState(null, '', '#certificate');
        activateSection('certificate');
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
      fb.textContent = 'Saving report to SecureLedger…';

      try {
        const res = await fetch('/api/reports', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceRecordId: document.getElementById('rep-device-id').value.trim(),
            sanitizationMethod: document.getElementById('rep-method').value,
            completionDate: document.getElementById('rep-date').value,
            reportReference: document.getElementById('rep-ref').value.trim(),
            providerName: document.getElementById('rep-provider').value,
            notes: document.getElementById('rep-notes').value.trim()
          })
        });
        const data = await res.json();
        if (res.status === 401) {
          location.href = '/';
          return;
        }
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
            ${solscanButtonHtml(data.certificate.solanaTxUrl, data.certificate.solanaSignature, 'View on Solscan', data.certificate.solanaStatus)}
            <a class="btn btn-secondary btn-sm" href="/verify?id=${encodeURIComponent(data.certificate.certificateId)}">Verify</a>
          </div>
        `;
        document.getElementById('rep-ref').value = '';
        document.getElementById('rep-notes').value = '';
        document.getElementById('rep-date').value = getTodayIsoDate();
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
      a.download = `${cert.certificateId}-certificate.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    document.getElementById('print-cert-btn').addEventListener('click', () => window.print());

    document.getElementById('logout-btn').addEventListener('click', async () => {
      if (hasSession()) await fetch('/api/admin/logout', { method: 'POST' });
      sessionStorage.removeItem('sc_role');
      sessionStorage.removeItem('sc_user');
      location.href = '/';
    });

    // Pickup modal
    const modal = document.getElementById('pickup-modal');
    const openModal = () => {
      if (!hasSession()) {
        location.href = '/';
        return;
      }
      const val = updateCalculator();
      const modelInput = document.getElementById('calc-model');
      if (!modelInput.value.trim()) {
        activateSection('calculator');
        modelInput.setCustomValidity('Type your device model first.');
        modelInput.reportValidity();
        modelInput.setCustomValidity('');
        return;
      }
      const owner = document.getElementById('pickup-owner');
      if (!state.admin.authenticated && !owner.value) owner.value = sessionStorage.getItem('sc_user') || '';
      document.getElementById('modal-device-label').textContent = `${val.modelName} · ${val.condition}`;
      document.getElementById('modal-estimate-label').textContent = val.totalEstimatedInr ? formatInr(val.totalEstimatedInr) : 'Value to be confirmed';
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
            phoneModel: val.modelId || val.modelName,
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
          if (!state.admin.authenticated) return;
          history.replaceState(null, '', '#dashboard');
          activateSection('dashboard');
        }, 1800);
      } catch (err) {
        fb.classList.add('error');
        fb.textContent = err.message || 'Could not save pickup.';
      }
    });
  }

  async function init() {
    await fetchAdminSession();
    if (hasSession()) {
      await fetchState();
    } else {
      const [catalog, certificates] = await Promise.all([
        fetch('/api/catalog'),
        fetch('/api/certificates')
      ]);
      if (!catalog.ok || !certificates.ok) throw new Error('Could not load public records.');
      state.catalog = await catalog.json();
      state.certificates = (await certificates.json()).certificates;
    }
    populateSelects();
    document.getElementById('rep-date').value = getTodayIsoDate();
    updateCalculator();
    renderAll();
    await refreshHealth();
    wireEvents();
    const initialTab = window.location.hash.replace('#', '');
    activateSection(HOME_SECTIONS.includes(initialTab) ? initialTab : 'calculator', false);
  }

  init().catch((err) => {
    console.error(err);
    const feedback = document.getElementById('app-feedback');
    feedback.textContent = 'Could not load SecureCycle. Please reload and try again.';
    feedback.classList.remove('hidden');
  });
})();
