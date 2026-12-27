/*
 * Pure 3D biomedical scene specification, validator, normalizer, and curated instant-load
 * USMLE Step 1 presets. Runs cleanly in both Browser and Node (for unit tests).
 */

export const SCENE3D_LAYOUTS = ['membrane', 'synapse', 'vessel', 'molecular', 'organelle'];
export const SCENE3D_KINDS = ['channel', 'pump', 'receptor', 'enzyme', 'cell', 'helix', 'plaque', 'antibody', 'blocker', 'gate'];

export const SCENE3D_PALETTE = {
  amber:   [0.96, 0.62, 0.08],
  cyan:    [0.05, 0.72, 0.85],
  emerald: [0.06, 0.68, 0.48],
  rose:    [0.92, 0.25, 0.32],
  violet:  [0.54, 0.36, 0.94],
  blue:    [0.23, 0.51, 0.96],
  gold:    [0.92, 0.72, 0.14],
  slate:   [0.48, 0.56, 0.68],
  teal:    [0.08, 0.68, 0.64],
  coral:   [0.95, 0.42, 0.28],
};

export const SCENE3D_HEX = {
  amber:   '#f59e0b',
  cyan:    '#06b6d4',
  emerald: '#10b981',
  rose:    '#ef4444',
  violet:  '#8b5cf6',
  blue:    '#3b82f6',
  gold:    '#eab308',
  slate:   '#64748b',
  teal:    '#14b8a6',
  coral:   '#f97316',
};

