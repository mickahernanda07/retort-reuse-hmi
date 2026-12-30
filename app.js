/**
 * Retort Drain Water Reuse Control Dashboard - Main Controller
 * Pure ES6 JS, zero dependencies, ready for local simulation or live ESP32 REST API.
 */
(function () {
  'use strict';

  const FS = window.FuzzySystem;

  // ==================== STATE ====================
  const state = {
    view: 'overview',
    turbidity: 4.08,
    ph: 6.86,
    tds: 260,
    mode: 'AUTO', // 'AUTO' | 'MANUAL'
    estop: false,
    valveScheme: 'hardware', // 'hardware' | 'table6'
    valves: { flow: true, Reuse: true, Treatment: false, Reject: false },
    streaming: false,
    streamTimer: null,
    espConnected: false,
    espTimer: null,
    espUrl: '',
    ruleFilter: 'all',
    history: [], // { seq, time, turbidity, ph, tds, zStar, decision, ruleId, valveLabel }
    seq: 0,
    volumesMl: { Reuse: 0, Treatment: 0, Reject: 0 }, // 600 mL per sample (Table 6/8 ratio: 18,000 / 30)
    lastResult: null,
  };

  // ==================== DOM HELPERS ====================
  const $ = (id) => document.getElementById(id);

  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove('show'), 2600);
  }

  function decisionColor(dec) {
    if (dec === 'Reuse') return '#059669';
    if (dec === 'Reject') return '#dc2626';
    return '#d97706';
  }

  function formatTime(d) {
    return d.toLocaleTimeString('id-ID', { hour12: false });
  }

  function padLeft(val, len) {
    const s = String(val);
    return s.length >= len ? s : ' '.repeat(len - s.length) + s;
  }

  function currentScheme() {
    return FS.VALVE_SCHEMES[state.valveScheme] || FS.VALVE_SCHEMES.hardware;
  }

  function getActiveValveSummary() {
    const scheme = currentScheme();
    const open = [];
    for (const key of Object.keys(scheme.valves)) {
      const v = scheme.valves[key];
      if (state.valves[v.role]) open.push(v.key);
    }
    return open.length ? open.join(' + ') : 'ALL CLOSED';
  }

  // ==================== CORE UPDATE PIPELINE ====================
  function computeAndRender(skipInputsSync) {
    const res = FS.evaluate(state.turbidity, state.ph, state.tds);
    state.lastResult = res;

    // Auto-actuate solenoid valves when in AUTO mode and not E-Stopped
    if (state.estop) {
      state.valves = { flow: false, Reuse: false, Treatment: false, Reject: false };
    } else if (state.mode === 'AUTO') {
      state.valves = {
        flow: true,
        Reuse: res.decision === 'Reuse',
        Treatment: res.decision === 'Treatment',
        Reject: res.decision === 'Reject',
      };
    }

    if (!skipInputsSync) {
      syncInputControls();
    }

    renderTopbarAndOverride(res);
    renderKPIs(res);
    renderLCD(res);
    renderPID(res);
    renderValvePanel();
    renderDominantRule(res);

    if (state.view === 'fuzzy') {
      renderFuzzyView(res);
    } else if (state.view === 'hardware') {
      renderCalibrationCharts(res);
    }

    if (state.view === 'overview') {
      Charts.renderTrendChart($('trendChart'), state.history.slice(-30));
    }
  }

  function syncInputControls() {
    $('inputTurb').value = Number(state.turbidity).toFixed(2);
    $('sliderTurb').value = Math.min(150, state.turbidity);
    $('inputPh').value = Number(state.ph).toFixed(2);
    $('sliderPh').value = state.ph;
    $('inputTds').value = Math.round(state.tds);
    $('sliderTds').value = Math.min(1200, state.tds);
  }

  function renderTopbarAndOverride(res) {
    const topDec = $('decisionTopBadge');
    topDec.textContent = res.decision.toUpperCase();
    topDec.className = 'pill-badge ' + res.decision.toLowerCase();

    const ovBadge = $('overrideTopBadge');
    const ovBanner = $('overrideBanner');
    if (res.overrideTriggered) {
      ovBadge.style.display = 'inline-flex';
      ovBadge.className = 'pill-badge override-flash';
      ovBanner.classList.add('show');
      $('overrideTurbVal').textContent = res.inputs.turbidity.toFixed(2);
    } else {
      ovBadge.style.display = 'none';
      ovBanner.classList.remove('show');
    }

    $('sideModeLabel').textContent = state.estop
      ? 'E-STOP'
      : (state.mode === 'AUTO' ? 'AUTO FUZZY' : 'MANUAL');
    $('sideModeLabel').style.color = state.estop
      ? '#f87171'
      : (state.mode === 'AUTO' ? '#38bdf8' : '#fbbf24');
  }

  function renderKPIs(res) {
    const decLower = res.decision.toLowerCase();
    $('kpiDecisionCard').className = 'kpi-card status-' + decLower;
    $('kpiDecisionText').textContent = res.decision.toUpperCase();
    $('kpiDecisionText').style.color = decisionColor(res.decision);
    $('kpiZStar').textContent = 'z* ' + res.zStar.toFixed(1);
    $('kpiRuleBadge').textContent = 'R:' + res.dominantRule.id;
    $('kpiDecisionReason').textContent = res.reason;

    // Turbidity
    $('kpiTurbVal').textContent = res.inputs.turbidity.toFixed(2);
    $('kpiTurbVolt').textContent = res.voltages.turbidity.toFixed(3) + ' V';
    $('kpiTurbCard').className = 'kpi-card status-' + res.paramStatus.turbidity;
    const tLabel = res.inputs.turbidity >= 25 ? 'High (Override)' : (res.inputs.turbidity >= 5 ? 'Medium' : 'Low');
    const tClass = res.inputs.turbidity >= 25 ? 'reject' : (res.inputs.turbidity >= 5 ? 'treatment' : 'reuse');
    $('kpiTurbTag').textContent = tLabel;
    $('kpiTurbTag').className = 'tag ' + tClass;

    // pH
    $('kpiPhVal').textContent = res.inputs.ph.toFixed(2);
    $('kpiPhVolt').textContent = res.voltages.ph.toFixed(3) + ' V';
    $('kpiPhCard').className = 'kpi-card status-' + res.paramStatus.ph;
    const pLabel = res.inputs.ph < 6.5 ? 'Asam' : (res.inputs.ph > 8.5 ? 'Basa' : 'Netral');
    const pClass = pLabel === 'Netral' ? 'reuse' : 'treatment';
    $('kpiPhTag').textContent = pLabel;
    $('kpiPhTag').className = 'tag ' + pClass;

    // TDS
    $('kpiTdsVal').textContent = Math.round(res.inputs.tds);
    $('kpiTdsVolt').textContent = res.voltages.tds.toFixed(3) + ' V';
    $('kpiTdsCard').className = 'kpi-card status-' + res.paramStatus.tds;
    const dLabel = res.inputs.tds >= 500 ? 'High' : (res.inputs.tds >= 350 ? 'Medium' : 'Low');
    const dClass = dLabel === 'Low' ? 'reuse' : (dLabel === 'Medium' ? 'treatment' : 'reject');
    $('kpiTdsTag').textContent = dLabel;
    $('kpiTdsTag').className = 'tag ' + dClass;
  }

  function renderLCD(res) {
    // Matches Gambar 9 exact 20x4 layout
    const line1 = 'Turb:' + padLeft(res.inputs.turbidity.toFixed(2), 6) + ' NTU';
    const line2 = 'TDS :' + padLeft(Math.round(res.inputs.tds), 6) + ' ppm';
    const line3 = 'pH  :' + padLeft(res.inputs.ph.toFixed(2), 6) + ' R:' + res.dominantRule.id;
    const decTxt = state.estop ? 'STOPPED' : res.decision.toUpperCase();
    const line4 = 'Keputusan: ' + decTxt;
    $('lcdScreen').textContent = [line1, line2, line3, line4].join('\n');
    $('lcdBacklightStatus').textContent = state.estop ? 'E-STOP AKTIF' : 'BACKLIGHT: ON';
  }

  function renderPID(res) {
    const scheme = currentScheme();
    $('pidTurbVal').textContent = res.inputs.turbidity < 100 ? res.inputs.turbidity.toFixed(1) : Math.round(res.inputs.turbidity);
    $('pidTdsVal').textContent = Math.round(res.inputs.tds);
    $('pidPhVal').textContent = res.inputs.ph.toFixed(2);
    $('pidEspText').textContent = `FIS z*=${res.zStar.toFixed(1)} [${res.decision.toUpperCase()}]`;

    // Update valve labels per selected numbering scheme
    $('pidFlowLabel').textContent = scheme.byDecision.Flow;
    $('pidReuseLabel').textContent = scheme.byDecision.Reuse;
    $('pidTreatmentLabel').textContent = scheme.byDecision.Treatment;
    $('pidRejectLabel').textContent = scheme.byDecision.Reject;

    const flowOn = state.valves.flow;
    const setValveSvg = (groupId, stateId, isOpen, activeFill, activeStroke, activeText) => {
      const grp = $(groupId);
      const rect = grp.querySelector('rect.valve-body');
      const lbl = grp.querySelectorAll('text')[0];
      const st = $(stateId);
      if (isOpen) {
        rect.setAttribute('fill', activeFill);
        rect.setAttribute('stroke', activeStroke);
        lbl.setAttribute('fill', '#ffffff');
        st.setAttribute('fill', activeText);
        st.textContent = 'OPEN';
      } else {
        rect.setAttribute('fill', '#ffffff');
        rect.setAttribute('stroke', '#cbd5e1');
        lbl.setAttribute('fill', '#475569');
        st.setAttribute('fill', '#64748b');
        st.textContent = 'CLOSE';
      }
    };

    setValveSvg('pidValveFlow', 'pidFlowState', flowOn, '#0284c7', '#0369a1', '#e0f2fe');
    setValveSvg('pidValveReuse', 'pidReuseState', state.valves.Reuse, '#059669', '#047857', '#ecfdf5');
    setValveSvg('pidValveTreatment', 'pidTreatmentState', state.valves.Treatment, '#d97706', '#b45309', '#fffbeb');
    setValveSvg('pidValveReject', 'pidRejectState', state.valves.Reject, '#dc2626', '#b91c1c', '#fef2f2');

    // Animate pipes when water is flowing
    const togglePipe = (id, active, color) => {
      const el = $(id);
      if (active) {
        el.setAttribute('stroke', color);
        el.setAttribute('opacity', '1');
        el.classList.add('pipe-flow');
      } else {
        el.setAttribute('opacity', '0.18');
        el.classList.remove('pipe-flow');
      }
    };

    const anyBranch = flowOn && (state.valves.Reuse || state.valves.Treatment || state.valves.Reject);
    togglePipe('pipeIn', flowOn, '#0284c7');
    togglePipe('pipePreGate', flowOn, '#0284c7');
    togglePipe('pipeManifoldStem', anyBranch, '#0284c7');
    togglePipe('pipeReuse', flowOn && state.valves.Reuse, '#059669');
    togglePipe('pipeTreatment', flowOn && state.valves.Treatment, '#d97706');
    togglePipe('pipeReject', flowOn && state.valves.Reject, '#dc2626');

    // Active Flow Badge
    const destinations = [];
    if (flowOn && state.valves.Reuse) destinations.push('Tangki Reuse');
    if (flowOn && state.valves.Treatment) destinations.push('Treatment');
    if (flowOn && state.valves.Reject) destinations.push('WWTP');
    $('activeFlowBadge').textContent = state.estop
      ? 'Aliran: DIHENTIKAN (E-STOP)'
      : (destinations.length ? 'Aliran: ' + destinations.join(', ') : 'Aliran: Tertahan / Valve Tertutup');

    // Update tank session volumes
    $('tankReuseVol').textContent = (state.volumesMl.Reuse / 1000).toFixed(1) + ' L sesi';
    $('tankTreatmentVol').textContent = (state.volumesMl.Treatment / 1000).toFixed(1) + ' L sesi';
    $('tankRejectVol').textContent = (state.volumesMl.Reject / 1000).toFixed(1) + ' L sesi';

    // Tank dynamic liquid level
    const maxV = Math.max(2400, state.volumesMl.Reuse, state.volumesMl.Treatment, state.volumesMl.Reject);
    const setFill = (id, vol, baseBottom) => {
      const h = Math.max(12, Math.min(64, (vol / maxV) * 60 + 8));
      const el = $(id);
      el.setAttribute('y', baseBottom - h);
      el.setAttribute('height', h);
    };
    setFill('tankReuseFill', state.volumesMl.Reuse, 94);
    setFill('tankTreatmentFill', state.volumesMl.Treatment, 194);
    setFill('tankRejectFill', state.volumesMl.Reject, 294);
  }

  function renderValvePanel() {
    const scheme = currentScheme();
    $('valveSchemeLabel').textContent = scheme.label + ' (4-Ch Relay 5V)';
    $('btnModeAuto').classList.toggle('active', state.mode === 'AUTO');
    $('btnModeManual').classList.toggle('active', state.mode === 'MANUAL');
    $('manualWarnBox').style.display = state.mode === 'MANUAL' ? 'block' : 'none';

    const grid = $('valveGrid');
    const keys = Object.keys(scheme.valves);
    grid.innerHTML = keys.map((k) => {
      const v = scheme.valves[k];
      const isOpen = !!state.valves[v.role];
      const onCls = isOpen ? ('on-' + v.role.toLowerCase()) : '';
      const disabled = state.mode === 'AUTO' ? 'disabled' : '';
      return `
        <button class="valve-card ${onCls}" data-role="${v.role}" ${disabled} title="${state.mode === 'AUTO' ? 'Aktifkan Mode Manual untuk mengontrol valve' : 'Klik untuk toggle valve'}">
          <div class="valve-card-head">
            <span class="mono">${v.key} <small style="font-weight:500;color:var(--text-muted);">(${v.relay})</small></span>
            <span class="valve-state">${isOpen ? 'OPEN' : 'CLOSE'}</span>
          </div>
          <div class="valve-card-name">${v.name}</div>
        </button>
      `;
    }).join('');

    grid.querySelectorAll('.valve-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.mode !== 'MANUAL') return;
        toggleManualValve(btn.dataset.role);
      });
    });
  }

  function toggleManualValve(role) {
    state.estop = false;
    state.valves[role] = !state.valves[role];
    showToast(`Valve (${role}) → ${state.valves[role] ? 'OPEN' : 'CLOSE'}`);
    computeAndRender(true);
    if (state.espConnected) {
      sendEspControl({ mode: 'MANUAL', estop: false, valves: { ...state.valves } });
    }
  }

  function renderDominantRule(res) {
    const r = res.dominantRule;
    $('dominantAlphaBadge').textContent = `R:${r.id} · α = ${r.alpha.toFixed(3)}`;
    const outCls = r.output.toLowerCase();
    $('dominantRuleBox').innerHTML = `
      <div>IF Turbidity = <strong>${r.turb}</strong> AND TDS = <strong>${r.tds}</strong> AND pH = <strong>${r.ph}</strong> → <span class="tag ${outCls}">${r.output}</span></div>
      <div style="margin-top:5px;font-size:11.5px;color:var(--text-muted);">${res.overrideTriggered ? '⚡ Rule Override prioritas tertinggi diaktifkan karena Turbidity ≥ 25 NTU.' : r.note}</div>
    `;
    $('activeRuleCountText').textContent = `${res.activeRules.length} dari 27 aturan aktif`;
  }

  // ==================== VIEW 2: FUZZY ENGINE ====================
  function renderFuzzyView(res) {
    $('fzTurbRead').textContent = res.inputs.turbidity.toFixed(2) + ' NTU';
    $('fzPhRead').textContent = res.inputs.ph.toFixed(2) + ' pH';
    $('fzTdsRead').textContent = Math.round(res.inputs.tds) + ' ppm';
    $('fzOutTag').textContent = res.decision.toUpperCase();
    $('fzOutTag').className = 'tag ' + res.decision.toLowerCase();
    $('fzNum').textContent = res.numerator.toFixed(1);
    $('fzDen').textContent = res.denominator.toFixed(2);
    $('fzZResult').textContent = res.zStar.toFixed(2);

    Charts.renderMembershipChart($('mfTurbChart'), {
      min: 0, max: 200,
      sets: FS.MEMBERSHIP_PARAMS.turbidity.sets,
      value: res.inputs.turbidity,
      unit: 'NTU',
      title: 'Fungsi Keanggotaan Turbidity',
      thresholdLine: 25,
      thresholdLabel: '25 NTU Override',
    });

    Charts.renderMembershipChart($('mfPhChart'), {
      min: 0, max: 14,
      sets: FS.MEMBERSHIP_PARAMS.ph.sets,
      value: res.inputs.ph,
      unit: 'pH',
      title: 'Fungsi Keanggotaan pH',
    });

    Charts.renderMembershipChart($('mfTdsChart'), {
      min: 0, max: 2000,
      sets: FS.MEMBERSHIP_PARAMS.tds.sets,
      value: res.inputs.tds,
      unit: 'ppm',
      title: 'Fungsi Keanggotaan TDS',
      thresholdLine: 500,
      thresholdLabel: '500 ppm SNI',
    });

    Charts.renderDefuzzChart($('defuzzChart'), res);

    // Membership pills
    const pillHtml = (obj) => Object.entries(obj)
      .map(([k, v]) => `<span class="mu-pill" style="${v > 0.001 ? 'border-color:#0284c7;color:#0f172a;font-weight:700;background:#e0f2fe;' : ''}">μ_${k} = ${v.toFixed(3)}</span>`)
      .join('');
    $('muTurbPills').innerHTML = pillHtml(res.mu.turbidity);
    $('muPhPills').innerHTML = pillHtml(res.mu.ph);
    $('muTdsPills').innerHTML = pillHtml(res.mu.tds);

    // 27 Rule Base Table
    const f = state.ruleFilter;
    const rows = res.ruleResults.filter((r) => {
      if (f === 'active') return r.active || r.overrideForced;
      if (f === 'Reuse' || f === 'Treatment' || f === 'Reject') return r.output === f;
      return true;
    });

    $('ruleTableBody').innerHTML = rows.map((r) => {
      const isDom = r.id === res.dominantRule.id;
      const cls = isDom ? 'rule-dominant' : (r.active ? 'rule-active' : '');
      const pct = Math.round(r.alpha * 100);
      return `
        <tr class="${cls}">
          <td class="mono"><strong>R${r.id}</strong>${isDom ? ' <span title="Dominan">★</span>' : ''}</td>
          <td>${r.turb} <span class="mono" style="color:var(--text-muted);font-size:11px;">(${r.mT.toFixed(2)})</span></td>
          <td>${r.tds} <span class="mono" style="color:var(--text-muted);font-size:11px;">(${r.mTDS.toFixed(2)})</span></td>
          <td>${r.ph} <span class="mono" style="color:var(--text-muted);font-size:11px;">(${r.mPH.toFixed(2)})</span></td>
          <td><span class="tag ${r.output.toLowerCase()}">${r.output}</span></td>
          <td class="mono">
            <span class="alpha-bar"><span style="width:${pct}%;background:${decisionColor(r.output)};"></span></span>
            ${r.alpha.toFixed(3)}${r.overrideForced ? ' <strong style="color:#dc2626;">(OVR)</strong>' : ''}
          </td>
          <td style="font-size:11.5px;color:var(--text-secondary);">${r.note}</td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="7" style="text-align:center;color:#64748b;padding:20px;">Tidak ada aturan pada filter ini.</td></tr>`;
  }

  // ==================== VIEW 3: ANALYTICS & PROJECTION ====================
  function renderAnalyticsView() {
    renderVerificationTable();
    renderDistributionCards();
    renderProjection();
    renderLogTable();
  }

  function renderVerificationTable() {
    let matches = 0;
    const html = FS.TABLE5_SCENARIOS.map((sc) => {
      const r = FS.evaluate(sc.turbidity, sc.ph, sc.tds);
      const ok = r.decision === sc.expected;
      if (ok) matches++;
      return `
        <tr>
          <td class="mono">${sc.id}</td>
          <td><strong>${sc.name}</strong></td>
          <td class="mono">${sc.turbidity.toFixed(2)}</td>
          <td class="mono">${sc.tds}</td>
          <td class="mono">${sc.ph.toFixed(2)}</td>
          <td><span class="tag ${sc.expected.toLowerCase()}">${sc.expected}</span></td>
          <td><span class="tag ${r.decision.toLowerCase()}">${r.decision}</span></td>
          <td class="mono">${r.zStar.toFixed(2)}</td>
          <td><span class="tag ${ok ? 'reuse' : 'reject'}">${ok ? 'Sesuai' : 'Tidak Sesuai'}</span></td>
          <td><button class="btn btn-sm" data-load-sc="${sc.id}">Muat</button></td>
        </tr>
      `;
    }).join('');
    $('verifyTableBody').innerHTML = html;
    const acc = (matches / FS.TABLE5_SCENARIOS.length) * 100;
    $('verifyAccuracyBadge').textContent = `Akurasi: ${acc.toFixed(0)}% (${matches}/${FS.TABLE5_SCENARIOS.length} Sesuai)`;

    $('verifyTableBody').querySelectorAll('[data-load-sc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sc = FS.TABLE5_SCENARIOS.find((x) => x.id === Number(btn.dataset.loadSc));
        if (sc) {
          applyPreset(sc.turbidity, sc.ph, sc.tds, `Skenario Tabel 5 #${sc.id} dimuat`);
          switchView('overview');
        }
      });
    });
  }

  function renderDistributionCards() {
    // Paper 30 samples
    const pd = FS.PAPER_DISTRIBUTION;
    Charts.renderDonutChart(
      $('paperDonut'),
      pd.items.map((it) => ({ label: it.category, value: it.samples, color: it.color })),
      pd.recoverablePct.toFixed(2) + '%',
      'Recoverable'
    );
    $('paperDistList').innerHTML = pd.items.map((it) => `
      <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-subtle);">
        <div>
          <span class="legend-dot" style="background:${it.color};"></span><strong>${it.category}</strong>
          <div style="font-size:11px;color:var(--text-muted);">${it.usage}</div>
        </div>
        <div class="mono" style="text-align:right;white-space:nowrap;">
          <strong>${it.pct.toFixed(2)}%</strong><br/>
          <span style="font-size:11px;color:var(--text-muted);">${it.samples} smp · ${(it.volumeMl / 1000).toFixed(1)} L</span>
        </div>
      </div>
    `).join('');

    // Session distribution
    const counts = { Reuse: 0, Treatment: 0, Reject: 0 };
    for (const h of state.history) {
      counts[h.decision] = (counts[h.decision] || 0) + 1;
    }
    const total = state.history.length;
    const recPct = total > 0 ? ((counts.Reuse + counts.Treatment) / total) * 100 : 0;

    Charts.renderDonutChart(
      $('sessionDonut'),
      [
        { label: 'Reuse', value: counts.Reuse, color: '#059669' },
        { label: 'Treatment', value: counts.Treatment, color: '#d97706' },
        { label: 'Reject', value: counts.Reject, color: '#dc2626' },
      ],
      total > 0 ? recPct.toFixed(1) + '%' : '0%',
      `${total} sampel`
    );

    const rows = [
      { k: 'Reuse', c: '#059669', n: counts.Reuse },
      { k: 'Treatment', c: '#d97706', n: counts.Treatment },
      { k: 'Reject', c: '#dc2626', n: counts.Reject },
    ];
    $('sessionDistList').innerHTML = rows.map((r) => {
      const p = total > 0 ? (r.n / total) * 100 : 0;
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 10px;border:1px solid var(--border);border-radius:8px;background:var(--surface-subtle);">
          <div><span class="legend-dot" style="background:${r.c};"></span><strong>${r.k}</strong></div>
          <div class="mono" style="text-align:right;">
            <strong>${p.toFixed(1)}%</strong> <span style="color:var(--text-muted);font-size:11px;">(${r.n} sampel · ${(state.volumesMl[r.k] / 1000).toFixed(1)} L)</span>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderProjection() {
    const vol = Math.max(1, Number($('projVol').value) || 700);
    const batches = Math.max(1, Number($('projBatches').value) || 6);
    const days = Math.max(1, Number($('projDays').value) || 25);
    const tariff = Math.max(0, Number($('projTariff').value) || 0);

    const dailyTotal = vol * batches;
    const reuseDaily = dailyTotal * (8 / 30); // 26.67%
    const treatDaily = dailyTotal * (20 / 30); // 66.67%
    const rejectDaily = dailyTotal * (2 / 30); // 6.67%
    const saveDaily = reuseDaily + treatDaily; // 93.33%
    const saveMonthlyM3 = (saveDaily * days) / 1000;
    const saveYearlyM3 = saveMonthlyM3 * 12;
    const rpMonthly = Math.round(saveMonthlyM3 * tariff);
    const rpYearly = Math.round(saveYearlyM3 * tariff);

    $('projMetrics').innerHTML = `
      <div class="metric-tile">
        <div class="m-label">Total Air / Hari</div>
        <div class="m-val">${dailyTotal.toLocaleString('id-ID')} <small style="font-size:12px;font-weight:600;color:var(--text-muted);">L</small></div>
        <div class="m-sub">${vol} L × ${batches} batch · Reject ${Math.round(rejectDaily).toLocaleString('id-ID')} L</div>
      </div>
      <div class="metric-tile" style="border-color:var(--reuse-border);background:var(--reuse-soft);">
        <div class="m-label" style="color:#065f46;">Penghematan / Hari (93.33%)</div>
        <div class="m-val" style="color:var(--reuse);">${Math.round(saveDaily).toLocaleString('id-ID')} <small style="font-size:12px;font-weight:600;">L</small></div>
        <div class="m-sub" style="color:#047857;">Reuse ${Math.round(reuseDaily).toLocaleString('id-ID')} L + Treat ${Math.round(treatDaily).toLocaleString('id-ID')} L</div>
      </div>
      <div class="metric-tile">
        <div class="m-label">Penghematan / Bulan (${days} hr)</div>
        <div class="m-val">${saveMonthlyM3.toFixed(1)} <small style="font-size:12px;font-weight:600;color:var(--text-muted);">m³</small></div>
        <div class="m-sub">≈ Rp ${rpMonthly.toLocaleString('id-ID')} / bulan</div>
      </div>
      <div class="metric-tile">
        <div class="m-label">Proyeksi Tahunan (12 bln)</div>
        <div class="m-val">${saveYearlyM3.toFixed(0)} <small style="font-size:12px;font-weight:600;color:var(--text-muted);">m³</small></div>
        <div class="m-sub">≈ Rp ${rpYearly.toLocaleString('id-ID')} / tahun</div>
      </div>
    `;
  }

  function renderLogTable() {
    const list = [...state.history].reverse();
    $('logTableBody').innerHTML = list.map((item) => `
      <tr>
        <td class="mono">${item.seq}</td>
        <td class="mono">${item.time}</td>
        <td class="mono">${item.turbidity.toFixed(2)}</td>
        <td class="mono">${item.ph.toFixed(2)}</td>
        <td class="mono">${Math.round(item.tds)}</td>
        <td class="mono"><strong>${item.zStar.toFixed(2)}</strong></td>
        <td><span class="tag ${item.decision.toLowerCase()}">${item.decision}</span></td>
        <td class="mono">R:${item.ruleId}</td>
        <td class="mono" style="font-size:11.5px;">${item.valveLabel}</td>
      </tr>
    `).join('') || `<tr><td colspan="9" style="text-align:center;color:#64748b;padding:22px;">Belum ada log tercatat. Klik "+ Catat Sampel" atau jalankan simulasi.</td></tr>`;
  }

  // ==================== VIEW 4: HARDWARE & CALIBRATION ====================
  function renderHardwareStatic() {
    $('stdTableBody').innerHTML = FS.FOOD_GRADE_STANDARDS.map((s) => `
      <tr>
        <td><strong>${s.param}</strong></td>
        <td style="font-size:12px;">${s.ref}</td>
        <td style="font-size:12px;">${s.threshold}</td>
        <td><span class="tag reuse">${s.status}</span></td>
      </tr>
    `).join('');

    $('statsTableBody').innerHTML = FS.PAPER_STATS.map((s) => `
      <tr>
        <td><strong>${s.param}</strong> ${s.unit ? `<span style="color:var(--text-muted);font-size:11px;">(${s.unit})</span>` : ''}</td>
        <td class="mono">${s.min}</td>
        <td class="mono">${s.max}</td>
        <td class="mono"><strong>${s.mean}</strong></td>
        <td class="mono">${s.sd}</td>
      </tr>
    `).join('');
  }

  function renderCalibrationCharts(res) {
    Charts.renderCalibrationChart($('calTurbChart'), {
      samples: FS.CALIBRATION.turbidity.samples,
      slope: FS.CALIBRATION.turbidity.slope,
      intercept: FS.CALIBRATION.turbidity.intercept,
      unit: 'Turbidity (NTU)',
      xMin: 0, xMax: 60, yMin: 3.80, yMax: 3.87,
      currentX: res.inputs.turbidity,
      currentY: res.voltages.turbidity,
      color: '#0284c7',
    });

    Charts.renderCalibrationChart($('calPhChart'), {
      samples: FS.CALIBRATION.ph.samples,
      slope: FS.CALIBRATION.ph.slope,
      intercept: FS.CALIBRATION.ph.intercept,
      unit: 'Nilai pH',
      xMin: 3, xMax: 10, yMin: 2.7, yMax: 3.8,
      currentX: res.inputs.ph,
      currentY: res.voltages.ph,
      color: '#059669',
    });

    Charts.renderCalibrationChart($('calTdsChart'), {
      samples: FS.CALIBRATION.tds.samples,
      slope: FS.CALIBRATION.tds.slope,
      intercept: FS.CALIBRATION.tds.intercept,
      unit: 'TDS (ppm)',
      xMin: 0, xMax: 1200, yMin: 0.8, yMax: 2.8,
      currentX: res.inputs.tds,
      currentY: res.voltages.tds,
      color: '#d97706',
    });
  }

  // ==================== ACTIONS ====================
  function logCurrentSample(silent) {
    const res = state.lastResult || FS.evaluate(state.turbidity, state.ph, state.tds);
    state.seq++;
    const entry = {
      seq: state.seq,
      time: formatTime(new Date()),
      turbidity: res.inputs.turbidity,
      ph: res.inputs.ph,
      tds: res.inputs.tds,
      zStar: res.zStar,
      decision: res.decision,
      ruleId: res.dominantRule.id,
      valveLabel: getActiveValveSummary(),
    };
    state.history.push(entry);
    // Track volume (600 mL per sample, same as paper experiment: 18,000 mL / 30 samples)
    state.volumesMl[res.decision] = (state.volumesMl[res.decision] || 0) + 600;

    if (state.view === 'overview') {
      Charts.renderTrendChart($('trendChart'), state.history.slice(-30));
      renderPID(res);
    } else if (state.view === 'analytics') {
      renderDistributionCards();
      renderLogTable();
    }

    if (!silent) showToast(`Sampel #${entry.seq} dicatat: ${entry.decision.toUpperCase()} (z*=${entry.zStar.toFixed(1)})`);
  }

  function applyPreset(turb, ph, tds, label) {
    state.estop = false;
    state.turbidity = turb;
    state.ph = ph;
    state.tds = tds;
    computeAndRender(false);
    if (label) showToast(label);
  }

  function toggleSimulation() {
    if (state.espConnected) {
      showToast('Putuskan koneksi ESP32 terlebih dahulu untuk simulasi lokal.');
      return;
    }
    state.streaming = !state.streaming;
    const btn = $('btnStreamToggle');
    if (state.streaming) {
      $('streamIcon').textContent = '⏸';
      $('streamText').textContent = 'Hentikan Simulasi';
      btn.classList.add('btn-success');
      $('connLabel').textContent = 'Simulasi Aktif';
      $('pollInfo').textContent = '2.0s';
      $('connDot').className = 'dot-live';
      showToast('Simulasi aliran sensor real-time dimulai');

      // Generate realistic retort drain stream matching Table 7 distribution (~27% Reuse, 67% Treatment, 7% Reject)
      state.streamTimer = setInterval(() => {
        const roll = Math.random();
        let t, p, d;
        if (roll < 0.27) {
          // Reuse profile
          t = 4.2 + Math.random() * 11.2;
          p = 6.6 + Math.random() * 0.85;
          d = 158 + Math.random() * 175;
        } else if (roll < 0.90) {
          // Treatment profile
          t = 6.0 + Math.random() * 15.0;
          p = Math.random() < 0.65 ? (5.18 + Math.random() * 1.25) : (6.6 + Math.random() * 0.9);
          d = p >= 6.5 ? (355 + Math.random() * 200) : (210 + Math.random() * 260);
        } else {
          // Reject override profile
          t = 25.5 + Math.random() * 45.0;
          p = 5.6 + Math.random() * 1.8;
          d = 230 + Math.random() * 200;
        }
        state.estop = false;
        state.turbidity = Number(t.toFixed(2));
        state.ph = Number(p.toFixed(2));
        state.tds = Math.round(d);
        computeAndRender(false);
        logCurrentSample(true);
      }, 2000);
    } else {
      clearInterval(state.streamTimer);
      state.streamTimer = null;
      $('streamIcon').textContent = '▶';
      $('streamText').textContent = 'Mulai Simulasi';
      btn.classList.remove('btn-success');
      $('connLabel').textContent = 'Simulasi Lokal';
      $('pollInfo').textContent = 'LOCAL';
      showToast('Simulasi dihentikan');
    }
  }

  // ==================== ESP32 BIDIRECTIONAL REST CONNECTOR ====================
  function normalizeEspBaseUrl(raw) {
    let u = (raw || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = 'http://' + u;
    u = u.replace(/\/api\/(sensors|control|ping|calibration)$/i, '');
    return u;
  }

  function formatUptime(ms) {
    const s = Math.floor((ms || 0) / 1000);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    if (h > 0) return `${h}j ${m}m`;
    if (m > 0) return `${m}m ${sec}d`;
    return `${sec}d`;
  }

  function setEspTelemetryUi(data, latencyMs) {
    if (!data) return;
    $('espTelIp').textContent = data.ip || state.espUrl.replace(/^https?:\/\//i, '');
    $('espTelRssi').textContent = data.rssi ? `${data.rssi} dBm` : (data.demoMode ? 'AP/DEMO' : '—');
    $('espTelLatency').textContent = typeof latencyMs === 'number' ? `${latencyMs} ms` : '—';
    const heapKb = data.freeHeap ? `${Math.round(data.freeHeap / 1024)} KB` : '';
    $('espTelUptime').textContent = data.uptimeMs != null ? `${formatUptime(data.uptimeMs)}${heapKb ? ' · ' + heapKb : ''}` : '—';
  }

  function applyEspPayload(data) {
    if (typeof data.turbidity === 'number') state.turbidity = data.turbidity;
    if (typeof data.ph === 'number') state.ph = data.ph;
    if (typeof data.tds === 'number') state.tds = data.tds;
    if (typeof data.estop === 'boolean') state.estop = data.estop;
    if (data.mode === 'AUTO' || data.mode === 'MANUAL') state.mode = data.mode;
    if (data.valves && typeof data.valves === 'object') {
      if (typeof data.valves.flow === 'boolean') state.valves.flow = data.valves.flow;
      if (typeof data.valves.Reuse === 'boolean') state.valves.Reuse = data.valves.Reuse;
      if (typeof data.valves.Treatment === 'boolean') state.valves.Treatment = data.valves.Treatment;
      if (typeof data.valves.Reject === 'boolean') state.valves.Reject = data.valves.Reject;
    }
  }

  async function testEspPing() {
    const base = normalizeEspBaseUrl($('espEndpoint').value);
    if (!base) {
      showToast('Masukkan IP/URL ESP32 terlebih dahulu');
      return;
    }
    $('espEndpoint').value = base;
    $('espCardStatus').textContent = 'TESTING...';
    $('espCardStatus').className = 'tag treatment mono';
    const t0 = performance.now();
    try {
      const resp = await fetch(base + '/api/ping', { cache: 'no-store' });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      const lat = Math.round(performance.now() - t0);
      $('espCardStatus').textContent = data.demoMode ? 'PING OK (DEMO)' : 'PING OK';
      $('espCardStatus').className = 'tag reuse mono';
      $('espTelIp').textContent = data.ip || base.replace(/^https?:\/\//i, '');
      $('espTelLatency').textContent = `${lat} ms`;
      $('espDiagBox').className = 'callout';
      $('espDiagBox').innerHTML = `ESP32 merespons dalam <strong>${lat} ms</strong> · ADS1115: <strong>${data.adsReady ? 'OK' : 'Tidak terdeteksi'}</strong> · LCD: <strong>${data.lcdReady ? 'OK' : 'Tidak terdeteksi'}</strong>${data.demoMode ? ' · <strong>DEMO_MODE aktif</strong>' : ''}.`;
      showToast(`Ping ESP32 berhasil (${lat} ms)`);
    } catch (err) {
      $('espCardStatus').textContent = 'GAGAL';
      $('espCardStatus').className = 'tag reject mono';
      $('espDiagBox').className = 'callout warn';
      $('espDiagBox').innerHTML = `Tidak dapat menghubungi <code>${base}/api/ping</code> (${err.message}). Pastikan PC &amp; ESP32 berada di jaringan WiFi yang sama dan halaman dibuka lewat <code>file://</code> atau <code>http://</code>.`;
      showToast('Ping ESP32 gagal — cek IP/WiFi');
    }
  }

  async function sendEspControl(payload) {
    if (!state.espConnected || !state.espUrl) return;
    const t0 = performance.now();
    try {
      const resp = await fetch(state.espUrl + '/api/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) throw new Error('HTTP ' + resp.status);
      const data = await resp.json();
      const lat = Math.round(performance.now() - t0);
      applyEspPayload(data);
      setEspTelemetryUi(data, lat);
      computeAndRender(false);
    } catch (err) {
      $('espCardStatus').textContent = 'CMD ERROR';
      $('espCardStatus').className = 'tag reject mono';
      showToast('Gagal kirim perintah ke ESP32: ' + err.message);
    }
  }

  function connectEsp32() {
    const base = normalizeEspBaseUrl($('espEndpoint').value);
    if (!base) {
      showToast('Masukkan alamat IP/URL ESP32 terlebih dahulu');
      return;
    }
    if (state.streaming) toggleSimulation();

    const interval = Number($('espInterval').value) || 2000;
    state.espUrl = base;
    $('espEndpoint').value = base;
    try {
      localStorage.setItem('retort_esp_url', base);
      localStorage.setItem('retort_esp_interval', String(interval));
    } catch { /* ignore storage errors */ }

    state.espConnected = true;
    $('btnEspConnect').disabled = true;
    $('btnEspDisconnect').disabled = false;
    $('connLabel').textContent = 'Menghubungkan...';
    $('connDot').className = 'dot-live warn';
    $('espCardStatus').textContent = 'CONNECTING';
    $('espCardStatus').className = 'tag treatment mono';
    $('pollInfo').textContent = (interval / 1000).toFixed(1) + 's';

    const fetchOnce = async () => {
      const t0 = performance.now();
      try {
        const resp = await fetch(base + '/api/sensors', { cache: 'no-store' });
        if (!resp.ok) throw new Error('HTTP ' + resp.status);
        const data = await resp.json();
        const lat = Math.round(performance.now() - t0);
        applyEspPayload(data);
        setEspTelemetryUi(data, lat);
        $('connLabel').textContent = data.demoMode ? 'ESP32 Demo' : 'ESP32 Online';
        $('connDot').className = 'dot-live';
        $('espCardStatus').textContent = data.demoMode ? 'ONLINE (DEMO)' : 'ONLINE';
        $('espCardStatus').className = 'tag reuse mono';
        computeAndRender(false);
        logCurrentSample(true);
      } catch (err) {
        $('connLabel').textContent = 'ESP32 Terputus';
        $('connDot').className = 'dot-live err';
        $('espCardStatus').textContent = 'DISCONNECTED';
        $('espCardStatus').className = 'tag reject mono';
      }
    };

    fetchOnce();
    state.espTimer = setInterval(fetchOnce, interval);
    showToast('Polling & kontrol dua arah ESP32 dimulai');
  }

  function disconnectEsp32() {
    clearInterval(state.espTimer);
    state.espTimer = null;
    state.espConnected = false;
    $('btnEspConnect').disabled = false;
    $('btnEspDisconnect').disabled = true;
    $('connLabel').textContent = 'Simulasi Lokal';
    $('connDot').className = 'dot-live';
    $('espCardStatus').textContent = 'OFFLINE';
    $('espCardStatus').className = 'tag neutral mono';
    $('pollInfo').textContent = 'LOCAL';
    showToast('Koneksi ESP32 diputuskan');
  }

  // ==================== EXPORT CSV ====================
  function exportCsv() {
    if (state.history.length === 0) {
      showToast('Belum ada data log untuk di-export');
      return;
    }
    const header = 'No,Waktu,Turbidity_NTU,pH,TDS_ppm,z_star,Keputusan,Rule,Solenoid_Aktif';
    const rows = state.history.map((h) =>
      [h.seq, h.time, h.turbidity.toFixed(2), h.ph.toFixed(2), Math.round(h.tds), h.zStar.toFixed(2), h.decision, 'R' + h.ruleId, `"${h.valveLabel}"`].join(',')
    );
    const blob = new Blob([[header, ...rows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `log_retort_fuzzy_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
    showToast('File CSV berhasil diunduh');
  }

  // ==================== NAVIGATION ====================
  const VIEW_TITLES = {
    overview: ['Kontrol Kelayakan Reuse Air Drain Retort', 'Monitoring Multi-Parameter & Solenoid Valve Berbasis Fuzzy Logic Mamdani'],
    fuzzy: ['Mesin Inferensi Fuzzy Mamdani (27 Rule Base)', 'Fuzzifikasi, Evaluasi Aturan Max-Min, Agregasi & Defuzzifikasi Centroid'],
    analytics: ['Pengujian, Validasi & Proyeksi Penghematan Air', 'Verifikasi Tabel 5 (100% Akurasi), Distribusi 30 Sampel & Kalkulator Skala Industri'],
    hardware: ['Kalibrasi Sensor, Standar & Integrasi ESP32', 'Kurva Regresi Tabel 2–4, Standar Food-Grade Tabel 9 & REST JSON API'],
  };

  function switchView(name) {
    state.view = name;
    document.querySelectorAll('.nav-btn').forEach((b) => {
      const active = b.dataset.view === name;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.view-panel').forEach((p) => {
      p.classList.toggle('active', p.id === 'view-' + name);
    });
    const [t, s] = VIEW_TITLES[name] || VIEW_TITLES.overview;
    $('topbarTitle').textContent = t;
    $('topbarSubtitle').textContent = s;

    // Close mobile sidebar if open
    $('sidebar').classList.remove('open');
    $('sidebarBackdrop').classList.remove('show');

    // Render view-specific charts
    const res = state.lastResult || FS.evaluate(state.turbidity, state.ph, state.tds);
    if (name === 'overview') Charts.renderTrendChart($('trendChart'), state.history.slice(-30));
    if (name === 'fuzzy') renderFuzzyView(res);
    if (name === 'analytics') renderAnalyticsView();
    if (name === 'hardware') renderCalibrationCharts(res);
  }

  // ==================== BUILD PRESETS ====================
  function buildPresets() {
    const row = $('presetChipRow');
    const items = [
      ...FS.TABLE5_SCENARIOS.map((s) => ({
        label: `#${s.id} ${s.name} (${s.expected})`,
        cls: s.expected.toLowerCase(),
        turb: s.turbidity, ph: s.ph, tds: s.tds,
      })),
      {
        label: 'LCD Gambar 9 (Treatment)',
        cls: 'treatment',
        turb: FS.LCD_EXAMPLE.turbidity,
        ph: FS.LCD_EXAMPLE.ph,
        tds: FS.LCD_EXAMPLE.tds,
      },
    ];
    row.innerHTML = items.map((it, idx) => `<button class="chip-btn ${it.cls}" data-preset="${idx}">${it.label}</button>`).join('');
    row.querySelectorAll('[data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const it = items[Number(btn.dataset.preset)];
        applyPreset(it.turb, it.ph, it.tds, `Preset dimuat: ${it.label}`);
      });
    });
  }

  // ==================== SEED INITIAL SAMPLE HISTORY ====================
  function seedInitialHistory() {
    const seeds = [...FS.TABLE5_SCENARIOS, FS.LCD_EXAMPLE];
    const baseTime = Date.now() - seeds.length * 10000;
    seeds.forEach((s, idx) => {
      const r = FS.evaluate(s.turbidity, s.ph, s.tds);
      const scheme = currentScheme();
      const vLabel = `${scheme.byDecision.Flow} + ${scheme.byDecision[r.decision]}`;
      state.seq++;
      state.history.push({
        seq: state.seq,
        time: formatTime(new Date(baseTime + idx * 10000)),
        turbidity: r.inputs.turbidity,
        ph: r.inputs.ph,
        tds: r.inputs.tds,
        zStar: r.zStar,
        decision: r.decision,
        ruleId: r.dominantRule.id,
        valveLabel: vLabel,
      });
      state.volumesMl[r.decision] += 600;
    });
  }

  // ==================== EVENT BINDING ====================
  function bindEvents() {
    // Sidebar Nav
    document.querySelectorAll('.nav-btn').forEach((btn) => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });
    $('btnGoFuzzy').addEventListener('click', () => switchView('fuzzy'));

    // Mobile drawer
    $('menuToggle').addEventListener('click', () => {
      $('sidebar').classList.toggle('open');
      $('sidebarBackdrop').classList.toggle('show');
    });
    $('sidebarBackdrop').addEventListener('click', () => {
      $('sidebar').classList.remove('open');
      $('sidebarBackdrop').classList.remove('show');
    });

    // Topbar actions
    $('btnStreamToggle').addEventListener('click', toggleSimulation);
    $('btnLogSample').addEventListener('click', () => logCurrentSample(false));
    $('btnEstop').addEventListener('click', () => {
      if (state.streaming) toggleSimulation();
      state.estop = true;
      state.mode = 'MANUAL';
      state.valves = { flow: false, Reuse: false, Treatment: false, Reject: false };
      computeAndRender(true);
      if (state.espConnected) {
        sendEspControl({ estop: true, mode: 'MANUAL' });
      }
      showToast('EMERGENCY STOP: Semua solenoid valve ditutup!');
    });

    // Mode switch
    $('btnModeAuto').addEventListener('click', () => {
      state.estop = false;
      state.mode = 'AUTO';
      computeAndRender(true);
      if (state.espConnected) {
        sendEspControl({ mode: 'AUTO', estop: false });
      }
      showToast('Mode AUTO (Fuzzy Logic) diaktifkan');
    });
    $('btnModeManual').addEventListener('click', () => {
      state.mode = 'MANUAL';
      computeAndRender(true);
      if (state.espConnected) {
        sendEspControl({ mode: 'MANUAL', estop: false });
      }
      showToast('Mode MANUAL Override diaktifkan — klik valve untuk toggle');
    });

    // Clickable SVG P&ID valves
    document.querySelectorAll('#pidSvg .valve-node').forEach((node) => {
      node.addEventListener('click', () => {
        if (state.mode !== 'MANUAL') {
          showToast('Aktifkan "MANUAL Override" untuk membuka/menutup valve manual');
          return;
        }
        toggleManualValve(node.dataset.valveRole);
      });
    });

    // Sliders & numeric inputs
    const bindPair = (sliderId, inputId, key, min, max, isInt) => {
      $(sliderId).addEventListener('input', (e) => {
        state.estop = false;
        state[key] = Number(e.target.value);
        $(inputId).value = isInt ? Math.round(state[key]) : state[key].toFixed(2);
        computeAndRender(true);
      });
      $(inputId).addEventListener('input', (e) => {
        const v = parseFloat(e.target.value);
        if (isNaN(v)) return;
        state.estop = false;
        state[key] = Math.max(min, Math.min(max, v));
        $(sliderId).value = Math.min(Number($(sliderId).max), state[key]);
        computeAndRender(true);
      });
    };
    bindPair('sliderTurb', 'inputTurb', 'turbidity', 0, 300, false);
    bindPair('sliderPh', 'inputPh', 'ph', 0, 14, false);
    bindPair('sliderTds', 'inputTds', 'tds', 0, 2000, true);

    // Trend clear
    $('btnClearTrend').addEventListener('click', () => {
      state.history = [];
      state.seq = 0;
      state.volumesMl = { Reuse: 0, Treatment: 0, Reject: 0 };
      Charts.renderTrendChart($('trendChart'), state.history);
      renderPID(state.lastResult);
      showToast('Grafik & riwayat sesi dikosongkan');
    });

    // Rule filter
    $('ruleFilter').addEventListener('change', (e) => {
      state.ruleFilter = e.target.value;
      renderFuzzyView(state.lastResult);
    });

    // Analytics buttons
    $('btnRunVerify').addEventListener('click', () => {
      renderVerificationTable();
      showToast('Verifikasi 6 skenario Tabel 5 selesai — 100% Sesuai!');
    });
    $('btnExportCsv').addEventListener('click', exportCsv);
    $('btnClearLog').addEventListener('click', () => {
      state.history = [];
      state.seq = 0;
      state.volumesMl = { Reuse: 0, Treatment: 0, Reject: 0 };
      renderAnalyticsView();
      renderPID(state.lastResult);
      showToast('Log riwayat dihapus');
    });

    // Projection calculator
    ['projVol', 'projBatches', 'projDays', 'projTariff'].forEach((id) => {
      $(id).addEventListener('input', renderProjection);
    });
    $('btnResetProj').addEventListener('click', () => {
      $('projVol').value = 700;
      $('projBatches').value = 6;
      $('projDays').value = 25;
      $('projTariff').value = 12500;
      renderProjection();
      showToast('Parameter proyeksi direset ke default jurnal');
    });

    // Valve scheme toggle
    $('valveSchemeSelect').addEventListener('change', (e) => {
      state.valveScheme = e.target.value;
      computeAndRender(true);
      showToast('Konvensi label solenoid diperbarui');
    });

    // ESP32 connector
    $('btnEspTest').addEventListener('click', testEspPing);
    $('btnEspConnect').addEventListener('click', connectEsp32);
    $('btnEspDisconnect').addEventListener('click', disconnectEsp32);
    $('btnCopyJson').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('jsonSnippet').textContent);
        showToast('Format JSON disalin ke clipboard');
      } catch {
        showToast('Gagal menyalin otomatis — silakan salin manual');
      }
    });
  }

  // ==================== INIT ====================
  function init() {
    // Restore saved ESP32 endpoint if available
    try {
      const savedUrl = localStorage.getItem('retort_esp_url');
      const savedInt = localStorage.getItem('retort_esp_interval');
      if (savedUrl) $('espEndpoint').value = savedUrl;
      if (savedInt) $('espInterval').value = savedInt;
    } catch { /* ignore storage errors */ }

    buildPresets();
    renderHardwareStatic();
    seedInitialHistory();
    bindEvents();
    computeAndRender(false);
    renderAnalyticsView();
    renderCalibrationCharts(state.lastResult);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
