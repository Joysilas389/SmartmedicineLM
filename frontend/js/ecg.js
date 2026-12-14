/*
 * Practice → ECG Mastery Academy.
 * Three integrated mastery studios inside Practice → ECG:
 *   1. Learn & Atlas (21 Chapters): complete ECGBook.com blueprint with plain-English-first
 *      intuition, micro-detail cues, exam traps, 40 live labeled ECG strips, and one-tap AI tutoring.
 *   2. Interactive Micro-Lab (100% offline): Waveform & Box Caliper Explorer, Hexaxial Axis & Lead
 *      Camera Wheel, and 12-Lead Coronary Territory & Reciprocal Map.
 *   3. Strip Quiz (Offline + AI): instant 40-pattern offline drill + full AI clinical vignette cases.
 */
import { escapeHtml, toast, $, skeleton } from './ui.js';
import { renderMessage, markDeckAdded } from './render.js';
import { addCards } from './flashcards.js';
import { state } from './state.js';
import { recordEvidence } from './knowledge-store.js';
import { renderStrip, ventricularRate, annotateStrip, annotateWithAiLabels } from './ecg-gen.js';
import { stripSvg, normalBeatSvg } from './ecg-draw.js';
import { generateJson, validateEcgCase } from './ai-tasks.js';
import { composeAndSend, startBooklet } from './chat.js';
import {
  ECG_TIERS,
  ECG_CHAPTERS,
  ECG_WAVEFORMS,
  ECG_TERRITORIES,
  axisFromAngle,
  allTopics,
  stripTopics,
} from './ecg-curriculum.js';

const AI_TOPICS = [
  'Surprise me',
  'Heart blocks',
  'Atrial rhythms',
  'Tachycardias',
  'Electrolytes and drugs',
  'Ischaemia and infarction',
  'Cardiac arrest rhythms',
  'Pre-excitation and ectopy',
];

const MASTERED_KEY = 'sm_ecg_mastered_v1';
const ALL_TOPICS = allTopics();
const STRIP_TOPICS = stripTopics();

function loadMastered() {
  try {
    const raw = JSON.parse(localStorage.getItem(MASTERED_KEY) || '[]');
    return new Set(Array.isArray(raw) ? raw : []);
  } catch {
    return new Set();
  }
}

function saveMastered(set) {
  try {
    localStorage.setItem(MASTERED_KEY, JSON.stringify([...set]));
  } catch {
    /* ignore storage quota errors */
  }
}

const academy = {
  tab: 'atlas', // 'atlas' | 'lab' | 'quiz'
  // Tab 1: Atlas
  tier: 'hy', // 'hy' | 'all' | 'strips' | 'foundations' | 'rhythms' | 'pathology' | 'advanced'
  query: '',
  openChapter: 1,
  selectedTopicId: 'sinus-rhythm',
  atlasMarks: true,
  atlasCompareNormal: false,
  mastered: loadMastered(),
  // Tab 2: Interactive Micro-Lab
  labView: 'caliper', // 'caliper' | 'axis' | 'territory'
  waveId: 'p',
  axisDeg: 60,
  territoryId: 'anterior',
  // Tab 3: Quiz
  quizMode: 'offline', // 'offline' | 'ai'
  offline: {
    hyOnly: false,
    item: null,
    seed: 3,
    answered: null,
    justAnswered: false,
    marks: true,
    labelMode: 'guided', // 'guided' | 'full' | 'off'
    done: 0,
    right: 0,
    recent: [],
  },
  ai: {
    focus: 'Surprise me',
    item: null,
    seed: 1,
    answered: null,
    justAnswered: false,
    done: 0,
    right: 0,
    recent: [],
    busy: false,
    marks: true,
    labelMode: 'guided', // 'guided' | 'full' | 'off'
  },
};

/* ==========================================================================
   Offline Quiz Generator (built from the 40 verified strip-bearing topics)
   ========================================================================== */
function pickOfflineQuiz() {
  const pool = academy.offline.hyOnly ? STRIP_TOPICS.filter((t) => t.hy) : STRIP_TOPICS;
  const fresh = pool.filter((t) => !academy.offline.recent.includes(t.id));
  const candidates = fresh.length ? fresh : pool;
  const target = candidates[Math.floor(Math.random() * candidates.length)];

  // Build 4 clinically plausible distractors: prioritize same tier/chapter first, then other strip topics
  const others = STRIP_TOPICS.filter((t) => t.id !== target.id);
  const sameTier = others.filter((t) => t.tier === target.tier);
  const diffTier = others.filter((t) => t.tier !== target.tier);
  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const distractors = [...shuffle(sameTier), ...shuffle(diffTier)].slice(0, 4);
  const options = shuffle([target, ...distractors]);
  const correct = options.findIndex((o) => o.id === target.id);

  academy.offline.item = {
    topic: target,
    choices: options.map((o) => o.title),
    correct,
  };
  academy.offline.seed = 1 + Math.floor(Math.random() * 1e5);
  academy.offline.answered = null;
  academy.offline.justAnswered = false;
  academy.offline.labelMode = 'guided';
}

/* ==========================================================================
   AI Case Fetcher (preserved from original Practice → ECG)
   ========================================================================== */
const ecgBody = () => ({
  focus: academy.ai.focus === 'Surprise me' ? '' : academy.ai.focus,
  exam: state.settings.exam || 'step1',
  avoid: academy.ai.recent,
});

async function fetchAiCase(host) {
  academy.ai.busy = true;
  academy.ai.item = null;
  academy.ai.answered = null;
  academy.ai.labelMode = 'guided';
  renderEcgPractice(host);
  try {
    const item = validateEcgCase(await generateJson('ecg', ecgBody(), { accessCode: state.settings.accessCode }));
    if (!item) throw new Error('The strip came back incomplete. Try again.');
    academy.ai.item = item;
    academy.ai.seed = 1 + Math.floor(Math.random() * 1e6);
  } catch (err) {
    toast(err.message, 'warning', 5000);
  }
  academy.ai.busy = false;
  renderEcgPractice(host);
}

/* ==========================================================================
   Interactive Lab SVG Builders (Pure SVG strings, zero XSS)
   ========================================================================== */
function buildCaliperBeatPath(specialId) {
  // Samples one enlarged beat from t = 0.00 to t = 0.90 s (22.5 small boxes = 4.5 large boxes)
  const gauss = (t, c, s, a) => a * Math.exp(-((t - c) ** 2) / (2 * s * s));
  const pts = [];
  const N = 360;
  for (let i = 0; i <= N; i++) {
    const t = (i / N) * 0.9;
    let v = 0;
    // P wave
    const pCenter = specialId === 'delta' ? 0.21 : 0.21;
    v += gauss(t, pCenter, 0.024, 0.16);
    if (specialId === 'delta') {
      // Short PR + slurred Delta ski-ramp starting at t = 0.275
      v += gauss(t, 0.315, 0.026, 0.42);
      v += gauss(t, 0.365, 0.015, 1.02);
      v += gauss(t, 0.405, 0.014, -0.22);
      v += gauss(t, 0.62, 0.044, 0.28);
    } else if (specialId === 'u') {
      // Hypokalemia: slight ST depression, flat T wave, prominent U wave
      v += gauss(t, 0.33, 0.006, -0.09);
      v += gauss(t, 0.36, 0.011, 1.12);
      v += gauss(t, 0.39, 0.011, -0.24);
      v += gauss(t, 0.48, 0.05, -0.09);
      v += gauss(t, 0.62, 0.042, 0.12);
      v += gauss(t, 0.755, 0.032, 0.24);
    } else if (specialId === 'osborn') {
      // Hypothermia Osborn J-wave dome at t = 0.42
      v += gauss(t, 0.33, 0.006, -0.08);
      v += gauss(t, 0.36, 0.011, 1.1);
      v += gauss(t, 0.388, 0.009, -0.15);
      v += gauss(t, 0.425, 0.018, 0.42);
      v += gauss(t, 0.63, 0.046, 0.26);
    } else if (specialId === 'epsilon') {
      // ARVD tiny sharp notch at end of QRS (t = 0.425) + inverted T in V1–V3
      v += gauss(t, 0.33, 0.006, -0.08);
      v += gauss(t, 0.36, 0.011, 0.95);
      v += gauss(t, 0.39, 0.011, -0.35);
      v += gauss(t, 0.424, 0.008, 0.16);
      v += gauss(t, 0.62, 0.044, -0.26);
    } else {
      // Normal heartbeat
      v += gauss(t, 0.33, 0.006, -0.09);
      v += gauss(t, 0.36, 0.011, 1.15);
      v += gauss(t, 0.39, 0.011, -0.25);
      v += gauss(t, 0.62, 0.044, 0.32);
    }
    pts.push([t, v]);
  }
  return pts;
}