/** Converts a palette name or #rrggbb hex string into normalized [r, g, b] in 0..1. */
export function resolveColorRgb(color, fallback = 'blue') {
  const key = String(color || '').trim().toLowerCase();
  if (SCENE3D_PALETTE[key]) return SCENE3D_PALETTE[key];
  const m = key.match(/^#?([0-9a-f]{6})$/i);
  if (m) {
    const n = parseInt(m[1], 16);
    return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
  }
  return SCENE3D_PALETTE[fallback] || SCENE3D_PALETTE.blue;
}

/** Converts a palette name or #rrggbb hex string into a CSS hex color. */
export function resolveColorHex(color, fallback = 'blue') {
  const key = String(color || '').trim().toLowerCase();
  if (SCENE3D_HEX[key]) return SCENE3D_HEX[key];
  if (/^#[0-9a-f]{6}$/i.test(key)) return key;
  return SCENE3D_HEX[fallback] || '#3b82f6';
}

const clamp = (v, lo, hi, def = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : def;
};

const cleanStr = (v, max = 420) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Evaluates a piecewise-linear physiological curve at normalized time t in [0, 1]. */
export function evaluateCurve(curve, t) {
  if (!curve?.points?.length) return 0;
  const pts = curve.points;
  if (t <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [t0, y0] = pts[i - 1];
    const [t1, y1] = pts[i];
    if (t <= t1) {
      const span = Math.max(1e-5, t1 - t0);
      const u = (t - t0) / span;
      // Smoothstep for physiological curves
      const s = u * u * (3 - 2 * u);
      return y0 + (y1 - y0) * s;
    }
  }
  return pts[pts.length - 1][1];
}

/**
 * Validates and normalizes any raw AI-generated or preset 3D scene JSON into a safe,
 * renderable spec with guaranteed geometry bounds, valid colors, and >= 2 phases.
 */
export function normalizeScene3D(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = cleanStr(raw.title || raw.concept || 'Interactive 3D Mechanism', 96);
  const subject = cleanStr(raw.subject || 'Medical Physiology', 48);
  const layout = SCENE3D_LAYOUTS.includes(String(raw.layout || '').toLowerCase())
    ? String(raw.layout).toLowerCase()
    : 'membrane';

  const compartments = {
    top: cleanStr(raw.compartments?.top || (layout === 'vessel' ? 'VESSEL LUMEN (Blood flow →)' : layout === 'synapse' ? 'CELL A / PRESYNAPTIC' : 'EXTRACELLULAR SPACE'), 64),
    bottom: cleanStr(raw.compartments?.bottom || (layout === 'vessel' ? 'ENDOTHELIUM & TISSUE' : layout === 'synapse' ? 'CELL B / TARGET CELL' : 'INTRACELLULAR CYTOPLASM'), 64),
  };

  const rawStructs = Array.isArray(raw.structures) ? raw.structures.slice(0, 8) : [];
  const defaultXs = [-1.45, 0.05, 1.55, -0.7, 0.8];
  const colorCycle = ['amber', 'cyan', 'emerald', 'violet', 'rose', 'blue'];
  const structures = rawStructs
    .filter((s) => s && typeof s === 'object')
    .map((s, idx) => {
      const kind = SCENE3D_KINDS.includes(String(s.kind || '').toLowerCase()) ? String(s.kind).toLowerCase() : 'channel';
      const id = cleanStr(s.id || `s${idx + 1}`, 28).replace(/[^a-zA-Z0-9_-]/g, '') || `s${idx + 1}`;
      return {
        id,
        label: cleanStr(s.label || `Structure ${idx + 1}`, 42),
        kind,
        x: clamp(s.x, -2.4, 2.4, defaultXs[idx % defaultXs.length]),
        y: clamp(s.y, -1.35, 1.35, layout === 'synapse' ? (idx % 2 === 0 ? 0.42 : -0.42) : 0),
        z: clamp(s.z, -0.85, 0.85, 0),
        color: resolveColorHex(s.color, colorCycle[idx % colorCycle.length]),
        rgb: resolveColorRgb(s.color, colorCycle[idx % colorCycle.length]),
        hasInactivationGate: Boolean(s.hasInactivationGate),
      };
    });

  if (!structures.length) return null;
  const structIds = new Set(structures.map((s) => s.id));

  const rawParticles = Array.isArray(raw.particles) ? raw.particles.slice(0, 5) : [];
  const homes = ['top', 'bottom', 'left', 'right', 'center'];
  const particles = rawParticles
    .filter((p) => p && typeof p === 'object')
    .map((p, idx) => {
      const id = cleanStr(p.id || `p${idx + 1}`, 24).replace(/[^a-zA-Z0-9_-]/g, '') || `p${idx + 1}`;
      const home = homes.includes(String(p.home || '').toLowerCase()) ? String(p.home).toLowerCase() : (idx % 2 === 0 ? 'top' : 'bottom');
      return {
        id,
        label: cleanStr(p.label || `Ion ${idx + 1}`, 36),
        color: resolveColorHex(p.color, colorCycle[idx % colorCycle.length]),
        rgb: resolveColorRgb(p.color, colorCycle[idx % colorCycle.length]),
        count: Math.round(clamp(p.count, 6, 22, 14)),
        home,
        size: clamp(p.size, 0.065, 0.145, 0.095),
      };
    });
  const particleIds = new Set(particles.map((p) => p.id));

  const rawPhases = Array.isArray(raw.phases) ? raw.phases.slice(0, 6) : [];
  if (rawPhases.length < 2) return null;
  const dirs = ['down', 'up', 'left', 'right', 'orbit', 'dock'];
  const phases = rawPhases.map((ph, idx) => {
    const open = {};
    const inactivated = {};
    for (const s of structures) {
      open[s.id] = clamp(ph?.open?.[s.id], 0, 1, 0.25);
      inactivated[s.id] = clamp(ph?.inactivated?.[s.id], 0, 1, 0);
    }
    const flows = (Array.isArray(ph?.flows) ? ph.flows : [])
      .filter((f) => f && particleIds.has(String(f.particle)) && (!f.through || structIds.has(String(f.through))))
      .slice(0, 6)
      .map((f) => ({
        particle: String(f.particle),
        through: f.through ? String(f.through) : structures[0].id,
        dir: dirs.includes(String(f.dir || '').toLowerCase()) ? String(f.dir).toLowerCase() : 'down',
        rate: clamp(f.rate, 0, 2.2, 1.0),
      }));
    return {
      name: cleanStr(ph?.name || `Phase ${idx + 1}`, 42),
      title: cleanStr(ph?.title || ph?.name || `Step ${idx + 1}`, 88),
      explain: cleanStr(ph?.explain || '', 640),
      highYield: cleanStr(ph?.highYield || '', 560),
      bottomLine: cleanStr(ph?.bottomLine || '', 220),
      metric: cleanStr(ph?.metric || '', 36),
      open,
      inactivated,
      flows,
    };
  });

  let curve = null;
  if (raw.curve && Array.isArray(raw.curve.points) && raw.curve.points.length >= 2) {
    const points = raw.curve.points
      .filter((pt) => Array.isArray(pt) && pt.length >= 2 && Number.isFinite(Number(pt[0])) && Number.isFinite(Number(pt[1])))
      .map(([x, y]) => [clamp(x, 0, 1, 0), Number(y)])
      .sort((a, b) => a[0] - b[0]);
    if (points.length >= 2) {
      const ys = points.map((p) => p[1]);
      const min = Number.isFinite(Number(raw.curve.min)) ? Number(raw.curve.min) : Math.min(...ys) - 10;
      const max = Number.isFinite(Number(raw.curve.max)) ? Number(raw.curve.max) : Math.max(...ys) + 10;
      const refs = (Array.isArray(raw.curve.refs) ? raw.curve.refs : [])
        .filter((r) => r && Number.isFinite(Number(r.y)))
        .slice(0, 5)
        .map((r) => ({ y: Number(r.y), label: cleanStr(r.label || String(r.y), 14), accent: Boolean(r.accent) }));
      curve = {
        label: cleanStr(raw.curve.label || 'Physiologic Trace', 42),
        unit: cleanStr(raw.curve.unit || '', 12),
        min,
        max: max > min ? max : min + 10,
        refs,
        points,
      };
    }
  }

  return { title, subject, layout, compartments, structures, particles, phases, curve };
}

/* ==========================================================================
   4 Instant-Load Curated USMLE Step 1 3D Presets (Offline, 0 API tokens)
   ========================================================================== */

export const CURATED_3D_PRESETS = [
  normalizeScene3D({
    title: 'Neuronal Action Potential',
    subject: 'Neurophysiology',
    layout: 'membrane',
    compartments: { top: 'EXTRACELLULAR FLUID (High Na⁺ · +)', bottom: 'INTRACELLULAR CYTOPLASM (High K⁺ · -)' },
    structures: [
      { id: 'na', label: 'Voltage-gated Na⁺', kind: 'channel', x: -1.35, y: 0, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'k', label: 'Voltage-gated K⁺', kind: 'channel', x: 0.15, y: 0, z: 0, color: 'cyan' },
      { id: 'pump', label: 'Na⁺/K⁺-ATPase', kind: 'pump', x: 1.6, y: 0, z: 0, color: 'emerald' },
    ],
    particles: [
      { id: 'Na', label: 'Na⁺ (High outside)', color: 'amber', count: 18, home: 'top', size: 0.10 },
      { id: 'K', label: 'K⁺ (High inside)', color: 'cyan', count: 18, home: 'bottom', size: 0.10 },
    ],
    phases: [
      {
        name: '1. Resting (-70 mV)',
        title: 'Resting Membrane Potential (-70 mV)',
        explain: 'The Na⁺/K⁺-ATPase pumps 3 Na⁺ out and 2 K⁺ in, while K⁺ leak channels leave the cell interior negative (-70 mV). The voltage-gated Na⁺ top door (m-gate) is SHUT while its bottom plug (h-gate) is OPEN and primed.',
        highYield: 'Hyperkalemia depolarizes resting potential closer to threshold, paradoxically inactivating Na⁺ h-gates and causing weakness or arrhythmias.',
        bottomLine: 'Resting Vm ≈ -70 mV is set primarily by K⁺ leak permeability, sustained long-term by Na⁺/K⁺-ATPase.',
        metric: '-70 mV · Excitable',
        open: { na: 0.05, k: 0.05, pump: 0.45 },
        inactivated: { na: 0 },
        flows: [],
      },
      {
        name: '2. Depolarization',
        title: 'Threshold (-55 mV) → Rapid Na⁺ Influx',
        explain: 'At -55 mV, the Na⁺ activation door (m-gate) snaps WIDE OPEN. Positively charged Na⁺ floods inward down its electrochemical gradient, flipping the interior to +30 mV in an all-or-none surge.',
        highYield: 'Lidocaine/bupivacaine and tetrodotoxin block voltage-gated Na⁺ channels to stop depolarization. Hypocalcemia lowers threshold → tetany (Chvostek/Trousseau).',
        bottomLine: 'Upstroke = fast voltage-gated Na⁺ m-gate opening → massive Na⁺ influx toward ENa (+60 mV).',
        metric: '+25 mV · Na⁺ Influx',
        open: { na: 1.0, k: 0.15, pump: 0.45 },
        inactivated: { na: 0 },
        flows: [{ particle: 'Na', through: 'na', dir: 'down', rate: 1.6 }],
      },
      {
        name: '3. Peak & Inactivation',
        title: 'Peak (+30 mV) — Ball-and-Chain h-Gate Plugs Pore',
        explain: 'At +30 mV, a hinged intracellular plug (the red h-gate) swings into the Na⁺ channel from below and locks it shut. No stimulus of any size can fire another spike until voltage drops and resets the h-gate.',
        highYield: 'Inactivated Na⁺ h-gates create the Absolute Refractory Period (ARP), guaranteeing one-way axon propagation because the membrane behind the wave is locked.',
        bottomLine: 'Absolute Refractory Period = Na⁺ h-gate plugged → enforces unidirectional conduction.',
        metric: '+30 mV · Absolute Refractory',
        open: { na: 0.85, k: 0.75, pump: 0.45 },
        inactivated: { na: 1.0 },
        flows: [{ particle: 'K', through: 'k', dir: 'up', rate: 0.8 }],
      },
      {
        name: '4. Repolarization',
        title: 'Delayed K⁺ Channels Open → K⁺ Efflux',
        explain: 'With Na⁺ entry blocked by the h-gate and voltage-gated K⁺ channels wide open, positive K⁺ ions stream OUT of the axon, pulling membrane voltage swiftly back down toward -70 mV.',
        highYield: 'Class III antiarrhythmics (amiodarone, sotalol) block cardiac K⁺ efflux channels, prolonging repolarization (QT interval) and effective refractory period.',
        bottomLine: 'Downstroke = voltage-gated K⁺ efflux while Na⁺ channels remain inactivated.',
        metric: '-35 mV · K⁺ Efflux',
        open: { na: 0.25, k: 1.0, pump: 0.45 },
        inactivated: { na: 1.0 },
        flows: [{ particle: 'K', through: 'k', dir: 'up', rate: 1.45 }],
      },
      {
        name: '5. Hyperpolarization',
        title: 'Undershoot (-90 mV) & Relative Refractory Period',
        explain: 'Sluggish K⁺ channels stay open an extra millisecond, pulling voltage down to -90 mV (near EK). Na⁺ h-gates reset to OPEN, so a stronger-than-normal stimulus can now trigger a new spike.',
        highYield: 'Contrast: Absolute Refractory = Na⁺ h-gates STILL plugged. Relative Refractory = h-gates reset, but lingering K⁺ efflux hyperpolarizes the membrane.',
        bottomLine: 'Relative Refractory Period = slow K⁺ closure (undershoot) → requires suprathreshold stimulus.',
        metric: '-88 mV · Relative Refractory',
        open: { na: 0.05, k: 0.45, pump: 0.55 },
        inactivated: { na: 0.15 },
        flows: [{ particle: 'K', through: 'k', dir: 'up', rate: 0.5 }],
      },
    ],
    curve: {
      label: 'Membrane Potential (mV)',
      unit: 'mV',
      min: -98,
      max: 42,
      refs: [
        { y: 30, label: '+30' },
        { y: -55, label: '-55', accent: true },
        { y: -70, label: '-70' },
        { y: -90, label: '-90' },
      ],
      points: [[0, -70], [0.16, -70], [0.22, -55], [0.38, 30], [0.46, 18], [0.68, -75], [0.80, -90], [1.0, -70]],
    },
  }),

  normalizeScene3D({
    title: 'T-Cell Costimulation & CTLA4-Ig Anergy',
    subject: 'Immunology',
    layout: 'synapse',
    compartments: { top: 'ANTIGEN-PRESENTING CELL (Synovial APC)', bottom: 'MATURE AUTOREACTIVE CD4⁺ T CELL' },
    structures: [
      { id: 'mhc', label: 'MHC-II + Self-Peptide', kind: 'receptor', x: -1.1, y: 0.42, z: 0, color: 'blue' },
      { id: 'tcr', label: 'TCR (Signal 1)', kind: 'receptor', x: -1.1, y: -0.42, z: 0, color: 'violet' },
      { id: 'b7', label: 'CD80/86 (B7)', kind: 'receptor', x: 1.05, y: 0.42, z: 0, color: 'emerald' },
      { id: 'cd28', label: 'CD28 (Signal 2)', kind: 'receptor', x: 1.05, y: -0.42, z: 0, color: 'amber', hasInactivationGate: true },
    ],
    particles: [
      { id: 'drug', label: 'CTLA4-Ig (Abatacept)', color: 'rose', count: 14, home: 'left', size: 0.105 },
      { id: 'il2', label: 'IL-2 Activation Signal', color: 'cyan', count: 14, home: 'bottom', size: 0.085 },
    ],
    phases: [
      {
        name: '1. Signal 1 Only',
        title: 'First Handshake: TCR Grips Peptide-MHC II',
        explain: 'An APC displays a joint self-antigen in its MHC-II groove (top left). The T-cell receptor (TCR, bottom left) locks onto it — this is Signal 1. Alone, Signal 1 is NOT enough to unleash an attack.',
        highYield: 'T-cell activation strictly requires two independent signals at the immunological synapse: TCR–MHC (Signal 1) plus CD28–CD80/86 (Signal 2).',
        bottomLine: 'Signal 1 (TCR–MHC) identifies the target, but never grants permission to proliferate by itself.',
        metric: 'Signal 1: Engaged',
        open: { mhc: 0.85, tcr: 0.85, b7: 0.25, cd28: 0.25 },
        inactivated: { cd28: 0 },
        flows: [],
      },
      {
        name: '2. RA Full Activation',
        title: 'In Untreated RA: CD28–CD80/86 Fires Signal 2 → ↑IL-2',
        explain: 'In inflamed rheumatoid joints, APCs flash CD80/86 (green). CD28 on the T cell grabs CD80/86 (Signal 2). With both keys turned, the T cell pumps out IL-2 and drives chronic synovitis.',
        highYield: 'IL-2 transcription is the most CD28-dependent readout of T-cell activation; downstream synovial IL-6 then triggers hepatic CRP synthesis.',
        bottomLine: 'Signal 1 + Signal 2 → full T-cell proliferation, ↑IL-2, ↑IL-6, and ↑CRP.',
        metric: '↑↑ IL-2 · Active RA',
        open: { mhc: 1.0, tcr: 1.0, b7: 1.0, cd28: 1.0 },
        inactivated: { cd28: 0 },
        flows: [{ particle: 'il2', through: 'cd28', dir: 'down', rate: 1.5 }],
      },
      {
        name: '3. CTLA4-Ig Decoy Floods',
        title: 'Abatacept (CTLA4-Ig) Outcompetes CD28 for CD80/86',
        explain: 'CTLA4-Ig (red decoy spheres) binds CD80/86 with much higher affinity than CD28 does, physically capping every CD80/86 handle on the APC so CD28 has nothing left to grab.',
        highYield: 'Classic Step 1 trap: CTLA4-Ig does NOT bind CD28 directly — it is a ligand trap on APC CD80/86 (B7), mimicking the natural CTLA-4 brake.',
        bottomLine: 'CTLA4-Ig saturates CD80/86 on the APC, starving T-cell CD28 of Signal 2.',
        metric: 'Signal 2: BLOCKED',
        open: { mhc: 0.9, tcr: 0.9, b7: 0.2, cd28: 0.1 },
        inactivated: { cd28: 1.0 },
        flows: [{ particle: 'drug', through: 'b7', dir: 'right', rate: 1.3 }],
      },
      {
        name: '4. Peripheral Anergy',
        title: 'Signal 1 Without Signal 2 → Peripheral Tolerance',
        explain: 'The mature synovial T cell still sees antigen (Signal 1) without costimulation (Signal 2 blocked), so it shuts down into functional anergy. IL-2 drops directly, IL-6/CRP fall, and joint pain subsides.',
        highYield: 'Distinguish from Negative Selection: negative selection deletes immature thymocytes in the THYMUS (central tolerance); abatacept silences mature circulating T cells in the PERIPHERY (anergy).',
        bottomLine: 'CTLA4-Ig induces peripheral tolerance (anergy) → ↓IL-2 → ↓IL-6/CRP.',
        metric: '↓↓ IL-2 · Anergy',
        open: { mhc: 0.65, tcr: 0.45, b7: 0.1, cd28: 0.05 },
        inactivated: { cd28: 1.0 },
        flows: [{ particle: 'drug', through: 'b7', dir: 'orbit', rate: 0.6 }],
      },
    ],
    curve: {
      label: 'T-Cell IL-2 Output (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 50, label: '50%', accent: true }],
      points: [[0, 15], [0.22, 22], [0.42, 98], [0.68, 28], [1.0, 8]],
    },
  }),

  normalizeScene3D({
    title: 'Loop Diuretic Blocking NKCC2 (TAL)',
    subject: 'Renal Pharmacology',
    layout: 'membrane',
    compartments: { top: 'TUBULAR LUMEN (Urine Filtrate · + Voltage)', bottom: 'THICK ASCENDING LIMB CELL → BLOOD' },
    structures: [
      { id: 'nkcc2', label: 'NKCC2 (Na⁺-K⁺-2Cl⁻)', kind: 'channel', x: -1.3, y: 0, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'romk', label: 'ROMK (K⁺ Back-Leak)', kind: 'channel', x: 0.2, y: 0, z: 0, color: 'cyan' },
      { id: 'para', label: 'Paracellular Ca²⁺/Mg²⁺', kind: 'gate', x: 1.6, y: 0, z: 0, color: 'violet' },
    ],
    particles: [
      { id: 'ions', label: 'Na⁺ / K⁺ / 2Cl⁻', color: 'amber', count: 16, home: 'top', size: 0.095 },
      { id: 'krec', label: 'Recycled K⁺ (+ Lumen)', color: 'cyan', count: 14, home: 'bottom', size: 0.09 },
      { id: 'ca', label: 'Ca²⁺ & Mg²⁺', color: 'violet', count: 12, home: 'top', size: 0.095 },
    ],
    phases: [
      {
        name: '1. Normal NKCC2',
        title: 'Electroneutral Na⁺-K⁺-2Cl⁻ Reabsorption',
        explain: 'In the water-impermeable Thick Ascending Limb (TAL), the NKCC2 transporter pulls 1 Na⁺, 1 K⁺, and 2 Cl⁻ from urine into the tubular cell, concentrating the medullary interstitium.',
        highYield: 'NKCC2 reabsorbs ~25% of filtered Na⁺ and builds the corticomedullary osmotic gradient needed for ADH to concentrate urine.',
        bottomLine: 'TAL NKCC2 drives high-capacity salt reabsorption without water (diluting segment).',
        metric: 'Lumen: +8 mV',
        open: { nkcc2: 1.0, romk: 0.85, para: 0.85 },
        inactivated: { nkcc2: 0 },
        flows: [
          { particle: 'ions', through: 'nkcc2', dir: 'down', rate: 1.4 },
          { particle: 'krec', through: 'romk', dir: 'up', rate: 1.1 },
        ],
      },
      {
        name: '2. Paracellular Ca²⁺/Mg²⁺',
        title: 'ROMK K⁺ Recycling Drives Positive Lumen → Ca²⁺/Mg²⁺ In',
        explain: 'Because K⁺ leaks right back into the lumen through ROMK channels, the urine side becomes electrically POSITIVE (+8 mV). Like-charges repel, pushing positively charged Ca²⁺ and Mg²⁺ between cells into the blood!',
        highYield: 'This lumen-positive potential is the ONLY reason the TAL reabsorbs divalent cations (Ca²⁺, Mg²⁺) paracellularly.',
        bottomLine: 'ROMK K⁺ recycling creates lumen-positive potential → drives paracellular Ca²⁺ & Mg²⁺ reabsorption.',
        metric: 'Ca²⁺/Mg²⁺ Saved',
        open: { nkcc2: 1.0, romk: 1.0, para: 1.0 },
        inactivated: { nkcc2: 0 },
        flows: [
          { particle: 'krec', through: 'romk', dir: 'up', rate: 1.3 },
          { particle: 'ca', through: 'para', dir: 'down', rate: 1.4 },
        ],
      },
      {
        name: '3. Furosemide Block',
        title: 'Loop Diuretic Plugs NKCC2 → Lumen Voltage Collapses',
        explain: 'Furosemide (red plug) locks onto the Cl⁻ site of NKCC2 and shuts it off. Salt stays trapped in the urine, pulling water with it (potent diuresis), and K⁺ stops entering to recycle via ROMK.',
        highYield: 'Loops LOSE Calcium! Losing the lumen-positive potential halts paracellular Ca²⁺/Mg²⁺ reabsorption → hypercalciuria & hypomagnesemia (opposite of thiazides!).',
        bottomLine: 'Furosemide blocks NKCC2 → abolishes lumen-positive potential → ↑urine Na⁺, K⁺, Ca²⁺, Mg²⁺.',
        metric: 'Lumen: 0 mV · Loops Lose Ca²⁺',
        open: { nkcc2: 0.1, romk: 0.15, para: 0.1 },
        inactivated: { nkcc2: 1.0 },
        flows: [],
      },
      {
        name: '4. Clinical Toxicity',
        title: 'OH DANG! — Metabolic Alkalosis, Hypokalemia & Ototoxicity',
        explain: 'Flooding the distal nephron with Na⁺ stimulates aldosterone-driven ENaC Na⁺ uptake in exchange for K⁺ and H⁺ wasting (contraction metabolic alkalosis + hypokalemia).',
        highYield: 'Bartter syndrome (autosomal recessive NKCC2/ROMK defect) phenocopies chronic loop diuretic use: hypokalemic metabolic alkalosis + hypercalciuria + normal BP.',
        bottomLine: 'Loop diuretics & Bartter syndrome share the exact same NKCC2 lesion: ↓K⁺, ↑HCO₃⁻, ↑urine Ca²⁺.',
        metric: '↓K⁺ · ↓Ca²⁺ · ↑pH',
        open: { nkcc2: 0.1, romk: 0.1, para: 0.1 },
        inactivated: { nkcc2: 1.0 },
        flows: [],
      },
    ],
    curve: {
      label: 'Lumen-Positive Potential (mV)',
      unit: 'mV',
      min: -2,
      max: 12,
      refs: [{ y: 8, label: '+8 mV', accent: true }, { y: 0, label: '0 mV' }],
      points: [[0, 8], [0.45, 8.5], [0.65, 1.0], [1.0, 0.2]],
    },
  }),

  normalizeScene3D({
    title: 'Oxidative Phosphorylation & Cyanide',
    subject: 'Biochemistry & Toxicology',
    layout: 'membrane',
    compartments: { top: 'INTERMEMBRANE SPACE (High H⁺ · Acidic)', bottom: 'MITOCHONDRIAL MATRIX (ATP Synthesis)' },
    structures: [
      { id: 'c1', label: 'Complex I / III', kind: 'pump', x: -1.45, y: 0, z: 0, color: 'blue' },
      { id: 'c4', label: 'Complex IV (Cyt c Oxidase)', kind: 'pump', x: 0.05, y: 0, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'atp', label: 'ATP Synthase (Complex V)', kind: 'channel', x: 1.55, y: 0, z: 0, color: 'emerald' },
    ],
    particles: [
      { id: 'h', label: 'H⁺ Protons (Gradient)', color: 'cyan', count: 20, home: 'top', size: 0.085 },
      { id: 'atpm', label: 'ATP Produced', color: 'emerald', count: 14, home: 'bottom', size: 0.105 },
    ],
    phases: [
      {
        name: '1. Proton Pumping',
        title: 'Electrons Power H⁺ Pumping Into Intermembrane Space',
        explain: 'NADH donates high-energy electrons down Complexes I → III → IV to O₂ (forming H₂O). That energy pumps H⁺ protons UP across the inner mitochondrial membrane, charging a steep proton battery.',
        highYield: 'Complexes I, III, and IV pump H⁺; Complex II (succinate dehydrogenase) feeds FADH₂ electrons into CoQ WITHOUT pumping H⁺ (hence FADH₂ yields fewer ATP).',
        bottomLine: 'Electron flow to O₂ builds the electrochemical H⁺ gradient across the inner mitochondrial membrane.',
        metric: 'H⁺ Gradient: High',
        open: { c1: 1.0, c4: 1.0, atp: 0.4 },
        inactivated: { c4: 0 },
        flows: [{ particle: 'h', through: 'c1', dir: 'up', rate: 1.4 }, { particle: 'h', through: 'c4', dir: 'up', rate: 1.3 }],
      },
      {
        name: '2. ATP Synthase Turbine',
        title: 'H⁺ Flows Back Through Complex V → Spins ATP',
        explain: 'Trapped H⁺ protons rush back down into the matrix through ATP Synthase (Complex V) like water spinning a hydroelectric dam — fusing ADP + Pi into massive amounts of ATP.',
        highYield: 'Oligomycin directly plugs ATP Synthase (Complex V): H⁺ gradient builds up so high that electron transport stalls too. Uncouplers (2,4-DNP, aspirin, thermogenin) poke holes so H⁺ bypasses Complex V as HEAT.',
        bottomLine: 'Chemiosmosis: H⁺ influx through ATP Synthase couples the proton gradient to ATP synthesis.',
        metric: 'ATP Output: 100%',
        open: { c1: 0.9, c4: 0.9, atp: 1.0 },
        inactivated: { c4: 0 },
        flows: [{ particle: 'h', through: 'atp', dir: 'down', rate: 1.5 }, { particle: 'atpm', through: 'atp', dir: 'down', rate: 1.2 }],
      },
      {
        name: '3. Cyanide Plugs Complex IV',
        title: 'Cyanide (CN⁻) Binds Fe³⁺ in Complex IV → Chain Halts',
        explain: 'Cyanide (or CO / H₂S) slams into Complex IV (cytochrome c oxidase), preventing electrons from reaching O₂. Proton pumping stops instantly, the H⁺ gradient collapses, and ATP synthesis crashes.',
        highYield: 'Because cells cannot use O₂, venous blood stays bright red (high venous O₂ saturation!) while tissues switch to anaerobic glycolysis → severe anion-gap lactic acidosis.',
        bottomLine: 'Cyanide inhibits Complex IV (Fe³⁺) → halts ETC & ATP → severe lactic acidosis with high venous O₂.',
        metric: 'Complex IV: BLOCKED',
        open: { c1: 0.15, c4: 0.05, atp: 0.1 },
        inactivated: { c4: 1.0 },
        flows: [],
      },
      {
        name: '4. Antidote Rescue',
        title: 'Hydroxocobalamin (B₁₂) or Nitrites Bind Cyanide',
        explain: 'Hydroxocobalamin chelates CN⁻ directly into non-toxic cyanocobalamin (excreted in urine). Alternatively, nitrites oxidize Hb Fe²⁺ → methemoglobin (Fe³⁺), which acts as a decoy sponge to pull CN⁻ off Complex IV.',
        highYield: 'Board classic: Nitroprusside infusion or house-fire smoke inhalation + almond breath + lactic acidosis + normal PaO₂ → treat immediately with hydroxocobalamin.',
        bottomLine: 'First-line cyanide antidote = hydroxocobalamin (forms harmless cyanocobalamin).',
        metric: 'Antidote: Hydroxocobalamin',
        open: { c1: 0.75, c4: 0.75, atp: 0.8 },
        inactivated: { c4: 0.2 },
        flows: [{ particle: 'h', through: 'atp', dir: 'down', rate: 0.9 }],
      },
    ],
    curve: {
      label: 'Mitochondrial ATP Synthesis (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 20, label: 'Critical', accent: true }],
      points: [[0, 88], [0.45, 98], [0.65, 8], [0.80, 12], [1.0, 72]],
    },
  }),
].filter(Boolean);
