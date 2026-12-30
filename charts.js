/**
 * Pure-SVG Charting Utilities for Retort Water Reuse Dashboard
 * Zero external library dependencies - crisp vector rendering offline
 */
(function (global) {
  'use strict';

  function esc(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  /**
   * Render a Fuzzy Membership Function chart (Gambar 4, 5, 6)
   */
  function renderMembershipChart(container, config) {
    if (!container) return;
    const { min, max, sets, value, unit, title, thresholdLine, thresholdLabel } = config;
    const W = 500, H = 205;
    const pad = { top: 22, right: 18, bottom: 34, left: 42 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const sx = (v) => pad.left + ((Math.max(min, Math.min(max, v)) - min) / (max - min)) * pw;
    const sy = (m) => pad.top + (1 - Math.max(0, Math.min(1, m))) * ph;

    let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${esc(title)}">`;

    // Background grid
    for (let i = 0; i <= 4; i++) {
      const m = i * 0.25;
      const y = sy(m);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${m.toFixed(2)}</text>`;
    }

    // X ticks (5 ticks)
    const ticks = 5;
    for (let i = 0; i <= ticks; i++) {
      const v = min + ((max - min) * i) / ticks;
      const x = sx(v);
      svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${H - pad.bottom}" stroke="#f1f5f9" stroke-width="1"/>`;
      const lbl = max <= 20 ? v.toFixed(1) : Math.round(v);
      svg += `<text x="${x}" y="${H - pad.bottom + 16}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${lbl}</text>`;
    }

    // Optional threshold vertical line (e.g., 25 NTU or 500 ppm)
    if (typeof thresholdLine === 'number' && thresholdLine >= min && thresholdLine <= max) {
      const tx = sx(thresholdLine);
      svg += `<line x1="${tx}" y1="${pad.top}" x2="${tx}" y2="${H - pad.bottom}" stroke="#dc2626" stroke-width="1.2" stroke-dasharray="4 3" opacity="0.75"/>`;
      if (thresholdLabel) {
        svg += `<text x="${Math.min(tx + 4, W - 76)}" y="${pad.top + 11}" font-size="9.5" fill="#b91c1c" font-weight="600">${esc(thresholdLabel)}</text>`;
      }
    }

    // Draw each fuzzy set curve
    const sampleCount = 160;
    const setNames = Object.keys(sets);
    for (const name of setNames) {
      const def = sets[name];
      let d = '';
      for (let i = 0; i <= sampleCount; i++) {
        const xv = min + ((max - min) * i) / sampleCount;
        const yv = FuzzySystem.evalSet(def, xv);
        d += (i === 0 ? 'M' : 'L') + sx(xv).toFixed(1) + ' ' + sy(yv).toFixed(1) + ' ';
      }
      const areaD = d + `L${sx(max).toFixed(1)} ${sy(0).toFixed(1)} L${sx(min).toFixed(1)} ${sy(0).toFixed(1)} Z`;
      svg += `<path d="${areaD}" fill="${def.color}" fill-opacity="0.08"/>`;
      svg += `<path d="${d}" fill="none" stroke="${def.color}" stroke-width="2.2" stroke-linejoin="round"/>`;
    }

    // Axes
    svg += `<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;
    svg += `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;

    // Live cursor line & dots
    if (typeof value === 'number') {
      const cx = sx(value);
      svg += `<line x1="${cx}" y1="${pad.top}" x2="${cx}" y2="${H - pad.bottom}" stroke="#0f172a" stroke-width="1.6" stroke-dasharray="3 2"/>`;
      const clampedLabel = value > max ? `>${max}` : (max <= 20 ? value.toFixed(2) : Math.round(value));
      svg += `<rect x="${Math.max(pad.left, Math.min(cx - 24, W - pad.right - 48))}" y="3" width="48" height="16" rx="4" fill="#0f172a"/>`;
      svg += `<text x="${Math.max(pad.left + 24, Math.min(cx, W - pad.right - 24))}" y="14" text-anchor="middle" font-size="9.5" fill="#fff" font-family="Consolas, monospace" font-weight="700">${clampedLabel}</text>`;

      for (const name of setNames) {
        const def = sets[name];
        const m = FuzzySystem.evalSet(def, value);
        if (m > 0.005) {
          const cy = sy(m);
          svg += `<circle cx="${cx}" cy="${cy}" r="4.8" fill="${def.color}" stroke="#fff" stroke-width="2"/>`;
        }
      }
    }

    // Legend top-right
    let lx = W - pad.right;
    for (let i = setNames.length - 1; i >= 0; i--) {
      const name = setNames[i];
      const def = sets[name];
      const tw = name.length * 6.5 + 18;
      lx -= tw;
      svg += `<rect x="${lx}" y="${H - 13}" width="10" height="4" rx="2" fill="${def.color}"/>`;
      svg += `<text x="${lx + 14}" y="${H - 7}" font-size="10.5" fill="#475569" font-weight="600">${esc(name)}</text>`;
      lx -= 10;
    }

    if (unit) {
      svg += `<text x="${pad.left}" y="${H - 7}" font-size="10.5" fill="#64748b" font-weight="600">Satuan: ${esc(unit)}</text>`;
    }

    svg += `</svg>`;
    container.innerHTML = svg;
  }

  /**
   * Render Output Aggregation & Centroid Defuzzification Chart (Gambar 7 + live shaded area)
   */
  function renderDefuzzChart(container, result) {
    if (!container || !result) return;
    const W = 540, H = 225;
    const pad = { top: 26, right: 20, bottom: 36, left: 42 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const sx = (z) => pad.left + (z / 100) * pw;
    const sy = (m) => pad.top + (1 - Math.max(0, Math.min(1, m))) * ph;

    let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Agregasi dan Defuzzifikasi Centroid">`;

    // Horizontal grid
    for (let i = 0; i <= 4; i++) {
      const m = i * 0.25;
      const y = sy(m);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${m.toFixed(2)}</text>`;
    }

    // X grid 0..100 step 10
    for (let z = 0; z <= 100; z += 10) {
      const x = sx(z);
      svg += `<line x1="${x}" y1="${pad.top}" x2="${x}" y2="${H - pad.bottom}" stroke="#f1f5f9" stroke-width="1"/>`;
      svg += `<text x="${x}" y="${H - pad.bottom + 16}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${z}</text>`;
    }

    // Base membership outlines (dashed subtle)
    const outSets = FuzzySystem.MEMBERSHIP_PARAMS.output.sets;
    for (const [name, def] of Object.entries(outSets)) {
      let d = '';
      for (let z = 0; z <= 100; z += 1) {
        const yv = FuzzySystem.evalSet(def, z);
        d += (z === 0 ? 'M' : 'L') + sx(z).toFixed(1) + ' ' + sy(yv).toFixed(1) + ' ';
      }
      svg += `<path d="${d}" fill="none" stroke="${def.color}" stroke-width="1.5" stroke-dasharray="4 3" opacity="0.65"/>`;
    }

    // Shaded aggregated envelope
    const pts = result.curvePoints;
    if (pts.length > 0) {
      let envD = `M${sx(0).toFixed(1)} ${sy(0).toFixed(1)} `;
      for (const p of pts) {
        envD += `L${sx(p.z).toFixed(1)} ${sy(p.muAgg).toFixed(1)} `;
      }
      envD += `L${sx(100).toFixed(1)} ${sy(0).toFixed(1)} Z`;
      const fillCol =
        result.decision === 'Reuse' ? '#059669' :
        result.decision === 'Reject' ? '#dc2626' : '#d97706';
      svg += `<path d="${envD}" fill="${fillCol}" fill-opacity="0.28" stroke="${fillCol}" stroke-width="2" stroke-linejoin="round"/>`;
    }

    // Axes
    svg += `<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;
    svg += `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;

    // Centroid z* vertical line
    const zx = sx(result.zStar);
    svg += `<line x1="${zx}" y1="${pad.top - 2}" x2="${zx}" y2="${H - pad.bottom}" stroke="#0f172a" stroke-width="2.2"/>`;
    const bx = Math.max(pad.left, Math.min(zx - 46, W - pad.right - 92));
    svg += `<rect x="${bx}" y="3" width="92" height="19" rx="5" fill="#0f172a"/>`;
    svg += `<text x="${bx + 46}" y="16" text-anchor="middle" font-size="10.5" fill="#fff" font-family="Consolas, monospace" font-weight="700">z* = ${result.zStar.toFixed(2)}</text>`;

    // Bottom zone labels
    svg += `<text x="${sx(18)}" y="${H - 7}" text-anchor="middle" font-size="10.5" fill="#dc2626" font-weight="700">Reject (0–40)</text>`;
    svg += `<text x="${sx(50)}" y="${H - 7}" text-anchor="middle" font-size="10.5" fill="#d97706" font-weight="700">Treatment (30–70)</text>`;
    svg += `<text x="${sx(83)}" y="${H - 7}" text-anchor="middle" font-size="10.5" fill="#059669" font-weight="700">Reuse (60–100)</text>`;

    svg += `</svg>`;
    container.innerHTML = svg;
  }

  /**
   * Render Live Multi-Parameter Trend Chart
   */
  function renderTrendChart(container, history) {
    if (!container) return;
    if (!history || history.length === 0) {
      container.innerHTML = `<div style="padding:36px;text-align:center;color:#64748b;font-size:12.5px;">Belum ada data riwayat. Aktifkan simulasi atau klik "Catat Sampel".</div>`;
      return;
    }

    const W = 720, H = 205;
    const pad = { top: 20, right: 20, bottom: 32, left: 40 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const n = history.length;
    const sx = (i) => n === 1 ? pad.left + pw / 2 : pad.left + (i / (n - 1)) * pw;
    const sy = (val) => pad.top + (1 - Math.max(0, Math.min(100, val)) / 100) * ph;

    let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Tren Real-Time Nilai z* dan Turbidity">`;

    // Zone backgrounds
    svg += `<rect x="${pad.left}" y="${sy(100)}" width="${pw}" height="${sy(65.5) - sy(100)}" fill="#ecfdf5" opacity="0.6"/>`;
    svg += `<rect x="${pad.left}" y="${sy(65.5)}" width="${pw}" height="${sy(34.5) - sy(65.5)}" fill="#fffbeb" opacity="0.55"/>`;
    svg += `<rect x="${pad.left}" y="${sy(34.5)}" width="${pw}" height="${sy(0) - sy(34.5)}" fill="#fef2f2" opacity="0.55"/>`;

    // Grid lines
    for (let v = 0; v <= 100; v += 25) {
      const y = sy(v);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${v}</text>`;
    }

    // Build z* line & turbidity scaled line (capped 0..100 for display)
    let zPath = '', tPath = '';
    history.forEach((pt, i) => {
      const x = sx(i).toFixed(1);
      const yz = sy(pt.zStar).toFixed(1);
      const yt = sy(Math.min(100, pt.turbidity)).toFixed(1);
      zPath += (i === 0 ? 'M' : 'L') + x + ' ' + yz + ' ';
      tPath += (i === 0 ? 'M' : 'L') + x + ' ' + yt + ' ';
    });

    svg += `<path d="${tPath}" fill="none" stroke="#94a3b8" stroke-width="1.6" stroke-dasharray="4 3" stroke-linejoin="round"/>`;
    svg += `<path d="${zPath}" fill="none" stroke="#0284c7" stroke-width="2.4" stroke-linejoin="round"/>`;

    // Dots colored by decision
    history.forEach((pt, i) => {
      const c = pt.decision === 'Reuse' ? '#059669' : pt.decision === 'Reject' ? '#dc2626' : '#d97706';
      svg += `<circle cx="${sx(i).toFixed(1)}" cy="${sy(pt.zStar).toFixed(1)}" r="3.6" fill="${c}" stroke="#fff" stroke-width="1.5"><title>#${pt.seq} z*=${pt.zStar.toFixed(1)} (${pt.decision}) | T=${pt.turbidity.toFixed(2)} NTU, pH=${pt.ph.toFixed(2)}, TDS=${Math.round(pt.tds)} ppm</title></circle>`;
    });

    // Axes
    svg += `<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;
    svg += `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;

    // Legend
    svg += `<line x1="${pad.left}" y1="${H - 10}" x2="${pad.left + 18}" y2="${H - 10}" stroke="#0284c7" stroke-width="2.5"/>`;
    svg += `<text x="${pad.left + 23}" y="${H - 6}" font-size="10.5" fill="#0f172a" font-weight="600">Skor Fuzzy z* (0–100)</text>`;
    svg += `<line x1="${pad.left + 170}" y1="${H - 10}" x2="${pad.left + 188}" y2="${H - 10}" stroke="#94a3b8" stroke-width="1.8" stroke-dasharray="4 3"/>`;
    svg += `<text x="${pad.left + 193}" y="${H - 6}" font-size="10.5" fill="#64748b" font-weight="600">Turbidity (NTU, skala 0–100)</text>`;

    // First & last timestamp
    svg += `<text x="${W - pad.right}" y="${H - 6}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="Consolas, monospace">${history.length} pembacaan terakhir</text>`;

    svg += `</svg>`;
    container.innerHTML = svg;
  }

  /**
   * Render Donut Distribution Chart (Table 6 / 8)
   */
  function renderDonutChart(container, items, centerTitle, centerSub) {
    if (!container) return;
    const total = items.reduce((s, it) => s + it.value, 0) || 1;
    const size = 210;
    const cx = size / 2, cy = size / 2, r = 74, strokeW = 28;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    let svg = `<svg viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg" style="max-width:210px;margin:0 auto;display:block;">`;
    svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#f1f5f9" stroke-width="${strokeW}"/>`;

    for (const it of items) {
      if (it.value <= 0) continue;
      const frac = it.value / total;
      const dash = frac * circ;
      svg += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${it.color}" stroke-width="${strokeW}" stroke-dasharray="${dash.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${esc(it.label)}: ${it.value} (${(frac * 100).toFixed(2)}%)</title></circle>`;
      offset += dash;
    }

    svg += `<text x="${cx}" y="${cy - 3}" text-anchor="middle" font-size="22" font-weight="800" fill="#0f172a" font-family="Consolas, monospace">${esc(centerTitle)}</text>`;
    svg += `<text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="11" fill="#64748b" font-weight="600">${esc(centerSub)}</text>`;
    svg += `</svg>`;
    container.innerHTML = svg;
  }

  /**
   * Render Sensor Calibration Scatter + Linear Fit Chart (Tables 2, 3, 4)
   */
  function renderCalibrationChart(container, config) {
    if (!container) return;
    const { samples, slope, intercept, unit, xMin, xMax, yMin, yMax, currentX, currentY, color } = config;
    const W = 400, H = 195;
    const pad = { top: 18, right: 16, bottom: 32, left: 48 };
    const pw = W - pad.left - pad.right;
    const ph = H - pad.top - pad.bottom;

    const sx = (x) => pad.left + ((x - xMin) / (xMax - xMin)) * pw;
    const sy = (y) => pad.top + (1 - (y - yMin) / (yMax - yMin)) * ph;

    let svg = `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;

    for (let i = 0; i <= 4; i++) {
      const yv = yMin + ((yMax - yMin) * i) / 4;
      const y = sy(yv);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 6}" y="${y + 4}" text-anchor="end" font-size="10" fill="#64748b" font-family="Consolas, monospace">${yv.toFixed(2)}V</text>`;
    }

    for (let i = 0; i <= 4; i++) {
      const xv = xMin + ((xMax - xMin) * i) / 4;
      const x = sx(xv);
      svg += `<text x="${x}" y="${H - pad.bottom + 15}" text-anchor="middle" font-size="10" fill="#64748b" font-family="Consolas, monospace">${xMax <= 20 ? xv.toFixed(1) : Math.round(xv)}</text>`;
    }

    // Linear regression line
    const yStart = intercept + slope * xMin;
    const yEnd = intercept + slope * xMax;
    svg += `<line x1="${sx(xMin)}" y1="${sy(yStart)}" x2="${sx(xMax)}" y2="${sy(yEnd)}" stroke="${color}" stroke-width="2" stroke-dasharray="5 3"/>`;

    // Calibration data points
    for (const s of samples) {
      const px = sx(s.ref), py = sy(s.avg);
      svg += `<circle cx="${px}" cy="${py}" r="5" fill="${color}" stroke="#fff" stroke-width="2"><title>${esc(s.label)} → ${s.avg.toFixed(3)} V</title></circle>`;
    }

    // Live operating point
    if (typeof currentX === 'number' && typeof currentY === 'number' && currentX >= xMin && currentX <= xMax) {
      const cx = sx(currentX);
      const cy = sy(Math.max(yMin, Math.min(yMax, currentY)));
      svg += `<circle cx="${cx}" cy="${cy}" r="6" fill="none" stroke="#0f172a" stroke-width="2"/>`;
      svg += `<circle cx="${cx}" cy="${cy}" r="2.6" fill="#0f172a"/>`;
    }

    svg += `<line x1="${pad.left}" y1="${H - pad.bottom}" x2="${W - pad.right}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;
    svg += `<line x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${H - pad.bottom}" stroke="#94a3b8" stroke-width="1.2"/>`;
    svg += `<text x="${pad.left + pw / 2}" y="${H - 5}" text-anchor="middle" font-size="10.5" fill="#475569" font-weight="600">${esc(unit)}</text>`;
    svg += `</svg>`;
    container.innerHTML = svg;
  }

  global.Charts = {
    renderMembershipChart,
    renderDefuzzChart,
    renderTrendChart,
    renderDonutChart,
    renderCalibrationChart,
  };
})(window);
