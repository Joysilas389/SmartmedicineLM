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

const COLOR_ALIASES = {
  red: 'rose', crimson: 'rose', pink: 'rose', magenta: 'rose',
  purple: 'violet', indigo: 'violet', lavender: 'violet',
  green: 'emerald', lime: 'emerald', mint: 'emerald',
  orange: 'coral', yellow: 'gold', gray: 'slate', grey: 'slate',
  aqua: 'cyan', sky: 'cyan', navy: 'blue',
};

function canonicalColor(color) {
  const key = String(color || '').trim().toLowerCase();
  return COLOR_ALIASES[key] || key;
}

/** Converts a palette name or #rrggbb hex string into normalized [r, g, b] in 0..1. */
export function resolveColorRgb(color, fallback = 'blue') {
  const key = canonicalColor(color);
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
  const key = canonicalColor(color);
  if (SCENE3D_HEX[key]) return SCENE3D_HEX[key];
  if (/^#[0-9a-f]{6}$/i.test(key)) return key;
  return SCENE3D_HEX[fallback] || '#3b82f6';
}

function resolveLayout(rawLayout) {
  const s = String(rawLayout || '').trim().toLowerCase();
  if (SCENE3D_LAYOUTS.includes(s)) return s;
  if (/vessel|capillar|arter|vein|blood|tubule|lumen|airway|bronch|vascular/.test(s)) return 'vessel';
  if (/synap|junction|nmj|cleft|apc|dock/.test(s)) return 'synapse';
  if (/molecul|enzyme|dna|rna|helix|ribosom|protein|complement|antibiotic/.test(s)) return 'molecular';
  if (/organell|mitochond|lysosom|nucle|glomerul|cell/.test(s)) return 'organelle';
  return 'membrane';
}

function resolveFlowDir(rawDir) {
  const s = String(rawDir || '').trim().toLowerCase();
  if (['down', 'up', 'left', 'right', 'orbit', 'dock'].includes(s)) return s;
  if (/out|efflux|export|secret|releas|upward|exit/.test(s)) return 'up';
  if (/in|influx|import|uptak|entr|downward|absorp/.test(s)) return 'down';
  if (/forward|flow|downstream/.test(s)) return 'right';
  if (/back|reverse|upstream/.test(s)) return 'left';
  if (/bind|attach|circle|around/.test(s)) return 'orbit';
  return 'down';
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
  const layout = resolveLayout(raw.layout);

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

  // Automatic 3D de-overlap: if the AI places two structures on the same (x, y) spot, spread them evenly.
  let hasOverlap = false;
  for (let i = 0; i < structures.length && !hasOverlap; i++) {
    for (let j = i + 1; j < structures.length; j++) {
      if (Math.hypot(structures[i].x - structures[j].x, structures[i].y - structures[j].y) < 0.68) {
        hasOverlap = true;
        break;
      }
    }
  }
  if (hasOverlap && structures.length > 1) {
    const span = Math.min(3.4, (structures.length - 1) * 1.25);
    structures.forEach((s, idx) => {
      s.x = Number((-span / 2 + (span * idx) / (structures.length - 1)).toFixed(2));
    });
  }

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
        dir: resolveFlowDir(f.dir),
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

  normalizeScene3D({
    title: 'Cardiac Excitation–Contraction & Digoxin',
    subject: 'Cardiovascular',
    layout: 'membrane',
    compartments: { top: 'EXTRACELLULAR / T-TUBULE (High Na⁺ & Ca²⁺)', bottom: 'CARDIOMYOCYTE CYTOPLASM → SARCOMERE' },
    structures: [
      { id: 'ltype', label: 'L-Type Ca²⁺ Channel', kind: 'channel', x: -1.45, y: 0, z: 0, color: 'violet' },
      { id: 'ncx', label: 'Na⁺/Ca²⁺ Exchanger (NCX)', kind: 'pump', x: 0.05, y: 0, z: 0, color: 'cyan' },
      { id: 'pump', label: 'Na⁺/K⁺-ATPase (Digoxin)', kind: 'pump', x: 1.55, y: 0, z: 0, color: 'amber', hasInactivationGate: true },
    ],
    particles: [
      { id: 'ca', label: 'Ca²⁺ (Contractility)', color: 'violet', count: 18, home: 'top', size: 0.10 },
      { id: 'na', label: 'Na⁺ Gradient', color: 'amber', count: 16, home: 'top', size: 0.09 },
    ],
    phases: [
      {
        name: '1. Phase 2 Plateau',
        title: 'L-Type Ca²⁺ Influx Triggers Sarcoplasmic Reticulum Release',
        explain: 'During Phase 2 of the ventricular action potential, L-type Ca²⁺ channels open. Small Ca²⁺ entry triggers massive Ca²⁺-induced Ca²⁺ release from the SR (RyR2) → troponin C binding → strong contraction.',
        highYield: 'Nondihydropyridine CCBs (verapamil, diltiazem) block cardiac L-type Ca²⁺ channels → ↓contractility and ↓AV node conduction.',
        bottomLine: 'Cardiac plateau (Phase 2) = L-type Ca²⁺ influx balanced by K⁺ efflux → drives systole.',
        metric: 'Plateau: +5 mV',
        open: { ltype: 1.0, ncx: 0.3, pump: 0.7 },
        inactivated: { pump: 0 },
        flows: [{ particle: 'ca', through: 'ltype', dir: 'down', rate: 1.5 }],
      },
      {
        name: '2. Normal Diastole',
        title: 'NCX Exports Ca²⁺ Using the Na⁺ Gradient',
        explain: 'To relax in diastole, Na⁺/Ca²⁺ exchanger (NCX) lets Na⁺ flow IN to push Ca²⁺ OUT. This only works because Na⁺/K⁺-ATPase keeps intracellular Na⁺ low.',
        highYield: 'SERCA2a also pumps Ca²⁺ back into the SR; phospholamban phosphorylation by β₁-cAMP-PKA speeds lusitropy (relaxation).',
        bottomLine: 'Normal NCX Ca²⁺ extrusion depends directly on low intracellular Na⁺ maintained by Na⁺/K⁺-ATPase.',
        metric: 'Diastole · Ca²⁺ Cleared',
        open: { ltype: 0.1, ncx: 1.0, pump: 1.0 },
        inactivated: { pump: 0 },
        flows: [{ particle: 'ca', through: 'ncx', dir: 'up', rate: 1.2 }, { particle: 'na', through: 'ncx', dir: 'down', rate: 1.1 }],
      },
      {
        name: '3. Digoxin Blocks Pump',
        title: 'Digoxin Inhibits Na⁺/K⁺-ATPase → ↑Intracellular Na⁺',
        explain: 'Digoxin (red plug) binds the K⁺ site of Na⁺/K⁺-ATPase. Intracellular Na⁺ rises, shrinking the Na⁺ gradient that powers NCX — so NCX can no longer export Ca²⁺ efficiently.',
        highYield: 'Hypokalemia worsens digoxin toxicity because K⁺ and digoxin compete for the exact same binding pocket on Na⁺/K⁺-ATPase!',
        bottomLine: 'Digoxin blocks Na⁺/K⁺-ATPase → ↑[Na⁺]i → ↓NCX Ca²⁺ extrusion → ↑SR Ca²⁺ stores.',
        metric: 'Na⁺/K⁺ Pump: BLOCKED',
        open: { ltype: 0.6, ncx: 0.2, pump: 0.1 },
        inactivated: { pump: 1.0 },
        flows: [],
      },
      {
        name: '4. Positive Inotropy',
        title: 'Extra Stored Ca²⁺ → Stronger Heartbeat (+ Inotropy)',
        explain: 'More Ca²⁺ stays inside the myocyte and loads into the SR. On the very next beat, a bigger wave of Ca²⁺ hits troponin C, boosting ejection fraction in systolic heart failure.',
        highYield: 'Digoxin toxicity: blurry yellow-green vision (xanthopsia), hyperkalemia, and arrhythmias (atrial tachycardia with AV block) → treat with anti-digoxin Fab.',
        bottomLine: 'Digoxin = positive inotrope (↑Ca²⁺) + vagotonic AV nodal slowing (↑parasympathetic tone).',
        metric: 'Contractility: ↑↑',
        open: { ltype: 1.0, ncx: 0.15, pump: 0.1 },
        inactivated: { pump: 1.0 },
        flows: [{ particle: 'ca', through: 'ltype', dir: 'down', rate: 1.7 }],
      },
    ],
    curve: {
      label: 'Intracellular Ca²⁺ / Force (%)',
      unit: '%',
      min: 0,
      max: 140,
      refs: [{ y: 100, label: 'Normal', accent: true }],
      points: [[0, 95], [0.35, 35], [0.68, 70], [1.0, 132]],
    },
  }),

  normalizeScene3D({
    title: 'Insulin RTK → GLUT4 Translocation',
    subject: 'Endocrine',
    layout: 'membrane',
    compartments: { top: 'BLOODSTREAM (Glucose & Insulin)', bottom: 'ADIPOCYTE / SKELETAL MUSCLE CYTOPLASM' },
    structures: [
      { id: 'rtk', label: 'Insulin Receptor (RTK)', kind: 'receptor', x: -1.35, y: 0.22, z: 0, color: 'blue' },
      { id: 'pi3k', label: 'IRS-1 → PI3K / Akt', kind: 'enzyme', x: 0.05, y: -0.65, z: 0, color: 'violet' },
      { id: 'glut4', label: 'GLUT4 Transporter', kind: 'channel', x: 1.5, y: 0, z: 0, color: 'emerald', hasInactivationGate: true },
    ],
    particles: [
      { id: 'ins', label: 'Insulin Hormone', color: 'blue', count: 12, home: 'top', size: 0.09 },
      { id: 'glu', label: 'Glucose Molecules', color: 'emerald', count: 18, home: 'top', size: 0.10 },
    ],
    phases: [
      {
        name: '1. Fasting State',
        title: 'No Insulin → GLUT4 Stored Inside Vesicles',
        explain: 'Between meals, insulin is low. In skeletal muscle and fat, GLUT4 glucose doors stay tucked away inside intracellular vesicles rather than sitting in the outer membrane.',
        highYield: 'GLUT4 (muscle & adipose) is the ONLY insulin-dependent glucose transporter; brain (GLUT1/3), RBCs (GLUT1), and liver/β-cells (GLUT2) are insulin-independent.',
        bottomLine: 'Fasting state: GLUT4 stays sequestered intracellularly until insulin signals.',
        metric: 'Glucose: 90 mg/dL',
        open: { rtk: 0.1, pi3k: 0.1, glut4: 0.05 },
        inactivated: { glut4: 0.9 },
        flows: [],
      },
      {
        name: '2. RTK Activation',
        title: 'Insulin Binds α-Subunits → β-Subunit Autophosphorylation',
        explain: 'After a meal, insulin docks on the extracellular α-subunits of its Receptor Tyrosine Kinase (RTK). The intracellular β-subunits phosphorylate each other on tyrosine residues, activating IRS-1.',
        highYield: 'Insulin uses intrinsic tyrosine kinase activity (NOT a GPCR and NOT JAK-STAT — unlike GH/prolactin/EPO which use JAK-STAT).',
        bottomLine: 'Insulin receptor = intrinsic Receptor Tyrosine Kinase (RTK) → activates IRS-1 → PI3K/Akt.',
        metric: 'RTK: Phosphorylated',
        open: { rtk: 1.0, pi3k: 0.95, glut4: 0.35 },
        inactivated: { glut4: 0.4 },
        flows: [{ particle: 'ins', through: 'rtk', dir: 'down', rate: 1.2 }],
      },
      {
        name: '3. GLUT4 Insertion',
        title: 'PI3K/Akt Moves GLUT4 to Membrane → Glucose Floods In',
        explain: 'Activated Akt triggers GLUT4 vesicles to fuse with the cell membrane. Wide-open GLUT4 pores rapidly pull glucose out of the bloodstream into muscle and adipose tissue.',
        highYield: 'Exercise independently increases GLUT4 translocation via AMPK even without insulin — explaining why exercise lowers blood glucose in Type 2 DM.',
        bottomLine: 'PI3K/Akt → GLUT4 membrane fusion → rapid postprandial glucose clearance.',
        metric: 'GLUT4: OPEN · Uptake ↑↑',
        open: { rtk: 1.0, pi3k: 1.0, glut4: 1.0 },
        inactivated: { glut4: 0 },
        flows: [{ particle: 'glu', through: 'glut4', dir: 'down', rate: 1.6 }],
      },
      {
        name: '4. Type 2 DM Resistance',
        title: 'Insulin Resistance Blunts Signaling → Hyperglycemia',
        explain: 'In Type 2 diabetes, inflammatory cytokines and free fatty acids phosphorylate IRS-1 on inhibitory serine sites. Even with high insulin, GLUT4 fails to dock and glucose stays trapped in blood.',
        highYield: 'Thiazolidinediones (pioglitazone) activate PPAR-γ to ↑adiponectin and restore insulin sensitivity; metformin activates AMPK to ↓hepatic gluconeogenesis.',
        bottomLine: 'Type 2 DM = post-receptor IRS-1/PI3K resistance → impaired GLUT4 translocation.',
        metric: 'Glucose: 240 mg/dL',
        open: { rtk: 0.7, pi3k: 0.15, glut4: 0.1 },
        inactivated: { glut4: 1.0 },
        flows: [],
      },
    ],
    curve: {
      label: 'Cellular Glucose Uptake (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 50, label: '50%', accent: true }],
      points: [[0, 12], [0.35, 35], [0.68, 98], [1.0, 22]],
    },
  }),

  normalizeScene3D({
    title: 'Beta-Lactam, PBP & Clavulanate Rescue',
    subject: 'Microbiology',
    layout: 'molecular',
    compartments: { top: 'BACTERIAL PEPTIDOGLYCAN CELL WALL', bottom: 'PERIPLASMIC SPACE (PBP Enzymes)' },
    structures: [
      { id: 'pbp', label: 'PBP (Transpeptidase)', kind: 'enzyme', x: -1.4, y: 0, z: 0, color: 'emerald', hasInactivationGate: true },
      { id: 'blase', label: 'Beta-Lactamase Enzyme', kind: 'enzyme', x: 0.2, y: 0.15, z: 0, color: 'rose', hasInactivationGate: true },
      { id: 'wall', label: 'Peptidoglycan Cross-Link', kind: 'helix', x: 1.55, y: 0, z: 0, color: 'blue' },
    ],
    particles: [
      { id: 'abx', label: 'Amoxicillin (Beta-Lactam)', color: 'amber', count: 16, home: 'top', size: 0.095 },
      { id: 'clav', label: 'Clavulanate (Inhibitor)', color: 'cyan', count: 12, home: 'left', size: 0.095 },
    ],
    phases: [
      {
        name: '1. Cell Wall Building',
        title: 'PBP Cross-Links D-Ala-D-Ala to Build a Rigid Wall',
        explain: 'Bacteria rely on Penicillin-Binding Proteins (PBPs) to stitch peptidoglycan chains together into a pressure-resistant armor wall so the bacterium does not burst from osmotic swelling.',
        highYield: 'Beta-lactams structurally mimic the D-Ala-D-Ala dipeptide substrate of PBP transpeptidases.',
        bottomLine: 'PBP transpeptidases cross-link peptidoglycan to protect bacteria from osmotic lysis.',
        metric: 'Wall Integrity: 100%',
        open: { pbp: 1.0, blase: 0.1, wall: 1.0 },
        inactivated: { pbp: 0, blase: 0 },
        flows: [],
      },
      {
        name: '2. Beta-Lactamase Trap',
        title: 'Resistant Bacteria Cleave the Beta-Lactam Ring',
        explain: 'Beta-lactamase (red enzyme) intercepts amoxicillin BEFORE it reaches PBP, hydrolyzing its 4-membered beta-lactam ring so the antibiotic becomes useless.',
        highYield: 'MRSA uses a DIFFERENT mechanism: altered PBP2a (mecA gene) with low affinity for beta-lactams — clavulanate does NOT help MRSA!',
        bottomLine: 'Beta-lactamase destroys the beta-lactam ring; MRSA instead mutates PBP2a (mecA).',
        metric: 'Drug Cleaved · Resistant',
        open: { pbp: 0.9, blase: 1.0, wall: 0.95 },
        inactivated: { pbp: 0, blase: 0 },
        flows: [{ particle: 'abx', through: 'blase', dir: 'orbit', rate: 1.4 }],
      },
      {
        name: '3. Clavulanate Sacrifice',
        title: 'Clavulanate Permanently Plugs Beta-Lactamase',
        explain: 'Clavulanate (cyan) acts as a suicide decoy — it binds beta-lactamase irreversibly and locks it out of action, clearing the path for amoxicillin.',
        highYield: 'CAST beta-lactamase inhibitors: Clavulanate (amoxicillin), Avibactam (ceftazidime), Sulbactam (ampicillin), Tazobactam (piperacillin).',
        bottomLine: 'Clavulanate irreversibly inhibits beta-lactamase, restoring beta-lactam activity.',
        metric: 'Beta-Lactamase: LOCKED',
        open: { pbp: 0.7, blase: 0.1, wall: 0.8 },
        inactivated: { pbp: 0, blase: 1.0 },
        flows: [{ particle: 'clav', through: 'blase', dir: 'right', rate: 1.4 }],
      },
      {
        name: '4. Bactericidal Lysis',
        title: 'Amoxicillin Blocks PBP → Osmotic Cell Wall Rupture',
        explain: 'Now protected from beta-lactamase, amoxicillin covalently binds PBP and halts cross-linking. Autolysins weaken the wall and the bacterium bursts (bactericidal).',
        highYield: 'Vancomycin blocks the SAME cross-linking step from the opposite side by binding D-Ala-D-Ala itself (resistance = D-Ala-D-Lac).',
        bottomLine: 'Beta-lactams covalently inhibit PBP → failed cross-linking → bactericidal osmotic lysis.',
        metric: 'Wall Integrity: 10% · Lysis',
        open: { pbp: 0.05, blase: 0.05, wall: 0.1 },
        inactivated: { pbp: 1.0, blase: 1.0 },
        flows: [{ particle: 'abx', through: 'pbp', dir: 'down', rate: 1.5 }],
      },
    ],
    curve: {
      label: 'Bacterial Wall Integrity (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 30, label: 'Lysis', accent: true }],
      points: [[0, 100], [0.35, 96], [0.65, 78], [1.0, 10]],
    },
  }),

  normalizeScene3D({
    title: 'β₁-Adrenergic GPCR (Gs) & Beta-Blocker',
    subject: 'Pharmacology',
    layout: 'membrane',
    compartments: { top: 'EXTRACELLULAR (Norepinephrine / Drug)', bottom: 'INTRACELLULAR (Gs → Adenylyl Cyclase → cAMP)' },
    structures: [
      { id: 'gpcr', label: 'β₁-Adrenergic GPCR', kind: 'receptor', x: -1.4, y: 0.15, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'ac', label: 'Adenylyl Cyclase', kind: 'enzyme', x: 0.15, y: -0.35, z: 0, color: 'violet' },
      { id: 'pka', label: 'PKA → Ca²⁺ Channels', kind: 'channel', x: 1.55, y: 0, z: 0, color: 'emerald' },
    ],
    particles: [
      { id: 'ne', label: 'Norepinephrine (Agonist)', color: 'amber', count: 14, home: 'top', size: 0.095 },
      { id: 'camp', label: 'cAMP Second Messenger', color: 'violet', count: 16, home: 'bottom', size: 0.085 },
      { id: 'bb', label: 'Metoprolol (Antagonist)', color: 'rose', count: 12, home: 'left', size: 0.095 },
    ],
    phases: [
      {
        name: '1. Baseline Tone',
        title: 'Unbound β₁-GPCR Keeps Gs Protein Inactive (GDP)',
        explain: 'At rest, the 7-transmembrane β₁ receptor holds its Gαs subunit loaded with GDP. Adenylyl cyclase stays quiet and intracellular cAMP remains low.',
        highYield: 'Remember the Gs receptors: β₁, β₂, D₁, H₂, V₂ — ALL stimulate adenylyl cyclase to raise cAMP.',
        bottomLine: 'Inactive GPCR keeps Gαs bound to GDP with low baseline cAMP.',
        metric: 'cAMP: Baseline',
        open: { gpcr: 0.15, ac: 0.15, pka: 0.2 },
        inactivated: { gpcr: 0 },
        flows: [],
      },
      {
        name: '2. Gs → ↑cAMP → PKA',
        title: 'Norepinephrine Binds → Gαs-GTP Fires Adenylyl Cyclase',
        explain: 'Norepinephrine binds β₁, swapping GDP for GTP on Gαs. Gαs glides across the inner membrane to switch ON adenylyl cyclase, flooding the cell with cAMP → PKA opens Ca²⁺ channels → ↑HR & ↑contractility.',
        highYield: 'In SA/AV nodes, ↑cAMP directly speeds funny Na⁺ (If) and Ca²⁺ currents (positive chronotropy & dromotropy).',
        bottomLine: 'β₁ agonist → Gs → ↑Adenylyl Cyclase → ↑cAMP → ↑PKA → ↑HR & ↑contractility.',
        metric: '↑↑ cAMP · HR 115/min',
        open: { gpcr: 1.0, ac: 1.0, pka: 1.0 },
        inactivated: { gpcr: 0 },
        flows: [{ particle: 'ne', through: 'gpcr', dir: 'down', rate: 1.3 }, { particle: 'camp', through: 'pka', dir: 'right', rate: 1.5 }],
      },
      {
        name: '3. Competitive Blockade',
        title: 'Metoprolol Occupies β₁ Without Activating Gs',
        explain: 'Metoprolol (red competitive antagonist) sits in the exact same β₁ pocket as norepinephrine but triggers zero conformational change — blocking Gs activation and starving adenylyl cyclase.',
        highYield: 'Competitive antagonists shift the agonist dose-response curve RIGHT (↑Km / ↑EC₅₀) with NO change in Emax (surmountable by high agonist dose).',
        bottomLine: 'Beta-blockers competitively block β₁ → ↓cAMP → ↓HR, ↓contractility, ↓O₂ demand.',
        metric: 'β₁: BLOCKED · ↓cAMP',
        open: { gpcr: 0.1, ac: 0.1, pka: 0.15 },
        inactivated: { gpcr: 1.0 },
        flows: [{ particle: 'bb', through: 'gpcr', dir: 'right', rate: 1.3 }],
      },
      {
        name: '4. Glucagon Overdose Rescue',
        title: 'Beta-Blocker Toxicity? Bypass β₁ With Glucagon!',
        explain: 'In severe beta-blocker overdose (bradycardia + hypotension), glucagon binds its OWN separate Gs-coupled glucagon receptor to restore cAMP and cardiac contractility completely bypassing β₁!',
        highYield: 'High-yield toxicology favorite: Beta-blocker overdose refractory to atropine → IV Glucagon (activates Gs independent of β₁).',
        bottomLine: 'Glucagon rescues beta-blocker overdose by raising cAMP via a β₁-independent Gs receptor.',
        metric: 'cAMP Restored via Glucagon',
        open: { gpcr: 0.1, ac: 0.9, pka: 0.85 },
        inactivated: { gpcr: 1.0 },
        flows: [{ particle: 'camp', through: 'pka', dir: 'right', rate: 1.2 }],
      },
    ],
    curve: {
      label: 'Intracellular cAMP Level (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 50, label: '50%', accent: true }],
      points: [[0, 20], [0.35, 98], [0.68, 12], [1.0, 82]],
    },
  }),

  normalizeScene3D({
    title: 'Serotonin Synapse, SERT & SSRI Action',
    subject: 'Psychiatry',
    layout: 'synapse',
    compartments: { top: 'PRESYNAPTIC RAPHE NEURON (5-HT Release)', bottom: 'POSTSYNAPTIC NEURON (5-HT Receptors)' },
    structures: [
      { id: 'ves', label: '5-HT Release Zone', kind: 'channel', x: -1.2, y: 0.42, z: 0, color: 'cyan' },
      { id: 'sert', label: 'SERT Reuptake Pump', kind: 'pump', x: 1.15, y: 0.42, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'rec', label: 'Postsynaptic 5-HT Receptor', kind: 'receptor', x: -0.1, y: -0.42, z: 0, color: 'violet' },
    ],
    particles: [
      { id: 'ht', label: 'Serotonin (5-HT)', color: 'cyan', count: 18, home: 'top', size: 0.095 },
      { id: 'ssri', label: 'SSRI (Fluoxetine)', color: 'rose', count: 12, home: 'left', size: 0.095 },
    ],
    phases: [
      {
        name: '1. 5-HT Release',
        title: 'Raphe Neuron Releases Serotonin Into Synaptic Cleft',
        explain: 'An action potential triggers vesicles in the presynaptic raphe neuron to release serotonin (5-HT, cyan) into the synaptic cleft, where it binds postsynaptic receptors to regulate mood and anxiety.',
        highYield: 'Serotonin is synthesized from tryptophan in the dorsal raphe nuclei of the brainstem; deficiency is linked to depression and OCD.',
        bottomLine: 'Presynaptic raphe neurons release 5-HT into the cleft to activate postsynaptic 5-HT receptors.',
        metric: 'Cleft 5-HT: Rising',
        open: { ves: 1.0, sert: 0.3, rec: 0.7 },
        inactivated: { sert: 0 },
        flows: [{ particle: 'ht', through: 'ves', dir: 'down', rate: 1.4 }],
      },
      {
        name: '2. Rapid SERT Reuptake',
        title: 'SERT Vacuums Serotonin Back Up, Ending the Signal',
        explain: 'Normally, the presynaptic Serotonin Transporter (SERT, amber) quickly vacuums 5-HT back into the presynaptic terminal (where MAO-A breaks down excess), shortening receptor stimulation.',
        highYield: 'SERT reuptake is the primary way serotonergic signaling is terminated (unlike ACh, which is broken down in the cleft by AChE).',
        bottomLine: 'SERT rapidly clears synaptic 5-HT back into the presynaptic neuron.',
        metric: 'Cleft 5-HT: Low',
        open: { ves: 0.2, sert: 1.0, rec: 0.25 },
        inactivated: { sert: 0 },
        flows: [{ particle: 'ht', through: 'sert', dir: 'up', rate: 1.5 }],
      },
      {
        name: '3. SSRI Blocks SERT',
        title: 'Fluoxetine Plugs SERT → Synaptic 5-HT Accumulates',
        explain: 'An SSRI (red plug) selectively blocks SERT. Serotonin can no longer be vacuumed back up, so it stays longer in the cleft and continuously stimulates postsynaptic 5-HT receptors.',
        highYield: 'Clinical delay: SSRIs raise cleft 5-HT within hours, yet mood improves after 4–8 weeks due to downstream receptor adaptation and BDNF/neuroplasticity.',
        bottomLine: 'SSRIs selectively inhibit SERT → ↑synaptic 5-HT (takes 4–8 weeks for full clinical effect).',
        metric: 'SERT: BLOCKED · ↑5-HT',
        open: { ves: 0.7, sert: 0.05, rec: 1.0 },
        inactivated: { sert: 1.0 },
        flows: [{ particle: 'ssri', through: 'sert', dir: 'right', rate: 1.2 }, { particle: 'ht', through: 'rec', dir: 'down', rate: 1.3 }],
      },
      {
        name: '4. Serotonin Syndrome Trap',
        title: 'SSRI + MAOI / Linezolid → Dangerous 5-HT Storm',
        explain: 'Combining an SSRI with an MAO inhibitor, triptan, tramadol, or linezolid blocks BOTH reuptake AND breakdown — flooding receptors with toxic 5-HT (clonus, hyperreflexia, fever, agitation).',
        highYield: 'Distinguish Serotonin Syndrome (clonus + hyperreflexia; treat with cyproheptadine, a 5-HT₂ antagonist) from NMS (lead-pipe rigidity; treat with dantrolene/bromocriptine).',
        bottomLine: 'Serotonin syndrome = hyperreflexia + clonus → treat with cyproheptadine (5-HT₂ blocker).',
        metric: 'Warning: 5-HT Toxicity',
        open: { ves: 1.0, sert: 0.05, rec: 1.0 },
        inactivated: { sert: 1.0 },
        flows: [{ particle: 'ht', through: 'rec', dir: 'orbit', rate: 1.8 }],
      },
    ],
    curve: {
      label: 'Synaptic Cleft 5-HT (%)',
      unit: '%',
      min: 0,
      max: 130,
      refs: [{ y: 100, label: 'Toxicity', accent: true }],
      points: [[0, 48], [0.30, 18], [0.68, 76], [1.0, 122]],
    },
  }),

  normalizeScene3D({
    title: 'Plaque Rupture & Arterial Thrombosis',
    subject: 'Pathology',
    layout: 'vessel',
    compartments: { top: 'CORONARY ARTERY LUMEN (Blood Flow →)', bottom: 'ENDOTHELIUM & INTIMAL PLAQUE' },
    structures: [
      { id: 'plaque', label: 'Lipid-Rich Plaque (Foam Cells)', kind: 'plaque', x: -1.15, y: -0.55, z: 0, color: 'gold' },
      { id: 'gp', label: 'Platelet GPIIb/IIIa Clump', kind: 'cell', x: 0.2, y: -0.25, z: 0, color: 'violet', hasInactivationGate: true },
      { id: 'fibrin', label: 'Fibrin Mesh Thrombus', kind: 'blocker', x: 1.35, y: -0.1, z: 0, color: 'rose' },
    ],
    particles: [
      { id: 'rbc', label: 'RBC Blood Flow', color: 'rose', count: 18, home: 'left', size: 0.10 },
      { id: 'plt', label: 'Activated Platelets', color: 'violet', count: 14, home: 'top', size: 0.085 },
    ],
    phases: [
      {
        name: '1. Vulnerable Plaque',
        title: 'Macrophage Foam Cells Thin the Fibrous Cap',
        explain: 'Oxidized LDL accumulates under injured endothelium; macrophages eat it to become foam cells. Metalloproteinases (MMPs) erode the fibrous cap, creating an unstable plaque while flow is still open.',
        highYield: 'Thin fibrous cap + large necrotic lipid core + dense macrophages = vulnerable plaque (most likely to rupture and cause STEMI).',
        bottomLine: 'Endothelial injury + oxidized LDL → foam-cell plaque with a fragile fibrous cap.',
        metric: 'Lumen Flow: 85%',
        open: { plaque: 0.6, gp: 0.1, fibrin: 0.05 },
        inactivated: { gp: 0 },
        flows: [{ particle: 'rbc', through: 'plaque', dir: 'right', rate: 1.6 }],
      },
      {
        name: '2. Cap Rupture & Adhesion',
        title: 'Exposed Collagen & vWF Trap Passing Platelets',
        explain: 'When the thin fibrous cap cracks, subendothelial collagen and Tissue Factor hit the bloodstream. Platelets anchor via GPIb–vWF and release ADP and thromboxane A₂ (TXA₂).',
        highYield: 'Aspirin irreversibly inhibits COX-1 (↓TXA₂); clopidogrel blocks P2Y₁₂ ADP receptors to stop platelet activation.',
        bottomLine: 'Plaque rupture exposes collagen/vWF → GPIb adhesion → TXA₂ & ADP recruitment.',
        metric: 'Platelets Adhering',
        open: { plaque: 0.9, gp: 0.7, fibrin: 0.25 },
        inactivated: { gp: 0 },
        flows: [{ particle: 'plt', through: 'gp', dir: 'down', rate: 1.5 }, { particle: 'rbc', through: 'gp', dir: 'right', rate: 1.1 }],
      },
      {
        name: '3. Occlusive Thrombus',
        title: 'GPIIb/IIIa Cross-Linking + Fibrin Occlude the Artery',
        explain: 'Fibrinogen bridges platelet GPIIb/IIIa receptors while Tissue Factor drives thrombin → fibrin mesh. The white-and-red clot plugs the coronary lumen, cutting off myocardial O₂ (STEMI).',
        highYield: 'Coagulative necrosis begins within 20–40 min of complete coronary occlusion (subendocardium is most vulnerable to ischemia first).',
        bottomLine: 'GPIIb/IIIa aggregation + fibrin mesh → complete luminal occlusion → acute MI.',
        metric: 'Lumen Flow: 5% · Occluded',
        open: { plaque: 1.0, gp: 1.0, fibrin: 1.0 },
        inactivated: { gp: 0 },
        flows: [{ particle: 'plt', through: 'fibrin', dir: 'orbit', rate: 0.6 }],
      },
      {
        name: '4. Antiplatelet / tPA Rescue',
        title: 'Dual Antiplatelet Therapy + PCI / Fibrinolysis Restores Flow',
        explain: 'Blocking GPIIb/IIIa / P2Y₁₂ / COX-1 halts new platelet clumping while tPA converts plasminogen → plasmin to dissolve fibrin, reopening the vessel to salvage myocardium.',
        highYield: 'Reperfusion injury after restoring flow generates free radicals (O₂⁻) → contraction band necrosis on histology.',
        bottomLine: 'Rapid reperfusion (PCI/tPA + antiplatelets) restores distal flow and limits infarct size.',
        metric: 'Flow Restored: 80%',
        open: { plaque: 0.5, gp: 0.15, fibrin: 0.1 },
        inactivated: { gp: 1.0 },
        flows: [{ particle: 'rbc', through: 'fibrin', dir: 'right', rate: 1.5 }],
      },
    ],
    curve: {
      label: 'Coronary Lumen Flow (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 20, label: 'Ischemia', accent: true }],
      points: [[0, 88], [0.35, 58], [0.68, 6], [1.0, 82]],
    },
  }),

  normalizeScene3D({
    title: 'Starling Forces & Edema Formation',
    subject: 'Pathophysiology',
    layout: 'vessel',
    compartments: { top: 'CAPILLARY LUMEN (Pc pushes OUT · πc pulls IN)', bottom: 'INTERSTITIAL SPACE (Tissue Fluid & Lymphatics)' },
    structures: [
      { id: 'hydro', label: 'Hydrostatic Push (Pc)', kind: 'channel', x: -1.35, y: -0.45, z: 0, color: 'blue' },
      { id: 'alb', label: 'Plasma Albumin (πc Pull)', kind: 'cell', x: 0.1, y: 0.25, z: 0, color: 'amber', hasInactivationGate: true },
      { id: 'lymph', label: 'Lymphatic Drainage', kind: 'pump', x: 1.5, y: -0.55, z: 0, color: 'emerald' },
    ],
    particles: [
      { id: 'h2o', label: 'Water Filtration', color: 'cyan', count: 20, home: 'top', size: 0.09 },
      { id: 'prot', label: 'Plasma Albumin', color: 'amber', count: 12, home: 'top', size: 0.11 },
    ],
    phases: [
      {
        name: '1. Balanced Starling',
        title: 'Hydrostatic Push (Pc) Balanced by Albumin Pull (πc)',
        explain: 'Blood pressure (Pc) pushes water out of capillaries, while plasma albumin (πc) acts like a sponge pulling water back in. Lymphatics easily clear the tiny leftover trickle — no edema.',
        highYield: 'Starling equation: Jv = Kf [(Pc − Pi) − σ(πc − πi)]. Net filtration stays near zero when push and pull balance.',
        bottomLine: 'Normal capillary balance: hydrostatic push (Pc) ≈ oncotic albumin pull (πc) + lymphatic clearance.',
        metric: 'Interstitial Fluid: Normal',
        open: { hydro: 0.45, alb: 1.0, lymph: 0.8 },
        inactivated: { alb: 0 },
        flows: [{ particle: 'h2o', through: 'hydro', dir: 'down', rate: 0.5 }, { particle: 'h2o', through: 'lymph', dir: 'up', rate: 0.5 }],
      },
      {
        name: '2. ↑Pc (Heart Failure)',
        title: 'Venous Congestion Raises Pc → Transudate Pushed Out',
        explain: 'In right/left heart failure or DVT, backed-up venous blood skyrockets capillary hydrostatic pressure (Pc), forcing protein-poor water (transudate) out into the lungs or ankles.',
        highYield: 'Transudate (↑Pc or ↓πc) = low protein, low LDH, clear fluid (CHF, cirrhosis, nephrotic syndrome).',
        bottomLine: 'Heart failure raises capillary hydrostatic pressure (Pc) → transudative edema.',
        metric: '↑↑ Pc · Transudate',
        open: { hydro: 1.0, alb: 0.8, lymph: 0.6 },
        inactivated: { alb: 0 },
        flows: [{ particle: 'h2o', through: 'hydro', dir: 'down', rate: 1.7 }],
      },
      {
        name: '3. ↓πc (Nephrotic / Cirrhosis)',
        title: 'Lost Albumin Collapses Oncotic Pull (↓πc) → Pitting Edema',
        explain: 'When kidneys spill albumin in urine (nephrotic syndrome) or a cirrhotic liver fails to make albumin, the intravascular sponge disappears (↓πc) — water leaks freely into periorbital and pedal tissues.',
        highYield: 'Low plasma oncotic pressure (↓πc) causes generalized pitting edema + decreased effective arterial blood volume → secondary RAAS activation.',
        bottomLine: 'Nephrotic syndrome & cirrhosis cause edema via ↓plasma albumin (↓πc).',
        metric: '↓↓ πc · Pitting Edema',
        open: { hydro: 0.85, alb: 0.1, lymph: 0.4 },
        inactivated: { alb: 1.0 },
        flows: [{ particle: 'h2o', through: 'hydro', dir: 'down', rate: 1.6 }],
      },
      {
        name: '4. ↑Kf (Inflammatory Exudate)',
        title: 'Endothelial Gaps Leak Protein-Rich Exudate',
        explain: 'In sepsis, burns, or histamine release, endothelial cells retract (↑Kf, ↓σ). Both water AND large plasma proteins pour into tissue — high-protein exudate that resists simple diuresis.',
        highYield: 'Light criteria for pleural exudate: pleural/serum protein > 0.5 or LDH > 0.6 (infection, malignancy, PE).',
        bottomLine: 'Inflammation widens endothelial pores (↑Kf) → protein-rich exudative edema.',
        metric: '↑↑ Kf · Exudate',
        open: { hydro: 1.0, alb: 0.25, lymph: 0.3 },
        inactivated: { alb: 1.0 },
        flows: [{ particle: 'h2o', through: 'hydro', dir: 'down', rate: 1.8 }, { particle: 'prot', through: 'hydro', dir: 'down', rate: 1.3 }],
      },
    ],
    curve: {
      label: 'Interstitial Edema Volume (%)',
      unit: '%',
      min: 0,
      max: 120,
      refs: [{ y: 40, label: 'Clinical Edema', accent: true }],
      points: [[0, 10], [0.35, 78], [0.68, 95], [1.0, 112]],
    },
  }),

  normalizeScene3D({
    title: 'Parietal Cell Acid Pump & PPI Blockade',
    subject: 'Gastroenterology',
    layout: 'membrane',
    compartments: { top: 'STOMACH LUMEN (Gastric Acid · pH 1.5)', bottom: 'PARIETAL CELL CYTOPLASM (H₂ / M₃ / CCK-B)' },
    structures: [
      { id: 'h2', label: 'Basolateral H₂ / M₃ / CCK-B', kind: 'receptor', x: -1.4, y: -0.45, z: 0, color: 'blue' },
      { id: 'ca', label: 'Carbonic Anhydrase', kind: 'enzyme', x: 0.05, y: -0.55, z: 0, color: 'violet' },
      { id: 'ppi', label: 'Apical H⁺/K⁺-ATPase', kind: 'pump', x: 1.45, y: 0, z: 0, color: 'amber', hasInactivationGate: true },
    ],
    particles: [
      { id: 'hplus', label: 'H⁺ Acid Secreted', color: 'rose', count: 18, home: 'bottom', size: 0.09 },
      { id: 'kion', label: 'K⁺ Exchanged In', color: 'cyan', count: 14, home: 'top', size: 0.09 },
      { id: 'omep', label: 'Omeprazole (PPI)', color: 'emerald', count: 10, home: 'top', size: 0.095 },
    ],
    phases: [
      {
        name: '1. Meal Stimulation',
        title: 'Histamine (H₂), ACh (M₃) & Gastrin (CCK-B) Fire',
        explain: 'Sight and arrival of food trigger histamine (Gs → ↑cAMP), vagal ACh (Gq → ↑Ca²⁺), and gastrin (Gq → ↑Ca²⁺) on the parietal cell — all converging to insert H⁺/K⁺-ATPase pumps into the lumen wall.',
        highYield: 'Somatostatin (from D cells) and prostaglandins (PGE₂) bind Gi receptors (↓cAMP) to inhibit acid secretion — NSAIDs block PGE₂ and cause ulcers!',
        bottomLine: 'H₂ (cAMP), M₃ (Ca²⁺), and CCK-B (Ca²⁺) all converge on activating the apical H⁺/K⁺-ATPase.',
        metric: 'Gastric pH: 3.5 → 1.8',
        open: { h2: 1.0, ca: 0.9, ppi: 0.8 },
        inactivated: { ppi: 0 },
        flows: [{ particle: 'hplus', through: 'ppi', dir: 'up', rate: 1.1 }],
      },
      {
        name: '2. Peak Acid Pumping',
        title: 'Apical H⁺/K⁺-ATPase Pumps H⁺ Out for K⁺ In',
        explain: 'Carbonic anhydrase splits H₂CO₃ into H⁺ + HCO₃⁻. The apical H⁺/K⁺-ATPase actively pumps H⁺ into the stomach lumen while HCO₃⁻ exits into venous blood (the postprandial "alkaline tide").',
        highYield: 'Because H⁺/K⁺-ATPase is the FINAL common pathway of all three secretagogues (histamine, ACh, gastrin), blocking it suppresses acid far more completely than H₂ blockers.',
        bottomLine: 'H⁺/K⁺-ATPase is the final common pathway of gastric acid secretion (+ venous alkaline tide).',
        metric: 'Gastric pH: 1.5 (Peak)',
        open: { h2: 1.0, ca: 1.0, ppi: 1.0 },
        inactivated: { ppi: 0 },
        flows: [{ particle: 'hplus', through: 'ppi', dir: 'up', rate: 1.7 }, { particle: 'kion', through: 'ppi', dir: 'down', rate: 1.3 }],
      },
      {
        name: '3. Omeprazole Irreversible Lock',
        title: 'PPI Covalently Locks Active H⁺/K⁺-ATPase Pumps',
        explain: 'Omeprazole (prodrug activated by acid!) forms a permanent disulfide bond with the H⁺/K⁺-ATPase pump, shutting acid secretion off until the parietal cell synthesizes brand-new pumps (~24–48 h).',
        highYield: 'Give PPIs 30–60 min BEFORE breakfast so the drug is present right when meal-stimulated pumps become active!',
        bottomLine: 'PPIs irreversibly inhibit H⁺/K⁺-ATPase → >90% acid suppression; take before meals.',
        metric: 'Pump: LOCKED · pH > 5',
        open: { h2: 0.6, ca: 0.4, ppi: 0.05 },
        inactivated: { ppi: 1.0 },
        flows: [{ particle: 'omep', through: 'ppi', dir: 'down', rate: 1.3 }],
      },
      {
        name: '4. Long-Term PPI Risks',
        title: 'Sustained ↑pH → ↑Gastrin, ↓Mg²⁺/B₁₂/Ca²⁺ & C. diff Risk',
        explain: 'Without gastric acid to kill swallowed spores or aid mineral absorption, chronic PPI use raises C. difficile and pneumonia risk, impairs Ca²⁺/Mg²⁺/B₁₂ uptake, and triggers rebound gastrin.',
        highYield: 'Classic Step 1 question: Chronic PPI therapy → hypomagnesemia (↓TRPM6 gut absorption), osteoporosis/hip fracture (↓Ca²⁺), and C. difficile colitis.',
        bottomLine: 'Chronic PPI adverse effects: C. diff, pneumonia, ↓Mg²⁺, ↓Ca²⁺ (fractures), ↓B₁₂.',
        metric: 'Gastric pH: 5.8 (Suppressed)',
        open: { h2: 0.4, ca: 0.3, ppi: 0.05 },
        inactivated: { ppi: 1.0 },
        flows: [],
      },
    ],
    curve: {
      label: 'Gastric Acid Output (%)',
      unit: '%',
      min: 0,
      max: 110,
      refs: [{ y: 20, label: 'Ulcer Healing', accent: true }],
      points: [[0, 45], [0.35, 98], [0.68, 10], [1.0, 8]],
    },
  }),
].filter(Boolean);

