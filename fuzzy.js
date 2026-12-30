/**
 * Retort Drain Water Reuse - Mamdani Fuzzy Inference Engine & Paper Data
 * Based on: Hadist et al. (2026), Jurnal Al Ulum LPPM Univ. Al Washliyah Medan,
 * Vol. 14 No. 1, pp. 38-52.
 */
(function (global) {
  'use strict';

  /** Trapezoidal membership function [a, b, c, d] */
  function trapezoid(x, a, b, c, d) {
    if (x <= a) return a === b ? 1 : 0;
    if (x >= d) return c === d ? 1 : 0;
    if (x >= b && x <= c) return 1;
    if (x > a && x < b) return (x - a) / (b - a);
    if (x > c && x < d) return (d - x) / (d - c);
    return 0;
  }

  /** Triangular membership function [a, b, c] */
  function triangular(x, a, b, c) {
    if (x <= a || x >= c) return 0;
    if (x === b) return 1;
    if (x > a && x < b) return (x - a) / (b - a);
    return (c - x) / (c - b);
  }

  const MEMBERSHIP_PARAMS = {
    turbidity: {
      min: 0,
      max: 200, // Chart domain in paper (sensor spec up to 300 NTU)
      sensorMax: 300,
      sets: {
        Low: { type: 'trap', pts: [0, 0, 2.5, 5], color: '#059669' },
        Medium: { type: 'tri', pts: [2.5, 15, 25], color: '#D97706' },
        High: { type: 'trap', pts: [20, 25, 300, 300], color: '#DC2626' },
      },
    },
    ph: {
      min: 0,
      max: 14,
      sets: {
        Asam: { type: 'trap', pts: [0, 0, 6.0, 7.0], color: '#DC2626' },
        Netral: { type: 'tri', pts: [6.5, 7.0, 8.5], color: '#059669' },
        Basa: { type: 'trap', pts: [8.0, 8.5, 14, 14], color: '#2563EB' },
      },
    },
    tds: {
      min: 0,
      max: 2000,
      sets: {
        Low: { type: 'trap', pts: [0, 0, 200, 350], color: '#059669' },
        Medium: { type: 'tri', pts: [300, 500, 700], color: '#D97706' },
        High: { type: 'trap', pts: [500, 800, 2000, 2000], color: '#DC2626' },
      },
    },
    output: {
      min: 0,
      max: 100,
      sets: {
        Reject: { type: 'trap', pts: [0, 0, 14, 40], color: '#DC2626' },
        Treatment: { type: 'tri', pts: [30, 50, 70], color: '#D97706' },
        Reuse: { type: 'trap', pts: [60, 85, 100, 100], color: '#059669' },
      },
    },
  };

  function evalSet(def, x) {
    if (def.type === 'trap') {
      return trapezoid(x, def.pts[0], def.pts[1], def.pts[2], def.pts[3]);
    }
    return triangular(x, def.pts[0], def.pts[1], def.pts[2]);
  }

  /**
   * 27 Fuzzy Rule Base (3 x 3 x 3)
   * Ordering matches paper text explicitly:
   * - Rules 1..9  : Turbidity = High -> Reject (override priority)
   * - Rule 11     : Turbidity = Medium, TDS = Low, pH = Netral -> Reuse
   * - Rule 20     : Turbidity = Low,    TDS = Low, pH = Netral -> Reuse
   * - All others  : Treatment (16 rules)
   * Distribution: 9 Reject (33.3%), 16 Treatment (59.3%), 2 Reuse (7.4%)
   */
  const RULE_BASE = [];
  (function buildRules() {
    const tLevels = ['High', 'Medium', 'Low'];
    const tdsLevels = ['Low', 'Medium', 'High'];
    const phLevels = ['Asam', 'Netral', 'Basa'];
    let id = 1;
    for (const turb of tLevels) {
      for (const tds of tdsLevels) {
        for (const ph of phLevels) {
          let output = 'Treatment';
          let note = 'Kondisi tidak optimal → Pengolahan lanjutan';
          let isOverride = false;
          if (turb === 'High') {
            output = 'Reject';
            note = 'Override prioritas turbidity tinggi (≥25 NTU)';
            isOverride = true;
          } else if (tds === 'Low' && ph === 'Netral') {
            output = 'Reuse';
            note = 'pH Netral + TDS Low wajib → Layak reuse';
          } else if (ph !== 'Netral' && tds === 'Low') {
            note = 'Syarat mutlak pH Netral tidak terpenuhi';
          } else if (tds !== 'Low' && ph === 'Netral') {
            note = 'TDS di atas batas konservatif (<350 ppm)';
          } else {
            note = 'pH non-netral & TDS tidak rendah';
          }
          RULE_BASE.push({ id, turb, tds, ph, output, isOverride, note });
          id++;
        }
      }
    }
  })();

  /** Fuzzify a single input set */
  function fuzzify(turbidity, ph, tds) {
    const t = Math.max(0, Math.min(300, Number(turbidity) || 0));
    const p = Math.max(0, Math.min(14, Number(ph) || 0));
    const d = Math.max(0, Math.min(2000, Number(tds) || 0));

    return {
      turbidity: {
        Low: evalSet(MEMBERSHIP_PARAMS.turbidity.sets.Low, t),
        Medium: evalSet(MEMBERSHIP_PARAMS.turbidity.sets.Medium, t),
        High: evalSet(MEMBERSHIP_PARAMS.turbidity.sets.High, t),
      },
      ph: {
        Asam: evalSet(MEMBERSHIP_PARAMS.ph.sets.Asam, p),
        Netral: evalSet(MEMBERSHIP_PARAMS.ph.sets.Netral, p),
        Basa: evalSet(MEMBERSHIP_PARAMS.ph.sets.Basa, p),
      },
      tds: {
        Low: evalSet(MEMBERSHIP_PARAMS.tds.sets.Low, d),
        Medium: evalSet(MEMBERSHIP_PARAMS.tds.sets.Medium, d),
        High: evalSet(MEMBERSHIP_PARAMS.tds.sets.High, d),
      },
    };
  }

  /**
   * Sensor calibration equations derived from Tables 2, 3, and 4
   */
  const CALIBRATION = {
    turbidity: {
      unit: 'NTU',
      slope: -0.000667, // V / NTU
      intercept: 3.853667, // V at 0 NTU (1 NTU -> 3.853V, 25 -> 3.837V, 50 -> 3.821V)
      repeatability: '< 0.3%',
      samples: [
        { label: '1 NTU', ref: 1, u1: 3.852, u2: 3.853, u3: 3.853, avg: 3.853 },
        { label: '25 NTU', ref: 25, u1: 3.837, u2: 3.836, u3: 3.837, avg: 3.837 },
        { label: '50 NTU', ref: 50, u1: 3.821, u2: 3.821, u3: 3.821, avg: 3.821 },
      ],
      valueToVolt: (ntu) => 3.853667 - 0.000667 * Math.max(0, Math.min(300, ntu)),
      voltToValue: (v) => Math.max(0, Math.min(300, (3.853667 - v) / 0.000667)),
    },
    ph: {
      unit: 'pH',
      slope: -0.151, // V / pH avg
      intercept: 4.242, // fitted across 4.01 (3.636V), 6.86 (3.208V), 9.18 (2.854V)
      repeatability: '< 0.25%',
      samples: [
        { label: 'Buffer 4.01', ref: 4.01, u1: 3.636, u2: 3.632, u3: 3.640, avg: 3.636 },
        { label: 'Buffer 6.86', ref: 6.86, u1: 3.205, u2: 3.206, u3: 3.214, avg: 3.208 },
        { label: 'Buffer 9.18', ref: 9.18, u1: 2.853, u2: 2.854, u3: 2.855, avg: 2.854 },
      ],
      valueToVolt: (ph) => 4.242 - 0.151 * Math.max(0, Math.min(14, ph)),
      voltToValue: (v) => Math.max(0, Math.min(14, (4.242 - v) / 0.151)),
    },
    tds: {
      unit: 'ppm',
      slope: 0.001524, // V / ppm (1.524 mV/ppm)
      intercept: 0.843, // 500 ppm -> 1.605V, 1000 ppm -> 2.367V
      repeatability: '< 0.296%',
      samples: [
        { label: '500 ppm', ref: 500, u1: 1.601, u2: 1.606, u3: 1.608, avg: 1.605 },
        { label: '1000 ppm', ref: 1000, u1: 2.366, u2: 2.368, u3: 2.369, avg: 2.367 },
      ],
      valueToVolt: (ppm) => 0.843 + 0.001524 * Math.max(0, Math.min(2000, ppm)),
      voltToValue: (v) => Math.max(0, Math.min(2000, (v - 0.843) / 0.001524)),
    },
  };

  /**
   * Valve mappings (note minor numbering difference in paper p.3-4 vs Table 6 p.10)
   */
  const VALVE_SCHEMES = {
    hardware: {
      id: 'hardware',
      label: 'Skema Rangkaian & Hal. 3–4',
      valves: {
        SV1: { key: 'SV1', name: 'Flow Control Gate', relay: 'Gate', role: 'flow', desc: 'Gerbang aliran utama pasca baca sensor' },
        SV2: { key: 'SV2', name: 'Tangki Reuse', relay: 'Relay 1', role: 'Reuse', desc: 'Air layak pakai ulang langsung' },
        SV3: { key: 'SV3', name: 'Tangki Treatment', relay: 'Relay 2', role: 'Treatment', desc: 'Filtrasi sederhana & penyesuaian pH' },
        SV4: { key: 'SV4', name: 'WWTP (Reject)', relay: 'Relay 3', role: 'Reject', desc: 'Pembuangan limbah ke IPAL/WWTP' },
      },
      byDecision: { Reuse: 'SV2', Treatment: 'SV3', Reject: 'SV4', Flow: 'SV1' },
    },
    table6: {
      id: 'table6',
      label: 'Penomoran Tabel 6 (Hal. 10–11)',
      valves: {
        SV1: { key: 'SV1', name: 'Tangki Reuse', relay: 'Relay 1', role: 'Reuse', desc: 'Air layak pakai ulang langsung' },
        SV2: { key: 'SV2', name: 'Tangki Treatment', relay: 'Relay 2', role: 'Treatment', desc: 'Filtrasi sederhana & penyesuaian pH' },
        SV3: { key: 'SV3', name: 'WWTP (Reject)', relay: 'Relay 3', role: 'Reject', desc: 'Pembuangan limbah ke IPAL/WWTP' },
        SV4: { key: 'SV4', name: 'Flow Control Gate', relay: 'Gate', role: 'flow', desc: 'Gerbang aliran utama pasca baca sensor' },
      },
      byDecision: { Reuse: 'SV1', Treatment: 'SV2', Reject: 'SV3', Flow: 'SV4' },
    },
  };

  /** Paper Table 5: 6 Fuzzy Logic Verification Scenarios */
  const TABLE5_SCENARIOS = [
    { id: 1, name: 'Optimal Bersih', turbidity: 4.08, tds: 260, ph: 6.86, expected: 'Reuse' },
    { id: 2, name: 'Sedang-Bersih', turbidity: 16.79, tds: 227, ph: 7.44, expected: 'Reuse' },
    { id: 3, name: 'Ambang TDS', turbidity: 8.83, tds: 350, ph: 7.14, expected: 'Treatment' },
    { id: 4, name: 'Asam & TDS Tinggi', turbidity: 11.53, tds: 554, ph: 5.18, expected: 'Treatment' },
    { id: 5, name: 'Kekeruhan Tinggi 1', turbidity: 68.83, tds: 320, ph: 5.75, expected: 'Reject' },
    { id: 6, name: 'Kekeruhan Tinggi 2', turbidity: 119.74, tds: 301, ph: 7.10, expected: 'Reject' },
  ];

  /** Paper LCD Example (Gambar 9) */
  const LCD_EXAMPLE = {
    name: 'Contoh LCD Gambar 9',
    turbidity: 12.93,
    tds: 332,
    ph: 5.66,
    expected: 'Treatment',
  };

  /** Paper Table 6 & 8: 30 Samples Distribution */
  const PAPER_DISTRIBUTION = {
    totalSamples: 30,
    totalVolumeMl: 18000,
    items: [
      { category: 'Reuse', samples: 8, pct: 26.67, volumeMl: 4800, color: '#059669', usage: 'Digunakan langsung untuk proses retort berikutnya' },
      { category: 'Treatment', samples: 20, pct: 66.67, volumeMl: 12000, color: '#D97706', usage: 'Recovery melalui filtrasi sederhana & penyesuaian pH' },
      { category: 'Reject', samples: 2, pct: 6.67, volumeMl: 1200, color: '#DC2626', usage: 'Dibuang ke WWTP / pengolahan limbah utama' },
    ],
    recoverableMl: 16800,
    recoverablePct: 93.33,
  };

  /** Paper Table 7: Descriptive Statistics */
  const PAPER_STATS = [
    { param: 'Turbidity', unit: 'NTU', min: 4.19, max: 30.60, mean: 12.83, sd: 5.78, note: 'Rata-rata kategori Medium (2.5–25 NTU)' },
    { param: 'pH', unit: '', min: 5.18, max: 7.47, mean: 6.54, sd: 0.69, note: '60% Netral, 40% Asam, 0% Basa' },
    { param: 'TDS', unit: 'ppm', min: 158, max: 554, mean: 318.77, sd: 81.42, note: '80% kategori Low (<350 ppm)' },
  ];

  /** Paper Table 9: Food-Grade Standards */
  const FOOD_GRADE_STANDARDS = [
    { param: 'Turbidity', ref: '< 25 NTU (Permenkes 32/2017)', threshold: 'High ≥ 25 NTU → Reject (Override)', status: 'Sesuai' },
    { param: 'pH', ref: '6.5 – 8.5 (WHO, 2007)', threshold: 'Netral 6.5–8.5 wajib untuk Reuse', status: 'Sesuai' },
    { param: 'TDS', ref: '< 500 ppm (SNI 3553:2015)', threshold: 'Low < 350 ppm (margin +30%), Medium < 700', status: 'Sesuai' },
  ];

  /**
   * Full Mamdani Inference Pipeline (Max-Min + Discrete Centroid Defuzzification)
   */
  function evaluate(rawTurbidity, rawPh, rawTds) {
    const turbidity = Math.max(0, Math.min(300, Number(rawTurbidity) || 0));
    const ph = Math.max(0, Math.min(14, Number(rawPh) || 0));
    const tds = Math.max(0, Math.min(2000, Number(rawTds) || 0));

    const mu = fuzzify(turbidity, ph, tds);
    const overrideTriggered = turbidity >= 25;

    // Step 2: Evaluate all 27 rules using AND = min
    const ruleResults = [];
    const aggregated = { Reject: 0, Treatment: 0, Reuse: 0 };

    for (const rule of RULE_BASE) {
      const mT = mu.turbidity[rule.turb];
      const mTDS = mu.tds[rule.tds];
      const mPH = mu.ph[rule.ph];
      let alpha = Math.min(mT, mTDS, mPH);

      // Explicit turbidity override: if Turbidity >= 25 NTU, guarantee full Reject activation
      // Note: Rule 1-9 cover all High turbidity combinations. Ensure full rule override force.
      const effectiveAlpha = overrideTriggered && rule.isOverride ? Math.max(alpha, 1.0) : alpha;
      // Preserve raw alpha for transparency in Rule Base table
      if (effectiveAlpha > aggregated[rule.output]) {
        aggregated[rule.output] = effectiveAlpha;
      }

      ruleResults.push({
        id: rule.id,
        turb: rule.turb,
        tds: rule.tds,
        ph: rule.ph,
        output: rule.output,
        isOverride: rule.isOverride,
        note: rule.note,
        mT,
        mTDS,
        mPH,
        alpha,
        active: alpha > 0.0001,
        overrideForced: overrideTriggered && rule.isOverride && mT >= 0.999,
      });
    }

    // If override triggered, force non-Reject aggregated curves off so centroid reflects hard override
    const centroidAgg = overrideTriggered
      ? { Reject: 1.0, Treatment: 0, Reuse: 0 }
      : { ...aggregated };

    // Step 3: Discrete Centroid Defuzzification (step = 0.5 on [0, 100])
    const step = 0.5;
    let numerator = 0;
    let denominator = 0;
    const curvePoints = [];

    for (let z = 0; z <= 100.001; z += step) {
      const zVal = Math.min(100, Number(z.toFixed(1)));
      const muRej = Math.min(centroidAgg.Reject, evalSet(MEMBERSHIP_PARAMS.output.sets.Reject, zVal));
      const muTrt = Math.min(centroidAgg.Treatment, evalSet(MEMBERSHIP_PARAMS.output.sets.Treatment, zVal));
      const muReu = Math.min(centroidAgg.Reuse, evalSet(MEMBERSHIP_PARAMS.output.sets.Reuse, zVal));
      const muAgg = Math.max(muRej, muTrt, muReu);

      numerator += zVal * muAgg;
      denominator += muAgg;
      curvePoints.push({ z: zVal, muRej, muTrt, muReu, muAgg });
    }

    let zStar = denominator > 0 ? numerator / denominator : 50;
    zStar = Math.max(0, Math.min(100, zStar));

    // Step 4: Crisp Classification
    let decision = 'Treatment';
    let reason = 'Parameter memerlukan filtrasi sederhana atau penyesuaian pH';

    if (overrideTriggered) {
      decision = 'Reject';
      reason = 'Rule Override aktif: Turbidity ≥ 25 NTU (batas kritis Permenkes 32/2017)';
    } else {
      const outRej = evalSet(MEMBERSHIP_PARAMS.output.sets.Reject, zStar);
      const outTrt = evalSet(MEMBERSHIP_PARAMS.output.sets.Treatment, zStar);
      const outReu = evalSet(MEMBERSHIP_PARAMS.output.sets.Reuse, zStar);

      // Conservative safety-first tie-breaking (Reject > Treatment > Reuse)
      if (outRej >= outTrt && outRej >= outReu && outRej > 0) {
        decision = 'Reject';
        reason = 'Tingkat kekeruhan mendekati/melebihi ambang batas aman';
      } else if (outTrt >= outReu && outTrt > 0) {
        decision = 'Treatment';
        if (ph < 6.5) reason = 'pH bersifat asam (< 6.5), syarat mutlak Netral untuk Reuse belum terpenuhi';
        else if (ph > 8.5) reason = 'pH bersifat basa (> 8.5), syarat mutlak Netral untuk Reuse belum terpenuhi';
        else if (tds >= 350) reason = 'TDS ≥ 350 ppm (di atas ambang konservatif Low), perlu pengolahan';
        else reason = 'Kombinasi kualitas berada pada zona transisi Treatment';
      } else {
        decision = 'Reuse';
        reason = 'Turbidity < 25 NTU, pH Netral (6.5–8.5), dan TDS Low (< 350 ppm) terpenuhi';
      }
    }

    // Dominant active rule (highest alpha; if override, pick active High-turbidity rule or R1)
    let activeRules = ruleResults.filter((r) => r.active);
    activeRules.sort((a, b) => {
      if (overrideTriggered) {
        if (a.isOverride !== b.isOverride) return a.isOverride ? -1 : 1;
      }
      return b.alpha - a.alpha || a.id - b.id;
    });
    const dominantRule = activeRules.length > 0 ? activeRules[0] : ruleResults[0];

    // Check individual parameter standard statuses
    const paramStatus = {
      turbidity: turbidity >= 25 ? 'critical' : turbidity >= 5 ? 'warn' : 'ok',
      ph: ph < 6.5 || ph > 8.5 ? 'warn' : 'ok',
      tds: tds >= 500 ? 'critical' : tds >= 350 ? 'warn' : 'ok',
    };

    // Output voltages via ADS1115 calibration
    const voltages = {
      turbidity: CALIBRATION.turbidity.valueToVolt(turbidity),
      ph: CALIBRATION.ph.valueToVolt(ph),
      tds: CALIBRATION.tds.valueToVolt(tds),
    };

    return {
      inputs: { turbidity, ph, tds },
      voltages,
      mu,
      aggregated,
      centroidAgg,
      numerator,
      denominator,
      zStar,
      decision,
      reason,
      overrideTriggered,
      dominantRule,
      activeRules,
      ruleResults,
      curvePoints,
      paramStatus,
    };
  }

  global.FuzzySystem = {
    MEMBERSHIP_PARAMS,
    RULE_BASE,
    CALIBRATION,
    VALVE_SCHEMES,
    TABLE5_SCENARIOS,
    LCD_EXAMPLE,
    PAPER_DISTRIBUTION,
    PAPER_STATS,
    FOOD_GRADE_STANDARDS,
    evalSet,
    fuzzify,
    evaluate,
  };
})(window);