function caliperSvg(wave) {
  const sm = 22; // 1 small box = 0.04 s horizontally, 0.1 mV vertically
  const cols = 25; // 1.00 s = 5 large boxes
  const totalRows = 12;
  const svgW = cols * sm; // 550
  const paperTop = 34;
  const paperH = totalRows * sm; // 264
  const svgH = paperTop + paperH + 46; // 344
  const base = paperTop + 8 * sm; // 8 small boxes down from top = 0 mV (leaves 8 above + 4 below)
  const X = (t) => (t / 1.0) * svgW; // 0..1.0 s -> 0..550 (so 0.04 s = 22 px = 1 small box!)
  const Y = (mv) => base - mv * 6.5 * sm; // scaled cleanly so 1.15 mV fits comfortably in 7.5 small boxes

  // Grid
  let grid = '';
  for (let c = 0; c <= cols; c++) {
    grid += `<line x1="${c * sm}" y1="${paperTop}" x2="${c * sm}" y2="${paperTop + paperH}" class="${c % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  }
  for (let r = 0; r <= totalRows; r++) {
    grid += `<line x1="0" y1="${paperTop + r * sm}" x2="${svgW}" y2="${paperTop + r * sm}" class="${r % 5 ? 'eg-min' : 'eg-maj'}"/>`;
  }

  // Normal ghost curve if viewing a special wave
  const toPath = (pts) => pts.map(([t, v], idx) => `${idx ? 'L' : 'M'}${X(t).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
  const ghostPath = wave.special ? `<path d="${toPath(buildCaliperBeatPath('normal'))}" class="ecga-ghost-trace"/>` : '';
  const mainPts = buildCaliperBeatPath(wave.special ? wave.id : 'normal');
  const mainPath = `<path d="${toPath(mainPts)}" class="eg-trace ecga-caliper-trace"/>`;

  // Highlight band + caliper bracket for the selected wave/interval
  const [t1, t2] = wave.range;
  const x1 = X(t1);
  const x2 = X(t2);
  const cx = (x1 + x2) / 2;
  const bandColor = wave.special ? 'ecga-band-special' : 'ecga-band-normal';
  const band = `<rect x="${x1.toFixed(1)}" y="${paperTop}" width="${Math.max(8, x2 - x1).toFixed(1)}" height="${paperH}" class="${bandColor}"/>`;

  // Caliper bracket below paper
  const by = paperTop + paperH + 18;
  const bracket = `<g class="ecga-caliper-mark">
    <line x1="${x1.toFixed(1)}" y1="${paperTop + paperH}" x2="${x1.toFixed(1)}" y2="${by}" class="eg-guide"/>
    <line x1="${x2.toFixed(1)}" y1="${paperTop + paperH}" x2="${x2.toFixed(1)}" y2="${by}" class="eg-guide"/>
    <path d="M${x1.toFixed(1)} ${by - 5} v10 M${x1.toFixed(1)} ${by} H${x2.toFixed(1)} M${x2.toFixed(1)} ${by - 5} v10" class="ecga-bracket"/>
    <text x="${Math.min(Math.max(cx, 78), svgW - 78).toFixed(1)}" y="${by + 16}" text-anchor="middle" class="ecga-caliper-lbl">${escapeHtml(wave.label)} · ${escapeHtml(wave.badge)}</text>
  </g>`;

  // Top box ruler legend (1 large box = 0.20 s)
  const ruler = `<g class="ecga-ruler">
    <path d="M0 20 v8 M0 24 H${5 * sm} M${5 * sm} 20 v8" class="ecga-ruler-line"/>
    <text x="${2.5 * sm}" y="15" text-anchor="middle" class="ecga-ruler-txt">1 large box = 0.20 s (5 small)</text>
    <path d="M${6 * sm} 20 v8 M${6 * sm} 24 H${7 * sm} M${7 * sm} 20 v8" class="ecga-ruler-line"/>
    <text x="${6.5 * sm}" y="15" text-anchor="middle" class="ecga-ruler-txt">0.04 s</text>
    ${wave.special ? `<text x="${svgW - 6}" y="16" text-anchor="end" class="ecga-ruler-ghost">Dashed = normal beat</text>` : ''}
  </g>`;

  // Highlight dot on peak if wave or point
  let peakDot = '';
  if (wave.peakX) {
    const closest = mainPts.reduce((m, p) => (Math.abs(p[0] - wave.peakX) < Math.abs(m[0] - wave.peakX) ? p : m), mainPts[0]);
    peakDot = `<circle cx="${X(closest[0]).toFixed(1)}" cy="${Y(closest[1]).toFixed(1)}" r="6" class="ecga-peak-dot"/>`;
  }

  return `<svg viewBox="0 0 ${svgW} ${svgH}" class="ecga-caliper-svg" role="img" aria-label="Interactive ECG waveform caliper showing ${escapeHtml(wave.label)}">
    ${ruler}
    <rect x="0" y="${paperTop}" width="${svgW}" height="${paperH}" class="eg-paper"/>
    ${band}
    ${grid}
    ${ghostPath}
    ${mainPath}
    ${peakDot}
    ${bracket}
  </svg>`;
}

function axisWheelSvg(info) {
  const cx = 160;
  const cy = 160;
  const R = 114;
  const pt = (deg, rad = R) => {
    const a = (deg * Math.PI) / 180;
    return [cx + Math.cos(a) * rad, cy + Math.sin(a) * rad];
  };
  const wedge = (a1, a2, cls) => {
    const [x1, y1] = pt(a1, R);
    const [x2, y2] = pt(a2, R);
    const diff = ((a2 - a1) % 360 + 360) % 360;
    const large = diff > 180 ? 1 : 0;
    return `<path d="M${cx} ${cy} L${x1.toFixed(1)} ${y1.toFixed(1)} A${R} ${R} 0 ${large} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z" class="${cls}"/>`;
  };
  // Standard cardiology angles: 0° = right (3 o'clock), +90° = down (6 o'clock), -90° = up (12 o'clock), ±180° = left (9 o'clock)
  // SVG coordinate system ALSO has +y downward, so standard cos(a), sin(a) matches the Hexaxial Reference System 1-to-1!
  const leadSpokes = [
    { name: 'I', deg: 0, label: 'I (0°)' },
    { name: 'II', deg: 60, label: 'II (+60°)' },
    { name: 'aVF', deg: 90, label: 'aVF (+90°)' },
    { name: 'III', deg: 120, label: 'III (+120°)' },
    { name: 'aVL', deg: -30, label: 'aVL (−30°)' },
    { name: 'aVR', deg: -150, label: 'aVR (−150°)' },
  ];
  const spokes = leadSpokes
    .map((l) => {
      const [x1, y1] = pt(l.deg, R);
      const [x2, y2] = pt(l.deg + 180, R);
      const [lx, ly] = pt(l.deg, R + 24);
      const keyLead = l.name === 'I' || l.name === 'II' || l.name === 'aVF';
      return `<line x1="${x2.toFixed(1)}" y1="${y2.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="ecga-axis-spoke${keyLead ? ' key' : ''}"/>
        <text x="${lx.toFixed(1)}" y="${(ly + 4).toFixed(1)}" text-anchor="middle" class="ecga-axis-lbl${keyLead ? ' key' : ''}">${escapeHtml(l.label)}</text>`;
    })
    .join('');

  const [vx, vy] = pt(info.angle, R - 10);
  return `<svg viewBox="0 0 320 320" class="ecga-wheel-svg" role="img" aria-label="Hexaxial cardiac electrical axis compass at ${info.angle} degrees">
    <defs><marker id="ecgaVecArr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L10,5 L0,10 z" class="ecga-vec-head"/></marker></defs>
    ${wedge(-30, 90, 'ecga-zone-normal')}
    ${wedge(-90, -30, 'ecga-zone-lad')}
    ${wedge(90, 180, 'ecga-zone-rad')}
    ${wedge(-180, -90, 'ecga-zone-extreme')}
    <circle cx="${cx}" cy="${cy}" r="${R}" class="ecga-wheel-ring"/>
    ${spokes}
    <text x="${cx + 42}" y="${cy + 46}" text-anchor="middle" class="ecga-zone-tag">Normal</text>
    <text x="${cx + 40}" y="${cy - 48}" text-anchor="middle" class="ecga-zone-tag">LAD</text>
    <text x="${cx - 46}" y="${cy + 46}" text-anchor="middle" class="ecga-zone-tag">RAD</text>
    <text x="${cx - 48}" y="${cy - 46}" text-anchor="middle" class="ecga-zone-tag">Extreme</text>
    <line x1="${cx}" y1="${cy}" x2="${vx.toFixed(1)}" y2="${vy.toFixed(1)}" class="ecga-vec-line" marker-end="url(#ecgaVecArr)"/>
    <circle cx="${cx}" cy="${cy}" r="5" class="ecga-vec-hub"/>
  </svg>`;
}

function miniLeadQrsSvg(proj) {
  // Draws a clean mini ECG complex whose R vs S deflection scales smoothly with projection (-1..+1)
  const rH = Math.max(2, (proj > 0 ? proj * 22 : (1 + proj) * 5));
  const sH = Math.max(2, (proj < 0 ? -proj * 22 : (1 - proj) * 5));
  const y0 = 30;
  const d = `M4 ${y0} H16 Q20 ${y0 - 4} 24 ${y0} H30 L33 ${y0 + 3} L38 ${(y0 - rH).toFixed(1)} L43 ${(y0 + sH).toFixed(1)} L47 ${y0} H54 Q60 ${y0 - (proj >= -0.2 ? 6 : -5)} 66 ${y0} H76`;
  return `<svg viewBox="0 0 80 58" class="ecga-mini-qrs" aria-hidden="true">
    <line x1="0" y1="${y0}" x2="80" y2="${y0}" class="ecga-mini-base"/>
    <path d="${d}" class="ecga-mini-trace"/>
  </svg>`;
}

function miniTerritoryLeadSvg(kind, isPosteriorMirror = false) {
  // kind: 'elev' | 'recip' | 'normal'
  const y0 = 26;
  let d;
  if (kind === 'elev') {
    // Convex STEMI tombstone ST elevation
    d = `M2 ${y0} H10 Q13 ${y0 - 3} 16 ${y0} H20 L23 ${y0 - 16} L27 ${y0 - 9} Q35 ${y0 - 15} 44 ${y0 - 5} L49 ${y0} H58`;
  } else if (kind === 'recip') {
    // Reciprocal horizontal ST depression (with tall R if posterior V1–V3 mirror)
    d = isPosteriorMirror
      ? `M2 ${y0} H10 Q13 ${y0 - 3} 16 ${y0} H19 L23 ${y0 - 18} L27 ${y0 + 7} H37 Q42 ${y0 - 6} 48 ${y0} H58`
      : `M2 ${y0} H10 Q13 ${y0 - 3} 16 ${y0} H20 L23 ${y0 - 12} L26 ${y0 + 7} H37 Q42 ${y0 + 2} 47 ${y0} H58`;
  } else {
    d = `M2 ${y0} H10 Q13 ${y0 - 3} 16 ${y0} H20 L23 ${y0 - 13} L26 ${y0 + 3} L29 ${y0} H37 Q42 ${y0 - 5} 47 ${y0} H58`;
  }
  return `<svg viewBox="0 0 60 44" class="ecga-lead-svg" aria-hidden="true">
    <line x1="0" y1="${y0}" x2="60" y2="${y0}" class="ecga-mini-base"/>
    <path d="${d}" class="ecga-lead-trace ${kind}"/>
  </svg>`;
}

/* ==========================================================================
   Tab Renderers
   ========================================================================== */
function filteredChapters() {
  const q = academy.query.trim().toLowerCase();
  return ECG_CHAPTERS.map((ch) => {
    if (!q && ['foundations', 'rhythms', 'pathology', 'advanced'].includes(academy.tier) && ch.tier !== academy.tier) {
      return { ...ch, visibleTopics: [] };
    }
    const visibleTopics = ch.topics.filter((t) => {
      if (!q && academy.tier === 'hy' && !t.hy) return false;
      if (!q && academy.tier === 'strips' && !t.strip) return false;
      if (!q) return true;
      const hay = `${ch.title} ${t.title} ${t.plain} ${t.cue} ${t.trap || ''}`.toLowerCase();
      return hay.includes(q);
    });
    return { ...ch, visibleTopics };
  }).filter((ch) => ch.visibleTopics.length > 0);
}

function renderAtlasTab() {
  const chapters = filteredChapters();
  const visibleCount = chapters.reduce((acc, c) => acc + c.visibleTopics.length, 0);
  let selected = ALL_TOPICS.find((t) => t.id === academy.selectedTopicId);
  if (!selected || (academy.query.trim() && !chapters.some((c) => c.visibleTopics.some((t) => t.id === selected.id)))) {
    const firstCh = chapters[0];
    if (firstCh) {
      const firstT = firstCh.visibleTopics[0];
      selected = ALL_TOPICS.find((t) => t.id === firstT.id) || selected;
      if (selected) academy.selectedTopicId = selected.id;
    }
  }

  const filterPills = [
    ...ECG_TIERS,
    { id: 'strips', label: `Live Strips (${STRIP_TOPICS.length})`, short: `Live Strips (${STRIP_TOPICS.length})`, icon: 'bi-soundwave' },
  ];

  const filtersHtml = `<div class="ecga-controls">
    <div class="input-group input-group-sm ecga-search-wrap">
      <span class="input-group-text"><i class="bi bi-search"></i></span>
      <input type="search" class="form-control" id="ecgaSearch" placeholder="Search all 21 chapters & 172 topics (e.g. Wellens, Osborn, Ashman, WPW, Sgarbossa…)" value="${escapeHtml(academy.query)}">
      ${academy.query ? '<button type="button" class="btn btn-outline-secondary" id="ecgaClearSearch" aria-label="Clear search"><i class="bi bi-x-lg"></i></button>' : ''}
    </div>
    <div class="ecga-pills" role="group" aria-label="Filter ECG chapters">${filterPills
      .map(
        (p) =>
          `<button type="button" class="ecga-pill${academy.tier === p.id ? ' active' : ''}" data-tier="${escapeHtml(p.id)}"><i class="bi ${escapeHtml(p.icon)}"></i><span>${escapeHtml(p.short)}</span></button>`,
      )
      .join('')}</div>
  </div>`;

  // Study Card for Selected Topic
  let cardHtml = '';
  if (selected) {
    const isMastered = academy.mastered.has(selected.id);
    let stripBlock = '';
    if (selected.strip) {
      const st = renderStrip(selected.strip, 3);
      const rate = ventricularRate(st.beats);
      const ann = academy.atlasMarks ? annotateStrip(st) : null;
      stripBlock = `<div class="ecga-strip-box">
        <div class="ecga-strip-bar">
          <span class="small fw-semibold"><i class="bi bi-activity me-1"></i>Live Lead II Strip ${rate ? `· ~${rate} bpm` : ''}</span>
          <div class="ecga-strip-btns">
            <button type="button" class="btn btn-sm btn-outline-secondary" id="ecgaAtlasMarks">${academy.atlasMarks ? 'Hide Labels' : 'Show Labels'}</button>
            <button type="button" class="btn btn-sm ${academy.atlasCompareNormal ? 'btn-primary' : 'btn-outline-secondary'}" id="ecgaAtlasCompare">${academy.atlasCompareNormal ? 'Hide Normal Beat' : 'Compare Normal Beat'}</button>
          </div>
        </div>
        <div class="ecg-wrap">${stripSvg(st.samples, ann)}</div>
        ${selected.stripNote ? `<div class="small text-body-secondary mt-1"><i class="bi bi-info-circle me-1"></i>${escapeHtml(selected.stripNote)}</div>` : ''}
        ${
          academy.atlasCompareNormal
            ? `<div class="ecga-compare-box mt-2"><div class="small fw-semibold mb-1"><i class="bi bi-check2-circle me-1"></i>Reference Normal Heartbeat (Compare P, PR, QRS, ST & T)</div><div class="nb-wrap">${normalBeatSvg()}</div></div>`
            : ''
        }
      </div>`;
    }

    cardHtml = `<article class="ecga-card" aria-label="ECG study card">
      <div class="ecga-card-head">
        <div>
          <div class="ecga-card-meta">
            <span class="ecga-ch-chip">Ch ${String(selected.chapterNum).padStart(2, '0')} · ${escapeHtml(selected.chapterTitle)}</span>
            ${selected.hy ? '<span class="ecga-hy-chip"><i class="bi bi-lightning-charge-fill"></i> USMLE High-Yield</span>' : ''}
            ${selected.strip ? '<span class="ecga-strip-chip"><i class="bi bi-soundwave"></i> Live Strip</span>' : ''}
          </div>
          <h3 class="ecga-card-title">${escapeHtml(selected.title)}</h3>
        </div>
        <button type="button" class="btn btn-sm ${isMastered ? 'btn-success' : 'btn-outline-secondary'} ecga-master-btn" id="ecgaMasterToggle" data-topic-id="${escapeHtml(selected.id)}">
          <i class="bi ${isMastered ? 'bi-check-circle-fill' : 'bi-circle'} me-1"></i>${isMastered ? 'Mastered' : 'Mark Mastered'}
        </button>
      </div>

      <div class="ecga-plain-box">
        <div class="ecga-box-label"><i class="bi bi-chat-heart-fill"></i> In Plain English First</div>
        <p class="mb-0">${escapeHtml(selected.plain)}</p>
      </div>

      <div class="ecga-cue-box">
        <div class="ecga-box-label"><i class="bi bi-rulers"></i> Micro-Detail Look-For Cue</div>
        <p class="mb-0">${escapeHtml(selected.cue)}</p>
      </div>

      ${stripBlock}

      ${
        selected.trap
          ? `<div class="ecga-trap-box"><div class="ecga-box-label"><i class="bi bi-exclamation-triangle-fill"></i> Exam Trap / Look-Alike</div><p class="mb-0">${escapeHtml(selected.trap)}</p></div>`
          : ''
      }

      <div class="ecga-actions">
        <button type="button" class="btn btn-sm btn-primary" data-act="teach" data-tid="${escapeHtml(selected.id)}"><i class="bi bi-mortarboard-fill me-1"></i>Teach me from zero</button>
        <button type="button" class="btn btn-sm btn-outline-primary" data-act="note" data-tid="${escapeHtml(selected.id)}"><i class="bi bi-journal-richtext me-1"></i>Illustrated Note</button>
        <button type="button" class="btn btn-sm btn-outline-secondary" data-act="practice" data-tid="${escapeHtml(selected.id)}"><i class="bi bi-stars me-1"></i>Practice AI Strip</button>
      </div>
    </article>`;
  }

  // Chapter Accordion
  const listHtml = chapters.length
    ? `<div class="ecga-accordion">${chapters
        .map((ch) => {
          const isOpen = Boolean(academy.query.trim()) || academy.openChapter === ch.num || ch.visibleTopics.some((t) => t.id === academy.selectedTopicId);
          const doneInCh = ch.topics.filter((t) => academy.mastered.has(t.id)).length;
          return `<section class="ecga-ch${isOpen ? ' open' : ''}">
            <button type="button" class="ecga-ch-btn" data-ch="${ch.num}" aria-expanded="${isOpen ? 'true' : 'false'}">
              <span class="ecga-ch-num">${String(ch.num).padStart(2, '0')}</span>
              <span class="ecga-ch-info">
                <span class="ecga-ch-title">${escapeHtml(ch.title)}</span>
                <span class="ecga-ch-sub">${escapeHtml(ch.subtitle)}</span>
              </span>
              <span class="ecga-ch-count">${doneInCh}/${ch.topics.length}</span>
              <i class="bi bi-chevron-${isOpen ? 'up' : 'down'} ecga-ch-chev"></i>
            </button>
            ${
              isOpen
                ? `<div class="ecga-ch-body">${ch.visibleTopics
                    .map((t) => {
                      const active = t.id === academy.selectedTopicId;
                      const done = academy.mastered.has(t.id);
                      return `<button type="button" class="ecga-topic-row${active ? ' active' : ''}${done ? ' mastered' : ''}" data-open-topic="${escapeHtml(t.id)}">
                        <i class="bi ${done ? 'bi-check-circle-fill ecga-done-ico' : 'bi-dot'}"></i>
                        <span class="ecga-topic-name">${escapeHtml(t.title)}</span>
                        <span class="ecga-topic-badges">
                          ${t.strip ? '<span class="ecga-mini-badge strip" title="Has interactive ECG strip"><i class="bi bi-soundwave"></i></span>' : ''}
                          ${t.hy ? '<span class="ecga-mini-badge hy">HY</span>' : ''}
                        </span>
                      </button>`;
                    })
                    .join('')}</div>`
                : ''
            }
          </section>`;
        })
        .join('')}</div>`
    : `<div class="empty-block"><i class="bi bi-search"></i><p class="mb-0">No ECG topics match "${escapeHtml(academy.query)}". Try searching <b>Wenckebach</b>, <b>WPW</b>, <b>Wellens</b>, or <b>K+</b>.</p></div>`;

  return `${filtersHtml}
    <div class="small text-body-secondary mb-2">Showing <b>${visibleCount}</b> topics across <b>${chapters.length}</b> chapter${chapters.length === 1 ? '' : 's'} (complete 21-chapter ECGBook curriculum · ${STRIP_TOPICS.length} live strips).</div>
    <div class="ecga-atlas-grid">
      <div class="ecga-atlas-list">${listHtml}</div>
      <div class="ecga-atlas-detail">${cardHtml}</div>
    </div>`;
}

function renderAxisInfoCol(info) {
  const mainLeads = ['I', 'II', 'aVF'];
  return `<div class="ecga-zone-banner ${escapeHtml(info.tone)}">
      <div class="fw-bold">${escapeHtml(info.zoneLabel)}</div>
      <div class="small mt-1">${escapeHtml(info.thumbs)}</div>
    </div>
    <div class="ecga-lead-cameras">${mainLeads
      .map((ln) => {
        const L = info.leads[ln];
        const polCls = L.polarity === '+' ? 'pos' : L.polarity === '−' ? 'neg' : 'iso';
        return `<div class="ecga-cam-card">
          <div class="ecga-cam-top"><b>Lead ${ln}</b><span class="ecga-pol-badge ${polCls}">${L.polarity}</span></div>
          ${miniLeadQrsSvg(L.proj)}
          <div class="small text-body-secondary">${L.angle > 0 ? `+${L.angle}` : L.angle}° camera</div>
        </div>`;
      })
      .join('')}</div>
    <div class="ecga-other-leads small text-body-secondary">
      Other limb leads: <b>III</b> (${info.leads.III.polarity}) · <b>aVL</b> (${info.leads.aVL.polarity}) · <b>aVR</b> (${info.leads.aVR.polarity})
    </div>
    <div class="ecga-plain-box mt-2">
      <div class="ecga-box-label"><i class="bi bi-chat-heart-fill"></i> Plain-English Intuition</div>
      <p class="mb-0">${escapeHtml(info.plain)}</p>
    </div>
    <div class="ecga-cue-box mt-2">
      <div class="ecga-box-label"><i class="bi bi-list-check"></i> Top Clinical Causes</div>
      <ul class="small mb-0 ps-3">${info.causes.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}</ul>
    </div>`;
}

function renderLabTab() {
  const labNav = `<div class="ecga-lab-nav" role="tablist" aria-label="Interactive ECG micro-labs">
    <button type="button" class="ecga-pill${academy.labView === 'caliper' ? ' active' : ''}" data-lab="caliper"><i class="bi bi-rulers"></i><span>A. Waveform & Box Caliper</span></button>
    <button type="button" class="ecga-pill${academy.labView === 'axis' ? ' active' : ''}" data-lab="axis"><i class="bi bi-compass"></i><span>B. Cardiac Axis Wheel</span></button>
    <button type="button" class="ecga-pill${academy.labView === 'territory' ? ' active' : ''}" data-lab="territory"><i class="bi bi-grid-3x3-gap"></i><span>C. 12-Lead Coronary Map</span></button>
  </div>`;

  if (academy.labView === 'caliper') {
    const wave = ECG_WAVEFORMS.find((w) => w.id === academy.waveId) || ECG_WAVEFORMS[0];
    const normalWaves = ECG_WAVEFORMS.filter((w) => !w.special);
    const specialWaves = ECG_WAVEFORMS.filter((w) => w.special);
    return `${labNav}
      <div class="ecga-lab-card">
        <div class="ecga-lab-head">
          <h3 class="ecga-card-title mb-1">Waveform & Box Caliper Explorer</h3>
          <p class="small text-body-secondary mb-0">Tap any normal wave/interval OR special USMLE wave below to see it directly on standard ECG paper (<b>1 small box = 0.04 s / 0.1 mV</b>; <b>1 large box = 0.20 s / 0.5 mV</b>).</p>
        </div>
        <div class="ecga-wave-group">
          <div class="ecga-wave-label">Normal Waves, Segments & Intervals</div>
          <div class="ecga-pills">${normalWaves
            .map((w) => `<button type="button" class="ecga-pill${wave.id === w.id ? ' active' : ''}" data-wave="${escapeHtml(w.id)}">${escapeHtml(w.label)}</button>`)
            .join('')}</div>
        </div>
        <div class="ecga-wave-group">
          <div class="ecga-wave-label">Special High-Yield Waves (Morphs Curve Live!)</div>
          <div class="ecga-pills">${specialWaves
            .map((w) => `<button type="button" class="ecga-pill special${wave.id === w.id ? ' active' : ''}" data-wave="${escapeHtml(w.id)}">${escapeHtml(w.label)}</button>`)
            .join('')}</div>
        </div>
        <div class="ecga-caliper-wrap">${caliperSvg(wave)}</div>
        <div class="ecga-wave-detail">
          <div class="ecga-plain-box">
            <div class="ecga-box-label"><i class="bi bi-chat-heart-fill"></i> ${escapeHtml(wave.label)} — In Plain English</div>
            <p class="mb-0">${escapeHtml(wave.plain)}</p>
          </div>
          <div class="ecga-lab-facts">
            <div class="ecga-fact"><b>Box Count & Scale:</b> ${escapeHtml(wave.boxes)}</div>
            <div class="ecga-fact"><b>Normal Look:</b> ${escapeHtml(wave.normal)}</div>
            <div class="ecga-fact"><b>Physiology:</b> ${escapeHtml(wave.physiology)}</div>
            <div class="ecga-fact warn"><b>Abnormal Clues:</b> ${escapeHtml(wave.abnormal)}</div>
          </div>
          <div class="ecga-actions mt-2">
            <button type="button" class="btn btn-sm btn-primary" data-lab-teach="${escapeHtml(wave.label)} on ECG"><i class="bi bi-mortarboard-fill me-1"></i>Teach me ${escapeHtml(wave.label)} from zero</button>
          </div>
        </div>
      </div>`;
  }

  if (academy.labView === 'axis') {
    const info = axisFromAngle(academy.axisDeg);
    const presets = [
      { label: 'Normal (+60°)', deg: 60 },
      { label: 'Physiologic Left (−15°)', deg: -15 },
      { label: 'LAD (−45°)', deg: -45 },
      { label: 'RAD (+120°)', deg: 120 },
      { label: 'Extreme (−135°)', deg: -135 },
    ];
    return `${labNav}
      <div class="ecga-lab-card">
        <div class="ecga-lab-head">
          <h3 class="ecga-card-title mb-1">Cardiac Electrical Axis & Lead Camera Wheel</h3>
          <p class="small text-body-secondary mb-0">Drag the cardiac vector arrow to watch how Leads <b>I</b>, <b>II</b>, and <b>aVF</b> flip upright (+) or downward (−) in real time.</p>
        </div>
        <div class="ecga-pills mb-3">${presets
          .map((p) => `<button type="button" class="ecga-pill${info.angle === p.deg ? ' active' : ''}" data-axis-preset="${p.deg}">${escapeHtml(p.label)}</button>`)
          .join('')}</div>
        <div class="ecga-axis-grid">
          <div class="ecga-axis-wheel-col">
            <div class="ecga-axis-wheel-slot">${axisWheelSvg(info)}</div>
            <div class="ecga-slider-box">
              <div class="d-flex justify-content-between small fw-semibold mb-1">
                <span>−180°</span>
                <span class="ecga-angle-readout">Vector Angle: ${info.angle > 0 ? `+${info.angle}` : info.angle}°</span>
                <span>+180°</span>
              </div>
              <input type="range" class="form-range" id="ecgaAxisSlider" min="-180" max="180" step="5" value="${info.angle}" aria-label="Cardiac electrical axis angle in degrees">
            </div>
          </div>
          <div class="ecga-axis-info-col">${renderAxisInfoCol(info)}</div>
        </div>
      </div>`;
  }

  // Lab C: 12-Lead Coronary Territory & Reciprocal Map
  const terr = ECG_TERRITORIES.find((t) => t.id === academy.territoryId) || ECG_TERRITORIES[0];
  const GRID_ORDER = ['I', 'aVR', 'V1', 'V4', 'II', 'aVL', 'V2', 'V5', 'III', 'aVF', 'V3', 'V6'];
  const EXTRA_LEADS = ['V3R', 'V4R', 'V7', 'V8', 'V9'];
  const isPost = terr.id === 'posterior';

  return `${labNav}
    <div class="ecga-lab-card">
      <div class="ecga-lab-head">
        <h3 class="ecga-card-title mb-1">12-Lead Coronary Territory & Reciprocal Map</h3>
        <p class="small text-body-secondary mb-0">Tap any heart attack wall to light up <span class="ecga-legend-red">ST-Elevation leads (Red)</span> vs <span class="ecga-legend-blue">Reciprocal ST-Depression leads (Blue)</span> and special right/posterior leads.</p>
      </div>
      <div class="ecga-pills mb-3">${ECG_TERRITORIES.map(
        (t) => `<button type="button" class="ecga-pill${terr.id === t.id ? ' active' : ''}" data-terr="${escapeHtml(t.id)}">${escapeHtml(t.short)}</button>`,
      ).join('')}</div>

      <div class="ecga-12lead-grid">${GRID_ORDER.map((lead) => {
        const isElev = terr.elevationLeads.includes(lead);
        const isRecip = terr.reciprocalLeads.includes(lead);
        const kind = isElev ? 'elev' : isRecip ? 'recip' : 'normal';
        const tag = isElev ? 'ST ↑' : isRecip ? (isPost ? 'ST ↓ + Tall R' : 'Recip ST ↓') : 'Baseline';
        return `<div class="ecga-lead-tile ${kind}">
          <div class="ecga-lead-top"><b>${lead}</b><span class="ecga-lead-tag ${kind}">${tag}</span></div>
          ${miniTerritoryLeadSvg(kind, isPost && isRecip)}
        </div>`;
      }).join('')}</div>

      <div class="ecga-extra-leads">
        <span class="small fw-semibold me-2">Non-Standard Leads:</span>
        ${EXTRA_LEADS.map((el) => {
          const hit = terr.extraLeads.includes(el);
          return `<span class="ecga-extra-chip${hit ? ' hit' : ''}">${el}${hit ? ' · ST ↑' : ''}</span>`;
        }).join('')}
      </div>

      <div class="ecga-terr-detail mt-3">
        <div class="ecga-terr-artery"><i class="bi bi-heart-pulse-fill me-1"></i><b>Culprit Artery:</b> ${escapeHtml(terr.artery)}</div>
        <div class="ecga-plain-box mt-2">
          <div class="ecga-box-label"><i class="bi bi-chat-heart-fill"></i> In Plain English</div>
          <p class="mb-0">${escapeHtml(terr.plain)}</p>
        </div>
        <div class="ecga-cue-box mt-2">
          <div class="ecga-box-label"><i class="bi bi-rulers"></i> Exact 12-Lead Criteria</div>
          <p class="mb-0">${escapeHtml(terr.cue)}</p>
        </div>
        <div class="ecga-trap-box mt-2">
          <div class="ecga-box-label"><i class="bi bi-exclamation-triangle-fill"></i> Complications & USMLE Pearl</div>
          <p class="mb-1"><b>Watch for:</b> ${escapeHtml(terr.complications)}</p>
          <p class="mb-0"><b>Pearl:</b> ${escapeHtml(terr.pearl)}</p>
        </div>
        <div class="ecga-actions mt-2">
          <button type="button" class="btn btn-sm btn-primary" data-lab-teach="${escapeHtml(terr.name)} ECG localization and management"><i class="bi bi-mortarboard-fill me-1"></i>Teach me ${escapeHtml(terr.short)} from zero</button>
        </div>
      </div>
    </div>`;
}

function renderPrimer(a, foundations = '') {
  return `<details class="ecg-primer"${a != null ? ' open' : ''}><summary><i class="bi bi-mortarboard me-1"></i>${a != null ? 'Start with the basics' : 'New to ECGs? How to read a strip'}</summary>
      ${a != null && foundations ? `<p>${escapeHtml(foundations)}</p>` : ''}
      <p class="small mb-1">Every normal heartbeat draws the same three bumps. Compare the strip with this one:</p>
      <div class="nb-wrap">${normalBeatSvg()}</div>
      <ol class="small mb-0">
        <li><b>Rate:</b> count the tall QRS spikes on the whole 10-second strip and multiply by 6 (or 300 ÷ large boxes if regular).</li>
        <li><b>Rhythm:</b> are the gaps between spikes the same every time?</li>
        <li><b>P waves:</b> is there one small bump before every spike? (That means the atria fire first, as normal.)</li>
        <li><b>Widths:</b> PR should be 3–5 small boxes (0.12–0.20 s); QRS under 3 small boxes (&lt; 0.12 s).</li>
      </ol></details>`;
}

function renderQuizTab() {
  const modeBar = `<div class="ecga-quiz-mode">
    <button type="button" class="ecga-pill${academy.quizMode === 'offline' ? ' active' : ''}" data-qmode="offline"><i class="bi bi-lightning-fill"></i><span>Instant Offline Drill (${STRIP_TOPICS.length} Strips)</span></button>
    <button type="button" class="ecga-pill${academy.quizMode === 'ai' ? ' active' : ''}" data-qmode="ai"><i class="bi bi-stars"></i><span>AI Clinical Vignette Strip</span></button>
  </div>`;

  const labelModeBar = (attr, currentMode, isAi) => `<div class="ecga-label-bar" role="group" aria-label="ECG strip label mode">
    <span class="ecga-label-kicker"><i class="bi bi-tags-fill"></i>${isAi ? 'AI Strip Labels:' : 'Strip Labels:'}</span>
    <div class="ecga-label-pills">
      <button type="button" class="ecga-pill${currentMode === 'guided' ? ' active' : ''}" ${attr}="guided"><i class="bi bi-compass"></i>Guided Study</button>
      <button type="button" class="ecga-pill${currentMode === 'full' ? ' active' : ''}" ${attr}="full"><i class="bi bi-stars"></i>${isAi ? 'Full AI Labels' : 'Full Teaching Labels'}</button>
      <button type="button" class="ecga-pill${currentMode === 'off' ? ' active' : ''}" ${attr}="off"><i class="bi bi-eye-slash"></i>Raw Exam Strip</button>
    </div>
  </div>`;

  if (academy.quizMode === 'offline') {
    if (!academy.offline.item) pickOfflineQuiz();
    const oq = academy.offline;
    const it = oq.item;
    const a = oq.answered;
    const strip = renderStrip(it.topic.strip, oq.seed);
    const rate = ventricularRate(strip.beats);
    const lMode = oq.labelMode || (a != null ? 'full' : 'guided');
    const ann = annotateWithAiLabels(strip, [], { mode: lMode });
    const shown = Boolean(ann);

    return `${modeBar}
      <div class="ecga-off-bar">
        <div class="small text-body-secondary">100% offline, instant rhythm strip drills drawn live on standard ECG paper (zero wait, zero AI cost).${oq.done ? ` <b>${oq.right}/${oq.done} right</b> this session.` : ''}</div>
        <div class="ecga-off-controls">
          <button type="button" class="btn btn-sm ${oq.hyOnly ? 'btn-primary' : 'btn-outline-secondary'}" id="ecgaOffHy"><i class="bi bi-lightning-charge me-1"></i>${oq.hyOnly ? 'High-Yield Only: ON' : 'High-Yield Only'}</button>
          <button type="button" class="btn btn-sm btn-outline-primary" id="ecgaOffNew"><i class="bi bi-shuffle me-1"></i>New Offline Strip</button>
        </div>
      </div>
      ${labelModeBar('data-off-lmode', lMode, false)}
      <div class="ecg-wrap">${stripSvg(strip.samples, ann, { animate: lMode === 'full' && oq.justAnswered })}</div>
      <div class="small text-body-secondary mt-1">${
        lMode === 'full'
          ? `<span class="d-md-none"><i class="bi bi-arrows"></i> Swipe along the strip to see every label. </span>Full teaching labels show the diagnostic waves and exact interval brackets.${strip.beats.length ? ` ~${strip.beats.length * 6}/min (${rate ? `beat-to-beat ~${rate}/min` : 'irregular'}).` : ''}`
          : lMode === 'guided'
            ? `<span class="d-md-none"><i class="bi bi-arrows"></i> Swipe along the strip to inspect every wave. </span>Guided labels mark real P, QRS, T, ST waves & exact box measurements without spoiling the diagnosis.`
            : `1 small box = 0.04 s / 0.1 mV · 1 large box = 0.20 s / 0.5 mV. Read systematically: Rate → Rhythm → P waves → PR → QRS → ST/T.`
      }</div>
      ${a == null ? renderPrimer(null) : ''}
      <p class="fw-semibold mt-3 mb-2">Which ECG finding or rhythm best matches this 10-second strip?</p>
      <div class="ecg-choices" role="radiogroup" aria-label="Offline ECG interpretation">${it.choices
        .map((c, i) => {
          let cls = '';
          if (a != null) cls = i === it.correct ? 'correct' : i === a ? 'wrong' : 'dim';
          return `<button type="button" class="ecg-choice ${cls}" data-off-choice="${i}" ${a != null ? 'disabled' : ''}>${escapeHtml(c)}</button>`;
        })
        .join('')}</div>
      ${
        a != null
          ? `<div class="verdict ${a === it.correct ? 'ok' : 'bad'} mt-3"><i class="bi ${a === it.correct ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i><div><b>${a === it.correct ? 'Correct' : 'Not quite'}: ${escapeHtml(it.topic.title)}</b>${a !== it.correct ? `<div class="small">You chose ${escapeHtml(it.choices[a])}.</div>` : ''}</div></div>
            <div class="ecga-plain-box mt-2"><div class="ecga-box-label"><i class="bi bi-chat-heart-fill"></i> In Plain English</div><p class="mb-0">${escapeHtml(it.topic.plain)}</p></div>
            <div class="ecga-cue-box mt-2"><div class="ecga-box-label"><i class="bi bi-rulers"></i> Look-For Micro-Cue</div><p class="mb-0">${escapeHtml(it.topic.cue)}</p></div>
            ${it.topic.stripNote ? `<div class="small text-body-secondary mt-2"><i class="bi bi-info-circle me-1"></i>${escapeHtml(it.topic.stripNote)}</div>` : ''}
            ${it.topic.trap ? `<div class="ecga-trap-box mt-2"><div class="ecga-box-label"><i class="bi bi-exclamation-triangle-fill"></i> Exam Trap</div><p class="mb-0">${escapeHtml(it.topic.trap)}</p></div>` : ''}
            <div class="ecga-actions mt-3">
              <button type="button" class="btn btn-primary btn-sm" id="ecgaOffNext"><i class="bi bi-arrow-right me-1"></i>Next Offline Strip</button>
              <button type="button" class="btn btn-outline-primary btn-sm" data-act="teach" data-tid="${escapeHtml(it.topic.id)}"><i class="bi bi-mortarboard-fill me-1"></i>Teach me from zero</button>
              <button type="button" class="btn btn-outline-secondary btn-sm" data-open-atlas-id="${escapeHtml(it.topic.id)}"><i class="bi bi-journal-bookmark me-1"></i>Open in Atlas</button>
            </div>`
          : ''
      }`;
  }

  // AI Clinical Vignette Strip mode (with accurate AI-anchored teaching labels)
  const s = academy.ai;
  const it = s.item;
  const a = s.answered;
  const head = `${modeBar}
    <p class="small text-body-secondary">SmartMedicineLM writes a fresh USMLE clinical case, draws its exact 10-second strip on standard ECG paper, and accurately labels every key wave and interval to guide your reading.</p>
    <div class="ecg-topics">${AI_TOPICS.map((t) => `<button type="button" class="btn btn-sm ${s.focus === t ? 'btn-primary' : 'btn-outline-secondary'}" data-topic="${escapeHtml(t)}" ${s.busy ? 'disabled' : ''}>${escapeHtml(t)}</button>`).join('')}</div>
    <div class="d-flex flex-wrap gap-2 my-2"><input class="form-control form-control-sm flex-grow-1 min-w-0" id="ecgFocus" placeholder="Or type any rhythm or topic, e.g. torsades, Wellens, digoxin toxicity" value="${AI_TOPICS.includes(s.focus) ? '' : escapeHtml(s.focus)}">
      <button class="btn btn-primary btn-sm flex-shrink-0" id="ecgGo" ${s.busy ? 'disabled' : ''}>${s.busy ? '<span class="spinner-border spinner-border-sm me-1"></span>Writing…' : '<i class="bi bi-stars me-1"></i>New AI Case Strip'}</button></div>
    ${s.done ? `<div class="small text-body-secondary mb-2">${s.right}/${s.done} right this AI session</div>` : ''}`;

  if (!it) {
    return `${head}${s.busy ? skeleton('strip', 'Writing a clinical case and drawing its labeled strip…') : '<div class="empty-block"><i class="bi bi-activity"></i><p class="mb-0">Choose a topic above, or tap <b>New AI Case Strip</b>.</p></div>'}`;
  }

  const strip = renderStrip(it.strip, s.seed);
  const rate = ventricularRate(strip.beats);
  const lMode = s.labelMode || (a != null ? 'full' : 'guided');
  const ann = annotateWithAiLabels(strip, it.strip_labels || [], { mode: lMode });
  const primer = renderPrimer(a, it.foundations);
  const steps = it.walkthrough?.length
    ? `<h3 class="section-title mt-3">Read this strip step by step</h3><div class="ecg-steps">${it.walkthrough
        .map(
          (w, i) => `<div class="ecg-step"><div class="ecg-step-n">${i + 1}</div><div><div class="fw-semibold">${escapeHtml(w.step)}</div>
          ${w.how ? `<div class="small"><span class="ecg-k">How to check:</span> ${escapeHtml(w.how)}</div>` : ''}
          ${w.see ? `<div class="small"><span class="ecg-k">On this strip:</span> ${escapeHtml(w.see)}</div>` : ''}
          ${w.means ? `<div class="small"><span class="ecg-k">What it means:</span> ${escapeHtml(w.means)}</div>` : ''}</div></div>`,
        )
        .join('')}</div>`
    : it.reading?.length
      ? `<h3 class="section-title mt-3">Systematic reading</h3><ol class="ecg-read">${it.reading.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ol>`
      : '';

  return `${head}
    ${it.vignette ? `<p class="q-stem">${escapeHtml(it.vignette)}</p>` : ''}
    ${labelModeBar('data-ai-lmode', lMode, true)}
    <div class="ecg-wrap">${stripSvg(strip.samples, ann, { animate: lMode === 'full' && s.justAnswered })}</div>
    <div class="small text-body-secondary mt-1">${
      lMode === 'full'
        ? `<span class="d-md-none"><i class="bi bi-arrows"></i> Swipe along the strip to see every label. </span>AI teaching arrows point at the exact drawn waves; brackets underneath measure real intervals.${strip.beats.length ? ` Count the spikes: ${strip.beats.length} in 10 seconds × 6 ≈ ${strip.beats.length * 6}/min${rate ? ` (beat-to-beat ~${rate}/min)` : ''}.` : ''}`
        : lMode === 'guided'
          ? `<span class="d-md-none"><i class="bi bi-arrows"></i> Swipe along the strip to inspect every wave. </span>AI Guided Study labels mark real P, QRS, T, ST waves & exact box measurements to guide your eye without spoiling the answer (tap <b>Full AI Labels</b> anytime for full teaching cues).`
          : `One small box = 0.04 s and 0.1 mV; one large box = 0.20 s and 0.5 mV. Rate ≈ 300 ÷ large boxes between beats, or QRS complexes on this 10-second strip × 6.`
    }</div>
    ${a == null ? primer : ''}
    <p class="fw-semibold mt-3 mb-2">${escapeHtml(it.question)}</p>
    <div class="ecg-choices" role="radiogroup" aria-label="Interpretation">${it.choices
      .map((c, i) => {
        let cls = '';
        if (a != null) cls = i === it.correct ? 'correct' : i === a ? 'wrong' : 'dim';
        return `<button type="button" class="ecg-choice ${cls}" data-ecg="${i}" ${a != null ? 'disabled' : ''}>${escapeHtml(c)}</button>`;
      })
      .join('')}</div>
    <div id="ecgResult">${
      a != null
        ? `<div class="verdict ${a === it.correct ? 'ok' : 'bad'} mt-3"><i class="bi ${a === it.correct ? 'bi-check-circle-fill' : 'bi-x-circle-fill'}"></i><div><b>${a === it.correct ? 'Correct' : 'Not quite'}: ${escapeHtml(it.choices[it.correct])}</b>${a !== it.correct ? `<div class="small">You chose ${escapeHtml(it.choices[a])}.</div>` : ''}</div></div>
        ${primer}
        ${steps}
        ${it.mechanism ? `<div class="callout callout-concept"><div class="callout-title"><i class="bi bi-lightbulb"></i>Why it looks like this</div><p>${escapeHtml(it.mechanism)}</p></div>` : ''}
        ${it.lookalike ? `<div class="callout callout-differentiation"><div class="callout-title"><i class="bi bi-signpost-split"></i>The look-alike</div><p>${escapeHtml(it.lookalike)}</p></div>` : ''}
        ${it.management ? `<div class="callout callout-highyield"><div class="callout-title"><i class="bi bi-lightning-charge"></i>What to do</div><p>${escapeHtml(it.management)}</p></div>` : ''}
        ${it.synthesis ? `<div class="callout callout-synthesis hand"><div class="callout-title"><i class="bi bi-journal-text"></i>Bedside synthesis</div><p>${escapeHtml(it.synthesis)}</p></div>` : ''}
        ${it.recall?.length ? '<div id="ecgRecall"></div>' : ''}
        <button class="btn btn-primary btn-sm mt-1" id="ecgNext"><i class="bi bi-arrow-right me-1"></i>Next AI strip</button>`
        : ''
    }</div>`;
}

/* ==========================================================================
   Main Entry Export (preserves renderEcgPractice signature)
   ========================================================================== */
export function renderEcgPractice(host) {
  const masteredCount = academy.mastered.size;
  const pct = Math.round((masteredCount / ALL_TOPICS.length) * 100);

  const shellHead = `<div class="ecga-hero">
      <div>
        <div class="ecga-hero-kicker"><i class="bi bi-heart-pulse-fill"></i> ECG Mastery Academy · 21 Chapters · ${ALL_TOPICS.length} Micro-Topics</div>
        <div class="small text-body-secondary">Plain-English intuition first, exact box-by-box visual cues, interactive offline micro-labs, and live rhythm strips.</div>
      </div>
      <div class="ecga-prog-pill" title="Topics marked mastered in Atlas">
        <i class="bi bi-patch-check-fill"></i>
        <span>${masteredCount}/${ALL_TOPICS.length} mastered (${pct}%)</span>
      </div>
    </div>
    <div class="ecga-tabs" role="tablist" aria-label="ECG Mastery Academy views">
      <button type="button" role="tab" aria-selected="${academy.tab === 'atlas'}" class="ecga-tab${academy.tab === 'atlas' ? ' active' : ''}" data-ecga-tab="atlas"><i class="bi bi-journal-bookmark-fill"></i><span>Learn & Atlas (21 Ch)</span></button>
      <button type="button" role="tab" aria-selected="${academy.tab === 'lab'}" class="ecga-tab${academy.tab === 'lab' ? ' active' : ''}" data-ecga-tab="lab"><i class="bi bi-sliders2"></i><span>Interactive Micro-Lab</span></button>
      <button type="button" role="tab" aria-selected="${academy.tab === 'quiz'}" class="ecga-tab${academy.tab === 'quiz' ? ' active' : ''}" data-ecga-tab="quiz"><i class="bi bi-activity"></i><span>Strip Quiz (Offline + AI)</span></button>
    </div>`;

  let bodyHtml = '';
  if (academy.tab === 'atlas') bodyHtml = renderAtlasTab();
  else if (academy.tab === 'lab') bodyHtml = renderLabTab();
  else bodyHtml = renderQuizTab();

  host.innerHTML = `<div class="ecga-root">${shellHead}<div class="ecga-body">${bodyHtml}</div></div>`;

  // Render active recall markdown block if AI quiz is answered
  if (academy.tab === 'quiz' && academy.quizMode === 'ai' && academy.ai.answered != null && academy.ai.item?.recall?.length) {
    const block = academy.ai.item.recall.map((r) => `Q: ${r.q.replace(/\n/g, ' ')}\nA: ${r.a.replace(/\n/g, ' ')}`).join('\n');
    const recallHost = $('#ecgRecall', host);
    if (recallHost) {
      const answerConcept = academy.ai.item.answer || 'ECG interpretation';
      renderMessage(recallHost, '```recall\n' + block + '\n```', { final: true })
        .then(() => {
          recallHost.querySelector('[data-action="save-cards"]')?.addEventListener('click', async (e) => {
            const deck = e.currentTarget.closest('.fc-deck, .recall-box');
            if (!deck?._cards?.length) return;
            const n = await addCards(deck._cards, { concept: answerConcept, system: 'Cardiovascular', source: 'ecg' });
            markDeckAdded(deck, n);
            toast(`${n} card${n === 1 ? '' : 's'} added to your deck.`, 'success', 2000);
          });
        })
        .catch(() => {});
    }
  }
  academy.ai.justAnswered = false;
  academy.offline.justAnswered = false;

  wire(host);
}

/* ==========================================================================
   Event Wiring (Zero inline onclick / oninput attributes)
   ========================================================================== */
function wire(host) {
  // Top 3 academy tabs
  host.querySelectorAll('[data-ecga-tab]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.tab = b.dataset.ecgaTab;
      renderEcgPractice(host);
    }),
  );

  // Tab 1: Atlas search & filters
  const searchEl = host.querySelector('#ecgaSearch');
  if (searchEl) {
    searchEl.addEventListener('input', () => {
      const pos = searchEl.selectionStart;
      academy.query = searchEl.value;
      renderEcgPractice(host);
      const nextEl = host.querySelector('#ecgaSearch');
      if (nextEl) {
        nextEl.focus();
        try {
          nextEl.setSelectionRange(pos, pos);
        } catch {
          /* ignore */
        }
      }
    });
  }
  host.querySelector('#ecgaClearSearch')?.addEventListener('click', () => {
    academy.query = '';
    renderEcgPractice(host);
  });
  host.querySelectorAll('[data-tier]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.tier = b.dataset.tier;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-ch]').forEach((b) =>
    b.addEventListener('click', () => {
      const n = Number(b.dataset.ch);
      academy.openChapter = academy.openChapter === n ? 0 : n;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-open-topic]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.selectedTopicId = b.dataset.openTopic;
      const found = ALL_TOPICS.find((t) => t.id === academy.selectedTopicId);
      if (found) academy.openChapter = found.chapterNum;
      renderEcgPractice(host);
      // On narrow mobile screens, smoothly bring the study card into view
      if (window.innerWidth < 900) {
        host.querySelector('.ecga-atlas-detail')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }),
  );
  host.querySelector('#ecgaMasterToggle')?.addEventListener('click', (e) => {
    const tid = e.currentTarget.dataset.topicId;
    if (academy.mastered.has(tid)) academy.mastered.delete(tid);
    else academy.mastered.add(tid);
    saveMastered(academy.mastered);
    renderEcgPractice(host);
  });
  host.querySelector('#ecgaAtlasMarks')?.addEventListener('click', () => {
    academy.atlasMarks = !academy.atlasMarks;
    renderEcgPractice(host);
  });
  host.querySelector('#ecgaAtlasCompare')?.addEventListener('click', () => {
    academy.atlasCompareNormal = !academy.atlasCompareNormal;
    renderEcgPractice(host);
  });

  // Atlas & Quiz topic actions (Teach me from zero / Illustrated Note / Practice AI Strip)
  host.querySelectorAll('[data-act]').forEach((b) =>
    b.addEventListener('click', () => {
      const act = b.dataset.act;
      const t = ALL_TOPICS.find((x) => x.id === b.dataset.tid);
      if (!t) return;
      if (act === 'teach') {
        composeAndSend(
          `Teach me "${t.title}" on ECG from absolute zero: start with plain-English intuition before jargon, explain the exact box-by-box visual cues (${t.cue}), include an animated SVG diagram showing what the heart's electrical conduction is doing, and end with the #1 USMLE exam trap.`,
          { newChat: true },
        );
      } else if (act === 'note') {
        startBooklet({
          topic: `${t.title} — ECG Mastery`,
          total: 1,
          perBatch: 1,
          style: 'sketch',
          options: { illustrate: true, handwritten: true, spellOut: true, noTables: true, audit: true },
        });
      } else if (act === 'practice') {
        academy.tab = 'quiz';
        academy.quizMode = 'ai';
        academy.ai.focus = t.title;
        fetchAiCase(host);
      }
    }),
  );

  // Tab 2: Interactive Micro-Lab controls
  host.querySelectorAll('[data-lab]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.labView = b.dataset.lab;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-wave]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.waveId = b.dataset.wave;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-axis-preset]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.axisDeg = Number(b.dataset.axisPreset);
      renderEcgPractice(host);
    }),
  );
  host.querySelector('#ecgaAxisSlider')?.addEventListener('input', (e) => {
    academy.axisDeg = Number(e.target.value);
    const info = axisFromAngle(academy.axisDeg);
    const wheelSlot = host.querySelector('.ecga-axis-wheel-slot');
    if (wheelSlot) wheelSlot.innerHTML = axisWheelSvg(info);
    const readout = host.querySelector('.ecga-angle-readout');
    if (readout) readout.textContent = `Vector Angle: ${info.angle > 0 ? `+${info.angle}` : info.angle}°`;
    const infoCol = host.querySelector('.ecga-axis-info-col');
    if (infoCol) infoCol.innerHTML = renderAxisInfoCol(info);
    host.querySelectorAll('[data-axis-preset]').forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.axisPreset) === info.angle);
    });
  });
  host.querySelectorAll('[data-terr]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.territoryId = b.dataset.terr;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-lab-teach]').forEach((b) =>
    b.addEventListener('click', () => {
      const topic = b.dataset.labTeach;
      composeAndSend(
        `Teach me ${topic} from absolute zero: plain-English intuition first, exact ECG box measurements and lead angles, an animated SVG diagram, and the top USMLE exam pitfall.`,
        { newChat: true },
      );
    }),
  );

  // Tab 3: Quiz mode switch
  host.querySelectorAll('[data-qmode]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.quizMode = b.dataset.qmode;
      renderEcgPractice(host);
    }),
  );

  // Tab 3A: Offline Quiz controls
  host.querySelector('#ecgaOffHy')?.addEventListener('click', () => {
    academy.offline.hyOnly = !academy.offline.hyOnly;
    pickOfflineQuiz();
    renderEcgPractice(host);
  });
  host.querySelector('#ecgaOffNew')?.addEventListener('click', () => {
    pickOfflineQuiz();
    renderEcgPractice(host);
  });
  host.querySelector('#ecgaOffNext')?.addEventListener('click', () => {
    pickOfflineQuiz();
    renderEcgPractice(host);
  });
  host.querySelectorAll('[data-off-lmode]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.offline.labelMode = b.dataset.offLmode;
      academy.offline.justAnswered = false;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-off-choice]').forEach((b) =>
    b.addEventListener('click', () => {
      const oq = academy.offline;
      if (oq.answered != null || !oq.item) return;
      oq.answered = Number(b.dataset.offChoice);
      oq.justAnswered = true;
      oq.labelMode = 'full';
      oq.done++;
      const ok = oq.answered === oq.item.correct;
      if (ok) oq.right++;
      oq.recent = [...oq.recent, oq.item.topic.id].slice(-18);
      recordEvidence('ECG interpretation', { kind: 'question', correct: ok, confidence: 'unsure' }).catch(() => {});
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-open-atlas-id]').forEach((b) =>
    b.addEventListener('click', () => {
      const tid = b.dataset.openAtlasId;
      const found = ALL_TOPICS.find((t) => t.id === tid);
      if (found) {
        academy.selectedTopicId = tid;
        academy.openChapter = found.chapterNum;
        academy.tier = 'all';
        academy.query = '';
        academy.tab = 'atlas';
        renderEcgPractice(host);
      }
    }),
  );

  // Tab 3B: AI Quiz controls (preserved behavior + AI label mode switcher)
  host.querySelectorAll('[data-topic]').forEach((b) =>
    b.addEventListener('click', () => {
      if (academy.ai.busy) return;
      academy.ai.focus = b.dataset.topic;
      fetchAiCase(host);
    }),
  );
  const go = () => {
    if (academy.ai.busy) return;
    const el = host.querySelector('#ecgFocus');
    const typed = el ? el.value.trim() : '';
    if (typed) academy.ai.focus = typed;
    fetchAiCase(host);
  };
  host.querySelector('#ecgGo')?.addEventListener('click', go);
  host.querySelector('#ecgFocus')?.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  host.querySelector('#ecgNext')?.addEventListener('click', () => fetchAiCase(host));
  host.querySelectorAll('[data-ai-lmode]').forEach((b) =>
    b.addEventListener('click', () => {
      academy.ai.labelMode = b.dataset.aiLmode;
      academy.ai.justAnswered = false;
      renderEcgPractice(host);
    }),
  );
  host.querySelectorAll('[data-ecg]').forEach((b) =>
    b.addEventListener('click', () => {
      const it = academy.ai.item;
      if (!it) return;
      academy.ai.answered = Number(b.dataset.ecg);
      academy.ai.justAnswered = true;
      academy.ai.labelMode = 'full';
      academy.ai.done++;
      const ok = academy.ai.answered === it.correct;
      if (ok) academy.ai.right++;
      academy.ai.recent = [...academy.ai.recent, it.answer].slice(-20);
      recordEvidence('ECG interpretation', { kind: 'question', correct: ok, confidence: 'unsure' }).catch(() => {});
      renderEcgPractice(host);
    }),
  );
}
