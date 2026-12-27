/*
 * Practice → Visual Motion Lab ("Seeing Is Believing").
 * 100% offline, zero-AI-cost interactive animated medical SVG lab for high-yield
 * USMLE concepts that students struggle to abstract in their heads:
 *   1. Competitive Binding Assay (Antigen X vs. Y — Immunology / USMLE Classic)
 *   2. Myasthenia Gravis & Pyridostigmine (Neuromuscular Junction)
 *   3. Beta-Lactam Action, Beta-Lactamase & Clavulanate (Microbiology / Pharmacology)
 *   4. Cardiac Tamponade & Pulsus Paradoxus (Cardiology / Hemodynamics)
 *
 * Pure data + SVG generators work in Node without browser globals so unit tests
 * can validate every scene, mode, and step directly.
 */
import { $, $$, escapeHtml } from './ui.js';

/* ==========================================================================
   Scene 1: Competitive Binding Radioimmunoassay (Antigen X vs. Y)
   ========================================================================== */

/** Competitive Hill binding fraction (0..100%) of radiolabeled X* still bound. */
function boundFraction(mode, conc) {
  const c = Math.max(0, Math.min(100, Number(conc) || 0));
  if (mode === 'distinct') return 100;
  // Shared epitope: classic competitive displacement curve 100 / (1 + [Y] / IC50)
  return Math.round(100 / (1 + c / 20));
}

/**
 * An IgG antibody drawn as it really is: two heavy and two light chains folded into oval Ig domains
 * (VH, CH1 / VL, CL on each Fab arm; CH2, CH3 pairs on the Fc), a flexible hinge with disulfide
 * bonds, and antigen-binding sites at the Fab tips. Tips sit at (cx ± spread, tipY); the Fc ends at
 * baseY. tipY above baseY gives the usual upright Y; below it, the antibody points down.
 */
function iggSvg(cx, tipY, baseY, spread = 26, { heavy = '#3b4f9a', light = '#7fb4de', vHeavy = '#7a5cc8', vLight = '#c6b6fb', site = '#f5b82e' } = {}) {
  const dir = Math.sign(baseY - tipY) || 1; // +1: tips above the stem
  const total = Math.abs(baseY - tipY);
  const hingeY = baseY - dir * total * 0.5;
  const fcLen = Math.abs(baseY - hingeY);
  const w = Math.max(3.2, total * 0.05);
  const out = [];
  const oval = (x, y, angle, fill, rx, ry) =>
    `<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" transform="rotate(${angle.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)})" fill="${fill}" stroke="#1e1b2e" stroke-opacity=".55" stroke-width=".9"/>`;
  for (const s of [-1, 1]) {
    const tx = cx + s * spread;
    const vx = tx - cx;
    const vy = tipY - hingeY;
    const len = Math.hypot(vx, vy);
    const ux = vx / len, uy = vy / len;
    let nx = -uy, ny = ux; // perpendicular, turned toward the centre line for the heavy chain
    if (nx * s > 0) { nx = -nx; ny = -ny; }
    const angle = (Math.atan2(uy, ux) * 180) / Math.PI + 90;
    const ry = len * 0.22;
    for (const [t, hc, lc] of [[0.3, heavy, light], [0.74, vHeavy, vLight]]) {
      const bx = cx + vx * t, by = hingeY + vy * t;
      out.push(oval(bx + nx * w, by + ny * w, angle, hc, w, ry));
      out.push(oval(bx - nx * w, by - ny * w, angle, lc, w, ry));
    }
    // antigen-binding site: the CDR loops across the tip of VH and VL
    const ex = cx + vx * 0.98, ey = hingeY + vy * 0.98;
    out.push(`<path d="M${(ex + nx * w * 1.9).toFixed(1)} ${(ey + ny * w * 1.9).toFixed(1)} L${(ex - nx * w * 1.9).toFixed(1)} ${(ey - ny * w * 1.9).toFixed(1)}" stroke="${site}" stroke-width="${(w * 0.8).toFixed(1)}" stroke-linecap="round"/>`);
  }
  // hinge (flexible) with inter-heavy-chain disulfide bonds
  out.push(`<path d="M${cx - w} ${hingeY.toFixed(1)} v${(dir * fcLen * 0.14).toFixed(1)} M${cx + w} ${hingeY.toFixed(1)} v${(dir * fcLen * 0.14).toFixed(1)}" stroke="#1e1b2e" stroke-width="1.3"/>`);
  out.push(`<line x1="${cx - w}" y1="${(hingeY + dir * fcLen * 0.07).toFixed(1)}" x2="${cx + w}" y2="${(hingeY + dir * fcLen * 0.07).toFixed(1)}" stroke="#d97706" stroke-width="1.4"/>`);
  for (const t of [0.3, 0.74]) {
    const y = hingeY + dir * fcLen * t;
    out.push(oval(cx - w, y, 0, heavy, w, fcLen * 0.22));
    out.push(oval(cx + w, y, 0, heavy, w, fcLen * 0.22));
  }
  return out.join('');
}

function renderCompetitiveBindingSvg({ mode = 'distinct', step = 4, conc = 60, paused = false }) {
  const isShared = mode === 'shared';
  const c = Math.max(0, Math.min(100, Number(conc) || 0));
  const boundPct = step === 0 ? 0 : step === 1 ? 100 : boundFraction(mode, c);
  // 6 total Fab pockets (3 antibodies × 2 arms)
  const pockets = [
    { x: 96, y: 248, arm: 'L' },
    { x: 148, y: 248, arm: 'R' },
    { x: 221, y: 248, arm: 'L' },
    { x: 273, y: 248, arm: 'R' },
    { x: 346, y: 248, arm: 'L' },
    { x: 398, y: 248, arm: 'R' },
  ];
  const abCenters = [122, 247, 372];
  const xBoundCount = step === 0 ? 0 : step === 1 ? 6 : isShared ? Math.max(1, Math.round((boundPct / 100) * 6)) : 6;
  const yDisplacedCount = step >= 2 && isShared ? Math.min(6 - xBoundCount, c > 0 ? 6 - xBoundCount : 0) : 0;
  const showX = step >= 1;
  const showYInWell = step === 2 && c > 0;
  const showWash = step === 3;
  const showMeasure = step === 4;

  // Deterministic order of pockets displaced as [Y] rises
  const displaceOrder = [1, 4, 2, 5, 0, 3];
  const displacedSet = new Set(displaceOrder.slice(0, yDisplacedCount));

  // Build antibodies anchored to bottom plate
  const antibodiesSvg = abCenters.map((cx) => `
    <g class="mlab-ab">
      ${iggSvg(cx, 254, 342, 26)}
    </g>`).join('');

  // Bound Antigen X* (glowing amber wedge) or Bound Unlabeled Y (blue wedge in shared mode)
  const pocketOccupantsSvg = pockets.map((p, idx) => {
    if (!showX) return '';
    const isDisplaced = displacedSet.has(idx);
    if (!isDisplaced) {
      // Glowing radiolabeled Antigen X* snugly seated in V-notch
      const glowCls = showMeasure ? 'mlab-anim-glow' : '';
      return `
        <g class="${glowCls}" transform="translate(${p.x}, ${p.y})">
          <circle cx="0" cy="-4" r="14" fill="url(#mlab-cb-glow)" opacity="${showMeasure ? '0.95' : '0.65'}"/>
          <polygon points="0,8 -11,-11 11,-11" fill="url(#mlab-cb-x)" stroke="#9a5b04" stroke-width="1.4" stroke-linejoin="round"/>
          <text x="0" y="-2" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">X*</text>
        </g>`;
    }
    // In Shared Epitope mode, unlabeled Y wedge sits in the pocket while displaced X* floats away
    const floatingX = step === 2 || step === 3 ? `
      <g class="${step === 3 ? 'mlab-anim-wash' : 'mlab-anim-displace'}" transform="translate(${p.x + 12}, ${p.y - 68})">
        <circle cx="0" cy="-4" r="11" fill="url(#mlab-cb-glow)" opacity="0.5"/>
        <polygon points="0,7 -9,-9 9,-9" fill="url(#mlab-cb-x)" stroke="#9a5b04" stroke-width="1.2" opacity="0.88"/>
        <text x="0" y="-1" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">X*</text>
      </g>` : '';
    return `
      <g transform="translate(${p.x}, ${p.y})">
        <polygon points="0,8 -11,-11 11,-11" fill="url(#mlab-cb-y-shared)" stroke="#1b4e73" stroke-width="1.4" stroke-linejoin="round"/>
        <text x="0" y="-2" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">Y</text>
      </g>
      ${floatingX}`;
  }).join('');

  // Free-floating unlabeled Antigen Y molecules (bounce off in Distinct mode, wash away in Step 4)
  const freeYCoords = [
    { x: 96, y: 186, delay: '0s' },
    { x: 162, y: 156, delay: '0.35s' },
    { x: 221, y: 188, delay: '0.7s' },
    { x: 288, y: 150, delay: '0.2s' },
    { x: 346, y: 186, delay: '0.55s' },
    { x: 404, y: 160, delay: '0.85s' },
    { x: 132, y: 122, delay: '0.4s' },
    { x: 256, y: 118, delay: '0.65s' },
    { x: 374, y: 124, delay: '0.15s' },
  ];
  const freeYCount = c === 0 ? 0 : Math.min(freeYCoords.length, Math.max(2, Math.ceil((c / 100) * freeYCoords.length)));
  const freeYSvg = (showYInWell || (showWash && c > 0))
    ? freeYCoords.slice(0, freeYCount).map((pt) => {
        const cls = showWash ? 'mlab-anim-wash' : (isShared ? 'mlab-anim-drift' : 'mlab-anim-bounce');
        if (isShared) {
          return `
            <g class="${cls}" style="animation-delay:${pt.delay}">
              <g transform="translate(${pt.x}, ${pt.y})">
                <polygon points="0,8 -10,-9 10,-9" fill="url(#mlab-cb-y-shared)" stroke="#1b4e73" stroke-width="1.3"/>
                <text x="0" y="-1" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">Y</text>
              </g>
            </g>`;
        }
        return `
          <g class="${cls}" style="animation-delay:${pt.delay}">
            <g transform="translate(${pt.x}, ${pt.y})">
              <circle cx="0" cy="0" r="10.5" fill="url(#mlab-cb-y-distinct)" stroke="#0f6b5c" stroke-width="1.4"/>
              <text x="0" y="3.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">Y</text>
            </g>
          </g>`;
      }).join('')
    : '';

  // Wash stream overlay in Step 4
  const washOverlay = showWash ? `
    <g class="mlab-anim-flow-dash">
      <path d="M46 138 H446" stroke="#3b97d3" stroke-width="2.5" stroke-dasharray="10 8" opacity="0.7" marker-end="url(#mlab-cb-arrow)"/>
      <path d="M46 176 H446" stroke="#3b97d3" stroke-width="2.5" stroke-dasharray="10 8" opacity="0.7" marker-end="url(#mlab-cb-arrow)"/>
      <path d="M46 212 H446" stroke="#3b97d3" stroke-width="2" stroke-dasharray="8 8" opacity="0.55" marker-end="url(#mlab-cb-arrow)"/>
    </g>
    <rect x="136" y="84" width="222" height="24" rx="12" fill="var(--mlab-anchor-bg)" stroke="var(--mlab-anchor)" stroke-width="1"/>
    <text x="247" y="100" text-anchor="middle" font-size="11" font-weight="700" fill="var(--mlab-anchor)">Buffer wash removes all unbound molecules</text>` : '';

  // Gamma counter detector in Step 5
  const detectorOverlay = showMeasure ? `
    <g>
      <rect x="132" y="80" width="230" height="32" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-hema)" stroke-width="1.5"/>
      <text x="247" y="100" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--mlab-ink)">Gamma Counter: ${boundPct}% Radioactivity</text>
      <line x1="175" y1="112" x2="122" y2="224" stroke="#e59a1a" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.7"/>
      <line x1="247" y1="112" x2="247" y2="224" stroke="#e59a1a" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.7"/>
      <line x1="319" y1="112" x2="372" y2="224" stroke="#e59a1a" stroke-width="1.4" stroke-dasharray="4 4" opacity="0.7"/>
    </g>` : '';

  // Step 3 status pill inside top of well (clear of molecules)
  const step3Badge = showYInWell ? `
    <rect x="104" y="84" width="286" height="24" rx="12" fill="${isShared ? 'var(--mlab-eosin-bg)' : 'var(--mlab-green-bg)'}" stroke="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}" stroke-width="1"/>
    <text x="247" y="100" text-anchor="middle" font-size="11" font-weight="700" fill="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}">${isShared ? 'Same epitope shape → Y competes &amp; knocks X* off!' : 'Wrong shape for pocket → Y bounces off Anti-X!'}</text>` : '';

  // Right Panel: Synchronized Radioactivity vs [Antigen Y] Graph
  const gx0 = 546;
  const gx1 = 760;
  const gy0 = 266; // 0%
  const gy1 = 104; // 100%
  const mapX = (val) => gx0 + (val / 100) * (gx1 - gx0);
  const mapY = (pct) => gy0 - (pct / 100) * (gy0 - gy1);

  const flatPath = `M${mapX(0)} ${mapY(100)} L${mapX(100)} ${mapY(100)}`;
  const sharedPts = Array.from({ length: 21 }, (_, i) => {
    const xVal = i * 5;
    const yVal = boundFraction('shared', xVal);
    return `${i === 0 ? 'M' : 'L'}${mapX(xVal).toFixed(1)} ${mapY(yVal).toFixed(1)}`;
  }).join(' ');

  const dotX = mapX(c);
  const dotY = mapY(boundPct);
  const stepShortLabels = ['1. Coat Anti-X', '2. Add X*', '3. Add Y', '4. Wash', '5. Measure'];

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Competitive binding radioimmunoassay animation comparing distinct epitopes versus shared epitope">
    <defs>
      <linearGradient id="mlab-cb-well" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="var(--mlab-fluid-top)"/>
        <stop offset="100%" stop-color="var(--mlab-fluid-bot)"/>
      </linearGradient>
      <linearGradient id="mlab-cb-ab" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#7c6fd6"/>
        <stop offset="55%" stop-color="#5346a8"/>
        <stop offset="100%" stop-color="#372d78"/>
      </linearGradient>
      <linearGradient id="mlab-cb-x" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#ffd56b"/>
        <stop offset="55%" stop-color="#f09a1a"/>
        <stop offset="100%" stop-color="#c96f07"/>
      </linearGradient>
      <radialGradient id="mlab-cb-glow" cx="50%" cy="50%" r="50%">
        <stop offset="0%" stop-color="#ffcf54" stop-opacity="0.9"/>
        <stop offset="65%" stop-color="#f59e0b" stop-opacity="0.35"/>
        <stop offset="100%" stop-color="#f59e0b" stop-opacity="0"/>
      </radialGradient>
      <radialGradient id="mlab-cb-y-distinct" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#5ce1c9"/>
        <stop offset="60%" stop-color="#19a58d"/>
        <stop offset="100%" stop-color="#0f6b5c"/>
      </radialGradient>
      <linearGradient id="mlab-cb-y-shared" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#6cb8f0"/>
        <stop offset="55%" stop-color="#2f7cb8"/>
        <stop offset="100%" stop-color="#1b4e73"/>
      </linearGradient>
      <marker id="mlab-cb-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#3b97d3"/>
      </marker>
    </defs>

    <!-- Backdrop frame -->
    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Microplate Well -->
    <rect x="16" y="16" width="464" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Microplate Well (Anti-X Coated)</text>
    <rect x="336" y="25" width="128" height="24" rx="12" fill="var(--mlab-hema-bg)"/>
    <text x="400" y="41" text-anchor="middle" font-size="11" font-weight="700" fill="var(--mlab-hema)">${escapeHtml(stepShortLabels[step] || '5. Measure')}</text>

    <!-- Fluid well interior -->
    <path d="M36 72 L36 338 Q36 350 48 350 L446 350 Q458 350 458 338 L458 72"
          fill="url(#mlab-cb-well)" stroke="var(--mlab-well-border)" stroke-width="2.2"/>
    <!-- Polystyrene coated plate base -->
    <rect x="40" y="342" width="414" height="8" rx="4" fill="var(--mlab-plate)"/>

    <!-- Clean marginal callout for Anti-X Fab pocket (pinpoint dot r=3, no overlap) -->
    <line x1="94" y1="258" x2="54" y2="296" stroke="var(--mlab-muted)" stroke-width="1.2" stroke-dasharray="3 2"/>
    <circle cx="94" cy="258" r="3" fill="var(--mlab-hema)"/>
    <text x="44" y="311" font-size="10.5" font-weight="700" fill="var(--mlab-muted)">Anti-X</text>
    <text x="44" y="324" font-size="10.5" font-weight="600" fill="var(--mlab-muted)">Fab notch</text>

    ${antibodiesSvg}
    ${pocketOccupantsSvg}
    ${freeYSvg}
    ${step3Badge}
    ${washOverlay}
    ${detectorOverlay}

    <!-- Left Panel Bottom Legend (cleanly spaced, zero collisions) -->
    <g transform="translate(34, 374)">
      <rect x="0" y="0" width="426" height="34" rx="9" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
      ${iggSvg(17, 9, 28, 5)}
      <text x="32" y="21" font-size="11" font-weight="600" fill="var(--mlab-ink)">Anti-X IgG</text>

      <polygon points="146,24 139,11 153,11" fill="#f09a1a" stroke="#9a5b04" stroke-width="1"/>
      <text x="160" y="21" font-size="11" font-weight="600" fill="var(--mlab-ink)">Radiolabeled X*</text>

      ${isShared
        ? `<polygon points="292,24 285,11 299,11" fill="#2f7cb8" stroke="#1b4e73" stroke-width="1"/>`
        : `<circle cx="292" cy="17" r="6.5" fill="#19a58d" stroke="#0f6b5c" stroke-width="1"/>`}
      <text x="306" y="21" font-size="11" font-weight="600" fill="var(--mlab-ink)">Unlabeled Y (${isShared ? 'same fit' : 'no fit'})</text>
    </g>

    <!-- RIGHT PANEL: Synchronized Graph -->
    <rect x="494" y="16" width="290" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="512" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Radioactivity vs. [Y]</text>
    <rect x="512" y="52" width="254" height="24" rx="12" fill="${isShared ? 'var(--mlab-eosin-bg)' : 'var(--mlab-green-bg)'}"/>
    <text x="639" y="68" text-anchor="middle" font-size="11" font-weight="700" fill="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}">${isShared ? 'Shared Epitope → Falling Curve' : 'Distinct Epitopes → FLAT LINE'}</text>

    <!-- Grid lines & ticks -->
    <line x1="${gx0}" y1="${mapY(100)}" x2="${gx1}" y2="${mapY(100)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
    <line x1="${gx0}" y1="${mapY(50)}" x2="${gx1}" y2="${mapY(50)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
    <line x1="${gx0}" y1="${gy0}" x2="${gx1}" y2="${gy0}" stroke="var(--mlab-muted)" stroke-width="1.5"/>
    <line x1="${gx0}" y1="${gy0}" x2="${gx0}" y2="${gy1 - 12}" stroke="var(--mlab-muted)" stroke-width="1.5"/>

    <text x="${gx0 - 8}" y="${mapY(100) + 4}" text-anchor="end" font-size="10.5" fill="var(--mlab-muted)">100%</text>
    <text x="${gx0 - 8}" y="${mapY(50) + 4}" text-anchor="end" font-size="10.5" fill="var(--mlab-muted)">50%</text>
    <text x="${gx0 - 8}" y="${gy0 + 4}" text-anchor="end" font-size="10.5" fill="var(--mlab-muted)">0%</text>

    <text x="${mapX(0)}" y="${gy0 + 16}" text-anchor="middle" font-size="10.5" fill="var(--mlab-muted)">0×</text>
    <text x="${mapX(50)}" y="${gy0 + 16}" text-anchor="middle" font-size="10.5" fill="var(--mlab-muted)">50×</text>
    <text x="${mapX(100)}" y="${gy0 + 16}" text-anchor="middle" font-size="10.5" fill="var(--mlab-muted)">100×</text>
    <text x="${(gx0 + gx1) / 2}" y="${gy0 + 34}" text-anchor="middle" font-size="11" font-weight="700" fill="var(--mlab-ink)">Unlabeled [Antigen Y] Added</text>

    <!-- Ghost comparison curve -->
    <path d="${isShared ? flatPath : sharedPts}" fill="none" stroke="var(--mlab-muted)" stroke-width="1.6" stroke-dasharray="5 4" opacity="0.45"/>
    <text x="${gx1 - 4}" y="${isShared ? mapY(100) - 6 : mapY(17) + 14}" text-anchor="end" font-size="9.5" fill="var(--mlab-muted)">${isShared ? 'If distinct (flat)' : 'If shared (falls)'}</text>

    <!-- Active curve -->
    <path d="${isShared ? sharedPts : flatPath}" fill="none" stroke="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}" stroke-width="3.2" stroke-linecap="round"/>

    <!-- Current slider position cursor -->
    <line x1="${dotX.toFixed(1)}" y1="${gy0}" x2="${dotX.toFixed(1)}" y2="${dotY.toFixed(1)}" stroke="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}" stroke-width="1.3" stroke-dasharray="3 3"/>
    <circle cx="${dotX.toFixed(1)}" cy="${dotY.toFixed(1)}" r="5.5" fill="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}" stroke="var(--mlab-surface)" stroke-width="2"/>

    <!-- Live Readout Card inside right panel -->
    <rect x="512" y="316" width="254" height="92" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="526" y="338" font-size="11" font-weight="700" fill="var(--mlab-muted)">LIVE ASSAY READOUT</text>
    <text x="526" y="362" font-size="18" font-weight="800" fill="${isShared ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}">${boundPct}% bound X*</text>
    <text x="752" y="362" text-anchor="end" font-size="12" font-weight="700" fill="var(--mlab-ink)">[Y] = ${c}×</text>
    <text x="526" y="384" font-size="11" font-weight="600" fill="var(--mlab-ink)">${isShared ? 'Y displaces X* → Shared epitope' : 'Zero displacement → Distinct epitopes'}</text>
    <text x="526" y="399" font-size="10.5" fill="var(--mlab-muted)">${isShared ? 'Cross-reactivity confirmed' : 'No cross-reactivity with Anti-X'}</text>
  </svg>`;
}

/* ==========================================================================
   Scene 2: Myasthenia Gravis & Pyridostigmine (Neuromuscular Junction)
   ========================================================================== */

function renderMyastheniaSvg({ mode = 'mg', step = 3, paused = false }) {
  const isNormal = mode === 'normal';
  const isMg = mode === 'mg';
  const isTx = mode === 'pyridostigmine';

  // 5 postsynaptic nicotinic receptors
  const recXs = [154, 224, 294, 364, 434];
  // In MG and +Pyridostigmine, 3 receptors are blocked by Anti-AChR IgG (indices 0, 2, 4)
  const blockedSet = isNormal ? new Set() : new Set([0, 2, 4]);
  const openSet = step >= 2
    ? (isNormal ? new Set([0, 1, 2, 3, 4]) : isTx ? new Set([1, 3]) : new Set([1]))
    : new Set();

  // Vesicles inside motor nerve terminal
  const vesicles = [196, 260, 326, 390].map((vx, i) => `
    <g class="${step >= 0 ? 'mlab-anim-vesicle' : ''}" style="animation-delay:${(i * 0.28).toFixed(2)}s">
      <circle cx="${vx}" cy="${step === 0 ? 104 : 124}" r="14" fill="var(--mlab-surface)" stroke="#c77d18" stroke-width="1.8"/>
      <circle cx="${vx - 4}" cy="${step === 0 ? 102 : 122}" r="3.2" fill="#2e9d63"/>
      <circle cx="${vx + 4}" cy="${step === 0 ? 101 : 121}" r="3.2" fill="#2e9d63"/>
      <circle cx="${vx}" cy="${step === 0 ? 108 : 128}" r="3.2" fill="#2e9d63"/>
    </g>`).join('');

  // Released ACh molecules in synaptic cleft (tripled with Pyridostigmine!)
  const baseAch = [
    [164, 186], [220, 206], [286, 184], [358, 204], [428, 190],
    [192, 232], [298, 228], [364, 240],
  ];
  const extraAch = [
    [152, 214], [216, 178], [234, 242], [262, 212], [326, 196],
    [350, 226], [376, 180], [398, 224], [438, 218], [224, 256], [364, 256],
  ];
  const achPts = step >= 1 ? (isTx ? [...baseAch, ...extraAch] : baseAch) : [];
  const achSvg = achPts.map(([ax, ay], i) => `
    <g class="mlab-anim-ach" style="animation-delay:${((i % 5) * 0.22).toFixed(2)}s">
      <circle cx="${ax}" cy="${ay}" r="4.8" fill="url(#mlab-mg-ach)" stroke="#1b6e42" stroke-width="1"/>
    </g>`).join('');

  // AChE enzymes at edges of synaptic cleft + Pyridostigmine blocker caps
  const acheSvg = [120, 474].map((ex) => `
    <g transform="translate(${ex}, 212)">
      <circle cx="-6" cy="-6" r="7.5" fill="url(#mlab-mg-ache)" stroke="#9a6408" stroke-width="1"/>
      <circle cx="6" cy="-6" r="7.5" fill="url(#mlab-mg-ache)" stroke="#9a6408" stroke-width="1"/>
      <circle cx="-6" cy="6" r="7.5" fill="url(#mlab-mg-ache)" stroke="#9a6408" stroke-width="1"/>
      <circle cx="6" cy="6" r="7.5" fill="url(#mlab-mg-ache)" stroke="#9a6408" stroke-width="1"/>
      <path d="M0 -3 L${ex < 300 ? 12 : -12} 0 L0 3 Z" fill="#7a4b06"/>
      ${isTx ? `<path d="M${ex < 300 ? 5 : -5} -2.5 h${ex < 300 ? 9 : -9} v5 h${ex < 300 ? -9 : 9} Z" fill="#17948c" stroke="#0c5e59" stroke-width="1"/>` : ''}
    </g>`).join('');

  // Postsynaptic receptors + Anti-AChR IgG + Na+ influx
  const receptorsSvg = recXs.map((rx, idx) => {
    const blocked = blockedSet.has(idx);
    const open = openSet.has(idx);
    const fill = blocked ? 'url(#mlab-mg-rec-bad)' : open ? 'url(#mlab-mg-rec-ok)' : 'url(#mlab-mg-rec-idle)';
    const igg = blocked ? `
      <g class="mlab-anim-pulse">
        ${iggSvg(rx, 272, 214, 10, { heavy: '#a3264f', light: '#e88aa8', vHeavy: '#c2375f', vLight: '#f3b3c6' })}
      </g>` : '';
    const boundAch = open ? `
      <circle cx="${rx - 8}" cy="272" r="4.5" fill="#2e9d63" stroke="#145c36" stroke-width="1"/>
      <circle cx="${rx + 8}" cy="272" r="4.5" fill="#2e9d63" stroke="#145c36" stroke-width="1"/>` : '';
    const naInflux = open && step >= 3 ? `
      <g class="mlab-anim-flow-dash">
        <line x1="${rx}" y1="278" x2="${rx}" y2="338" stroke="#22a06b" stroke-width="${isTx ? '3.4' : '2.4'}" stroke-dasharray="6 4" marker-end="url(#mlab-mg-na)"/>
        <text x="${rx + 12}" y="330" font-size="9.5" font-weight="800" fill="var(--mlab-green)">Na⁺</text>
      </g>` : '';
    return `
      <g>
        <rect x="${rx - 15}" y="274" width="11" height="28" rx="4" fill="${fill}" stroke="var(--mlab-ink)" stroke-opacity="0.28" stroke-width="1"/>
        <rect x="${rx + 4}" y="274" width="11" height="28" rx="4" fill="${fill}" stroke="var(--mlab-ink)" stroke-opacity="0.28" stroke-width="1"/>
        ${igg}${boundAch}${naInflux}
      </g>`;
  }).join('');

  // Right Panel: Repetitive Nerve Stimulation (RNS) / Endplate Potential Trace
  const spikes = isNormal
    ? [122, 122, 121, 122, 121]
    : isMg
      ? [128, 148, 166, 178, 184] // progressive decrement below threshold (y=154)
      : [124, 128, 132, 134, 135]; // restored above threshold!
  const tracePath = spikes.map((peakY, i) => {
    const sx = 594 + i * 34;
    return `${i === 0 ? `M${sx - 12} 196` : ''} L${sx} 196 L${sx + 7} ${peakY} L${sx + 15} 196 L${sx + 24} 196`;
  }).join(' ');

  const statusTone = isNormal ? 'var(--mlab-green)' : isMg ? 'var(--mlab-eosin)' : 'var(--mlab-anchor)';
  const statusBg = isNormal ? 'var(--mlab-green-bg)' : isMg ? 'var(--mlab-eosin-bg)' : 'var(--mlab-anchor-bg)';
  const statusTitle = isNormal ? 'Normal NMJ Firing' : isMg ? 'Myasthenia Gravis (Blocked)' : '+ Pyridostigmine (Restored)';
  const cleftBadge = isNormal ? 'AChE clears excess ACh' : isMg ? 'IgG blocks AChR → weak Na⁺ influx' : 'Pyridostigmine blocks AChE → ACh floods cleft!';

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Myasthenia gravis and pyridostigmine animation at the neuromuscular junction">
    <defs>
      <linearGradient id="mlab-mg-nerve" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#f6d29f"/>
        <stop offset="55%" stop-color="#e7ad64"/>
        <stop offset="100%" stop-color="#c98537"/>
      </linearGradient>
      <linearGradient id="mlab-mg-muscle" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#e39ba9"/>
        <stop offset="55%" stop-color="#cc7286"/>
        <stop offset="100%" stop-color="#a85065"/>
      </linearGradient>
      <radialGradient id="mlab-mg-ach" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#7ef0ae"/>
        <stop offset="100%" stop-color="#229958"/>
      </radialGradient>
      <radialGradient id="mlab-mg-ache" cx="40%" cy="35%" r="65%">
        <stop offset="0%" stop-color="#f8d277"/>
        <stop offset="100%" stop-color="#c98916"/>
      </radialGradient>
      <linearGradient id="mlab-mg-rec-ok" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#48c78e"/>
        <stop offset="100%" stop-color="#1d7d52"/>
      </linearGradient>
      <linearGradient id="mlab-mg-rec-bad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#e0748e"/>
        <stop offset="100%" stop-color="#9e2a47"/>
      </linearGradient>
      <linearGradient id="mlab-mg-rec-idle" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#9aa2c2"/>
        <stop offset="100%" stop-color="#60698c"/>
      </linearGradient>
      <marker id="mlab-mg-na" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#22a06b"/>
      </marker>
    </defs>

    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Neuromuscular Junction -->
    <rect x="16" y="16" width="538" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Neuromuscular Junction</text>
    <rect x="336" y="25" width="202" height="24" rx="12" fill="${statusBg}"/>
    <text x="437" y="41" text-anchor="middle" font-size="11" font-weight="700" fill="${statusTone}">${escapeHtml(statusTitle)}</text>

    <!-- Presynaptic Motor Nerve Terminal -->
    <path d="M236 62 L352 62 C352 84 440 88 446 124 C450 148 424 156 294 156 C164 156 138 148 142 124 C148 88 236 84 236 62 Z"
          fill="url(#mlab-mg-nerve)" stroke="#9e621c" stroke-width="1.8"/>
    ${vesicles}

    <!-- Synaptic Cleft Region -->
    <rect x="96" y="162" width="440" height="114" rx="10" fill="var(--mlab-fluid-top)" opacity="0.55"/>
    <text x="316" y="177" text-anchor="middle" font-size="10.5" font-weight="700" fill="${statusTone}">${escapeHtml(cleftBadge)}</text>
    ${acheSvg}
    ${achSvg}

    <!-- Postsynaptic Skeletal Muscle Fiber -->
    <rect x="106" y="284" width="424" height="74" rx="14" fill="url(#mlab-mg-muscle)" stroke="#8a394c" stroke-width="1.8"/>
    <line x1="122" y1="312" x2="514" y2="312" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2" stroke-dasharray="14 8"/>
    <line x1="122" y1="336" x2="514" y2="336" stroke="#ffffff" stroke-opacity="0.18" stroke-width="2" stroke-dasharray="14 8"/>
    ${receptorsSvg}

    <!-- Left Margin Anatomical Callouts (clear column x: 26..96, tiny r=3 pinpoint dots) -->
    <line x1="158" y1="114" x2="96" y2="96" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="158" cy="114" r="3" fill="#9e621c"/>
    <text x="28" y="92" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Motor Nerve</text>
    <text x="28" y="105" font-size="10" fill="var(--mlab-muted)">ACh vesicles</text>

    <line x1="120" y1="212" x2="96" y2="202" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="120" cy="212" r="3" fill="#b7790d"/>
    <text x="28" y="198" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">AChE</text>
    <text x="28" y="211" font-size="10" fill="var(--mlab-muted)">${isTx ? 'Blocked!' : 'Clears ACh'}</text>

    <line x1="138" y1="316" x2="96" y2="316" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="138" cy="316" r="3" fill="#8a394c"/>
    <text x="28" y="312" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Muscle</text>
    <text x="28" y="325" font-size="10" fill="var(--mlab-muted)">nAChR wall</text>

    <!-- Bottom Legend Strip -->
    <g transform="translate(30, 374)">
      <rect x="0" y="0" width="510" height="34" rx="9" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
      <circle cx="18" cy="17" r="5" fill="#229958"/>
      <text x="29" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">ACh</text>

      <rect x="74" y="11" width="12" height="12" rx="3" fill="#48c78e"/>
      <text x="92" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">nAChR</text>

      ${iggSvg(163, 9, 28, 5, { heavy: '#a3264f', light: '#e88aa8', vHeavy: '#c2375f', vLight: '#f3b3c6' })}
      <text x="176" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Anti-AChR IgG</text>

      <rect x="294" y="12" width="12" height="10" rx="3" fill="#17948c"/>
      <text x="312" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Pyridostigmine (AChE-i)</text>
    </g>

    <!-- RIGHT PANEL: Muscle Firing & Repetitive Stimulation -->
    <rect x="568" y="16" width="216" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="584" y="42" font-size="13.5" font-weight="800" fill="var(--mlab-ink)">Muscle Firing (RNS)</text>
    <text x="584" y="59" font-size="10.5" fill="var(--mlab-muted)">5 rapid nerve impulses</text>

    <!-- Oscilloscope box -->
    <rect x="582" y="76" width="188" height="146" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <!-- Threshold dashed line -->
    <line x1="590" y1="154" x2="762" y2="154" stroke="var(--mlab-amber)" stroke-width="1.4" stroke-dasharray="4 3"/>
    <text x="760" y="148" text-anchor="end" font-size="9.5" font-weight="700" fill="var(--mlab-amber)">Firing threshold</text>
    <path d="${tracePath}" fill="none" stroke="${statusTone}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="676" y="213" text-anchor="middle" font-size="10" font-weight="700" fill="${statusTone}">${isNormal ? 'Consistent full contractions' : isMg ? 'Decremental drop → Fatigue!' : 'Back above threshold!'}</text>

    <!-- Clinical Metrics Card -->
    <rect x="582" y="236" width="188" height="172" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="594" y="258" font-size="10.5" font-weight="800" fill="var(--mlab-muted)">SYNAPTIC READOUT</text>

    <text x="594" y="282" font-size="10.5" fill="var(--mlab-muted)">Cleft ACh level</text>
    <text x="594" y="298" font-size="13" font-weight="800" fill="${isTx ? 'var(--mlab-anchor)' : 'var(--mlab-ink)'}">${isTx ? '↑↑ Flooded (3×)' : 'Normal'}</text>

    <text x="594" y="324" font-size="10.5" fill="var(--mlab-muted)">Open nAChRs</text>
    <text x="594" y="340" font-size="13" font-weight="800" fill="${statusTone}">${isNormal ? '5 / 5 (100%)' : isMg ? '1 / 5 (Too few)' : '2 / 5 (Saturated!)'}</text>

    <text x="594" y="366" font-size="10.5" fill="var(--mlab-muted)">Patient symptom</text>
    <text x="594" y="382" font-size="12" font-weight="700" fill="var(--mlab-ink)">${isNormal ? 'Sustained strength' : isMg ? 'Ptosis &amp; fatigable' : 'Strength restored'}</text>
    <text x="594" y="397" font-size="10.5" fill="var(--mlab-muted)">${isNormal ? 'Normal safety margin' : isMg ? 'Worsens by evening' : 'Outcompetes IgG block'}</text>
  </svg>`;
}

/* ==========================================================================
   Scene 3: Beta-Lactam Action, Beta-Lactamase & Clavulanate
   ========================================================================== */

function renderBetaLactamSvg({ mode = 'clavulanate', step = 3, paused = false }) {
  const isIntact = mode === 'intact';
  const isPen = mode === 'penicillin';
  const isRes = mode === 'resistant';
  const isClav = mode === 'clavulanate';
  const isLysis = (isPen || isClav) && step >= 2;

  const pbpXs = [152, 246, 340, 434];
  const wallIntegrity = isLysis ? (step >= 3 ? 16 : 42) : isRes ? 94 : 100;

  // Peptidoglycan horizontal glycan rows + vertical peptide cross-links
  const brickRows = [148, 190];
  const wallSvg = brickRows.map((ry, rIdx) => {
    const bricks = [118, 168, 218, 268, 318, 368, 418, 468];
    return bricks.map((bx, bIdx) => {
      // Create visible rupture gaps in the middle when PBPs are inhibited!
      const ruptured = isLysis && (bIdx === 2 || bIdx === 5);
      const shiftY = ruptured ? (rIdx === 0 ? -10 : 8) : 0;
      const rot = ruptured ? (bIdx === 2 ? -14 : 14) : 0;
      const color = (bIdx + rIdx) % 2 === 0 ? '#7892b8' : '#587199';
      return `<rect x="${bx}" y="${ry + shiftY}" width="42" height="18" rx="5" fill="${color}" stroke="#394d6b" stroke-width="1.2"
                    transform="${rot ? `rotate(${rot} ${bx + 21} ${ry + 9})` : ''}" class="${ruptured && step >= 3 ? 'mlab-anim-lysis' : ''}"/>`;
    }).join('');
  }).join('');

  // Cross-links connecting the two peptidoglycan strands
  const crossLinksSvg = pbpXs.map((px) => {
    if (isLysis) {
      return `
        <line x1="${px}" y1="166" x2="${px}" y2="176" stroke="#c83760" stroke-width="2.4" stroke-dasharray="3 3"/>
        <text x="${px}" y="185" text-anchor="middle" font-size="11" font-weight="800" fill="var(--mlab-eosin)">✕</text>`;
    }
    return `
      <line x1="${px}" y1="166" x2="${px}" y2="190" stroke="#28a06b" stroke-width="3.2" stroke-linecap="round"/>
      <circle cx="${px}" cy="178" r="3.5" fill="#46c98e"/>`;
  }).join('');

  // PBPs (Transpeptidases) embedded in cytoplasmic membrane
  const pbpsSvg = pbpXs.map((px) => {
    const blocked = (isPen || isClav) && step >= 1;
    return `
      <g>
        <path d="M${px - 18} 266 C${px - 18} 236 ${px + 18} 236 ${px + 18} 266 Z"
              fill="${blocked ? 'url(#mlab-bl-pbp-hit)' : 'url(#mlab-bl-pbp)'}" stroke="#3e3380" stroke-width="1.5"/>
        <text x="${px}" y="259" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ffffff">PBP</text>
        ${blocked ? `
          <g class="mlab-anim-bind">
            <rect x="${px - 14}" y="220" width="28" height="17" rx="4" fill="url(#mlab-bl-pen)" stroke="#4c2c85" stroke-width="1.4"/>
            <text x="${px}" y="232" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">PEN</text>
          </g>` : ''}
      </g>`;
  }).join('');

  // Periplasmic Beta-Lactamase enzymes (in Resistant & +Clavulanate modes)
  const blaseXs = [194, 386];
  const blaseSvg = (isRes || isClav) ? blaseXs.map((ex) => `
    <g transform="translate(${ex}, 110)">
      <path d="M-16 -12 A17 17 0 1 1 -16 12 L-2 0 Z" fill="url(#mlab-bl-enz)" stroke="#9e620b" stroke-width="1.5"/>
      <text x="5" y="3" text-anchor="middle" font-size="8" font-weight="800" fill="#4a2e04">β-L</text>
      ${isClav ? `
        <g class="mlab-anim-bind">
          <rect x="-24" y="-8" width="22" height="16" rx="4" fill="url(#mlab-bl-clav)" stroke="#0c5e59" stroke-width="1.4"/>
          <text x="-13" y="3" text-anchor="middle" font-size="8" font-weight="800" fill="#ffffff">CLV</text>
        </g>` : ''}
    </g>`).join('') : '';

  // Cleaved Penicillin fragments in Resistant mode
  const cleavedSvg = isRes && step >= 1 ? [194, 386].map((ex) => `
    <g class="mlab-anim-cleave">
      <path d="M${ex - 36} 86 L${ex - 20} 82 L${ex - 24} 96 Z" fill="#9a83d6" opacity="0.75"/>
      <path d="M${ex - 16} 76 L${ex - 2} 84 L${ex - 12} 92 Z" fill="#9a83d6" opacity="0.75"/>
      <text x="${ex - 22}" y="74" text-anchor="middle" font-size="9" font-weight="700" fill="var(--mlab-amber)">Ring cleaved!</text>
    </g>`).join('') : '';

  // Incoming Penicillin in Step 0
  const incomingPenSvg = (isPen || isClav) && step === 0 ? [152, 340].map((px) => `
    <g class="mlab-anim-ach">
      <rect x="${px - 15}" y="82" width="30" height="18" rx="4" fill="url(#mlab-bl-pen)" stroke="#4c2c85" stroke-width="1.3"/>
      <text x="${px}" y="94" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">PEN</text>
    </g>`).join('') : '';

  // Osmotic lysis arrows bursting outward in Step 3
  const lysisArrows = isLysis && step >= 3 ? `
    <g class="mlab-anim-pulse">
      <path d="M238 308 L238 178" stroke="#2d8bd6" stroke-width="3" stroke-dasharray="6 4" marker-end="url(#mlab-bl-h2o)"/>
      <path d="M388 308 L388 178" stroke="#2d8bd6" stroke-width="3" stroke-dasharray="6 4" marker-end="url(#mlab-bl-h2o)"/>
      <rect x="192" y="302" width="216" height="24" rx="12" fill="var(--mlab-eosin-bg)" stroke="var(--mlab-eosin)" stroke-width="1.2"/>
      <text x="300" y="318" text-anchor="middle" font-size="11" font-weight="800" fill="var(--mlab-eosin)">Osmotic Burst → Bacterial Lysis!</text>
    </g>` : `
    <text x="314" y="318" text-anchor="middle" font-size="11" font-weight="700" fill="var(--mlab-muted)">${isRes ? 'Intact wall resists osmotic pressure → Bacteria survives' : 'Cross-linked peptidoglycan protects cell from bursting'}</text>`;

  const toneColor = isLysis ? 'var(--mlab-green)' : isRes ? 'var(--mlab-eosin)' : 'var(--mlab-anchor)';
  const toneBg = isLysis ? 'var(--mlab-green-bg)' : isRes ? 'var(--mlab-eosin-bg)' : 'var(--mlab-anchor-bg)';
  const modePill = isIntact ? 'Intact Peptidoglycan' : isPen ? 'Penicillin → Lysis' : isRes ? 'β-Lactamase Resistance' : '+ Clavulanate → Lysis!';

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Beta-lactam mechanism, beta-lactamase resistance, and clavulanate suicide inhibition animation">
    <defs>
      <linearGradient id="mlab-bl-pbp" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#6f63c7"/>
        <stop offset="100%" stop-color="#443996"/>
      </linearGradient>
      <linearGradient id="mlab-bl-pbp-hit" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#d65c7e"/>
        <stop offset="100%" stop-color="#962545"/>
      </linearGradient>
      <linearGradient id="mlab-bl-pen" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#9c7df2"/>
        <stop offset="100%" stop-color="#5d3db8"/>
      </linearGradient>
      <linearGradient id="mlab-bl-enz" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#f7c85c"/>
        <stop offset="100%" stop-color="#c97f10"/>
      </linearGradient>
      <linearGradient id="mlab-bl-clav" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#3cd1c1"/>
        <stop offset="100%" stop-color="#148077"/>
      </linearGradient>
      <marker id="mlab-bl-h2o" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#2d8bd6"/>
      </marker>
    </defs>

    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Bacterial Cell Wall Cross-Section -->
    <rect x="16" y="16" width="538" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Bacterial Cell Wall &amp; PBP Cross-Linking</text>
    <rect x="346" y="25" width="192" height="24" rx="12" fill="${toneBg}"/>
    <text x="442" y="41" text-anchor="middle" font-size="11" font-weight="700" fill="${toneColor}">${escapeHtml(modePill)}</text>

    <!-- Periplasmic space -->
    <rect x="108" y="64" width="424" height="72" rx="10" fill="var(--mlab-fluid-top)" opacity="0.55"/>
    ${blaseSvg}
    ${cleavedSvg}
    ${incomingPenSvg}

    <!-- Peptidoglycan lattice -->
    ${wallSvg}
    ${crossLinksSvg}

    <!-- Cytoplasmic membrane & cytoplasm -->
    <rect x="108" y="264" width="424" height="12" rx="6" fill="#d9a86c" stroke="#9e6d32" stroke-width="1.2"/>
    <rect x="108" y="276" width="424" height="78" rx="12" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    ${pbpsSvg}
    ${lysisArrows}

    <!-- Clean Left Margin Labels (x: 26..102, pinpoint dots r=3) -->
    <line x1="112" y1="98" x2="96" y2="98" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="112" cy="98" r="3" fill="var(--mlab-anchor)"/>
    <text x="26" y="94" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Periplasm</text>
    <text x="26" y="107" font-size="10" fill="var(--mlab-muted)">Drug entry</text>

    <line x1="118" y1="176" x2="96" y2="176" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="118" cy="176" r="3" fill="#587199"/>
    <text x="26" y="172" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Cell Wall</text>
    <text x="26" y="185" font-size="10" fill="var(--mlab-muted)">NAM-NAG</text>

    <line x1="136" y1="256" x2="96" y2="256" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="136" cy="256" r="3" fill="#5346a8"/>
    <text x="26" y="252" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">PBP</text>
    <text x="26" y="265" font-size="10" fill="var(--mlab-muted)">Wall builder</text>

    <!-- Bottom Legend -->
    <g transform="translate(30, 374)">
      <rect x="0" y="0" width="510" height="34" rx="9" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
      <rect x="14" y="11" width="16" height="12" rx="3" fill="#6f63c7"/>
      <text x="36" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">PBP</text>

      <rect x="82" y="11" width="18" height="12" rx="3" fill="#8261df"/>
      <text x="106" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Penicillin</text>

      <circle cx="192" cy="17" r="6" fill="#e5a324"/>
      <text x="204" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">β-Lactamase</text>

      <rect x="306" y="11" width="18" height="12" rx="3" fill="#1ca397"/>
      <text x="330" y="21" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Clavulanate (Suicide Blocker)</text>
    </g>

    <!-- RIGHT PANEL: Wall Integrity & Ring Status -->
    <rect x="568" y="16" width="216" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="584" y="42" font-size="13.5" font-weight="800" fill="var(--mlab-ink)">Wall &amp; Drug Status</text>

    <!-- Beta-lactam ring visual -->
    <rect x="582" y="60" width="188" height="126" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="676" y="80" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--mlab-muted)">4-MEMBERED β-LACTAM RING</text>
    ${isRes ? `
      <!-- Broken ring -->
      <path d="M648 102 L696 102 L696 144 M648 102 L648 136" fill="none" stroke="var(--mlab-eosin)" stroke-width="3.2" stroke-linecap="round"/>
      <line x1="658" y1="144" x2="684" y2="128" stroke="var(--mlab-eosin)" stroke-width="2" stroke-dasharray="3 3"/>
      <text x="676" y="170" text-anchor="middle" font-size="11" font-weight="800" fill="var(--mlab-eosin)">Hydrolyzed (Inactive!)</text>` : `
      <!-- Intact ring -->
      <rect x="652" y="98" width="48" height="44" rx="4" fill="var(--mlab-hema-bg)" stroke="${isIntact ? 'var(--mlab-muted)' : 'var(--mlab-hema)'}" stroke-width="3"/>
      <text x="676" y="124" text-anchor="middle" font-size="11" font-weight="800" fill="var(--mlab-hema)">${isIntact ? 'No drug' : 'INTACT'}</text>
      <text x="676" y="170" text-anchor="middle" font-size="11" font-weight="700" fill="${isIntact ? 'var(--mlab-muted)' : 'var(--mlab-green)'}">${isIntact ? 'Baseline synthesis' : isClav ? 'Protected by Clavulanate!' : 'Binds PBP active site'}</text>`}

    <!-- Wall integrity bar -->
    <rect x="582" y="202" width="188" height="206" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="594" y="224" font-size="10.5" font-weight="800" fill="var(--mlab-muted)">PEPTIDOGLYCAN STRENGTH</text>
    <rect x="594" y="238" width="164" height="12" rx="6" fill="var(--mlab-rule)"/>
    <rect x="594" y="238" width="${Math.round((wallIntegrity / 100) * 164)}" height="12" rx="6" fill="${isLysis ? 'var(--mlab-eosin)' : 'var(--mlab-green)'}"/>
    <text x="594" y="272" font-size="17" font-weight="800" fill="${isLysis ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">${wallIntegrity}% intact</text>

    <text x="594" y="302" font-size="10.5" fill="var(--mlab-muted)">β-Lactamase</text>
    <text x="594" y="318" font-size="12.5" font-weight="700" fill="${isClav ? 'var(--mlab-anchor)' : isRes ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">${isClav ? 'Neutralized by CLV' : isRes ? 'Active (Destroying drug)' : 'Absent'}</text>

    <text x="594" y="348" font-size="10.5" fill="var(--mlab-muted)">Outcome</text>
    <text x="594" y="365" font-size="13" font-weight="800" fill="${isLysis ? 'var(--mlab-green)' : 'var(--mlab-eosin)'}">${isLysis ? 'Bactericidal Lysis!' : 'Bacteria Survives'}</text>
    <text x="594" y="383" font-size="10.5" fill="var(--mlab-muted)">${isClav ? 'Augmentin synergy' : isPen ? 'Osmotic wall rupture' : isRes ? 'Needs β-lactamase-i' : 'Normal growth'}</text>
  </svg>`;
}

/* ==========================================================================
   Scene 4: Cardiac Tamponade & Pulsus Paradoxus (Cardiology / Hemodynamics)
   ========================================================================== */

function renderCardiacTamponadeSvg({ mode = 'inspiration', step = 3, paused = false }) {
  const isInsp = mode === 'inspiration';
  const isExp = mode === 'expiration';
  const isNormal = mode === 'normal';
  const hasFluid = !isNormal;
  const septShift = isInsp && step >= 2;
  const highVenous = (isInsp || isNormal) && step >= 1;

  // Septum path: bows dramatically LEFTWARD (viewer's right, into LV) during Tamponade Inspiration!
  const septumPath = septShift
    ? 'M286 198 Q336 254 294 316' // bows sharply into LV!
    : 'M286 198 Q282 254 286 316'; // neutral

  // LV cavity width narrows visibly when septum bows rightward on screen (anatomical left)
  const lvPath = septShift
    ? 'M292 204 C338 250 326 286 296 312 C348 318 378 290 378 252 C378 214 342 198 292 204 Z'
    : 'M290 202 C284 252 284 286 290 314 C350 320 382 292 382 254 C382 214 344 196 290 202 Z';

  // RV expands outward in Normal inspiration, but CANNOT expand outward in Tamponade!
  const rvLeftX = isNormal && step >= 1 ? 156 : 186;
  const rvPath = septShift
    ? `M282 204 Q326 254 288 312 C226 316 ${rvLeftX} 292 ${rvLeftX} 252 C${rvLeftX} 214 228 198 282 204 Z`
    : `M282 204 Q278 254 282 312 C226 316 ${rvLeftX} 292 ${rvLeftX} 252 C${rvLeftX} 214 228 198 282 204 Z`;

  // Pericardial fluid pressure arrows pushing inward on the ventricles
  const pressureArrows = hasFluid ? `
    <g class="mlab-anim-pulse" stroke="#c78312" stroke-width="2" fill="none">
      <line x1="138" y1="246" x2="168" y2="246" marker-end="url(#mlab-ct-press)"/>
      <line x1="432" y1="246" x2="402" y2="246" marker-end="url(#mlab-ct-press)"/>
      <line x1="286" y1="364" x2="286" y2="338" marker-end="url(#mlab-ct-press)"/>
    </g>` : '';

  // Venous return arrows into RA -> RV
  const venousArrows = `
    <g class="mlab-anim-flow-dash">
      <path d="M150 96 C176 112 202 128 218 154" fill="none" stroke="#2d7cc2" stroke-width="${highVenous ? '4' : '2.2'}" stroke-dasharray="7 4" marker-end="url(#mlab-ct-ven)"/>
      <path d="M222 184 L222 224" fill="none" stroke="#2d7cc2" stroke-width="${highVenous ? '3.5' : '2'}" stroke-dasharray="5 4" marker-end="url(#mlab-ct-ven)"/>
    </g>`;

  // Septal shift arrow inside RV pushing septum into LV
  const shiftArrow = septShift ? `
    <g class="mlab-anim-septum">
      <line x1="256" y1="258" x2="314" y2="258" stroke="#c83760" stroke-width="3" marker-end="url(#mlab-ct-shift)"/>
    </g>` : '';

  // Right Panel: Arterial BP Waveform (Expiration vs Inspiration)
  // Y mapping: 130 mmHg -> y=90, 70 mmHg -> y=200
  const bpY = (mmhg) => 200 - ((mmhg - 70) / 60) * 110;
  const sbpVal = isNormal ? 116 : isExp ? 108 : 86;
  const deltaSbp = isNormal ? 4 : isExp ? 0 : 22;
  const wavePath = isNormal
    ? `M564 176 L582 ${bpY(120)} L596 172 L614 ${bpY(119)} L628 174 L646 ${bpY(116)} L660 175 L678 ${bpY(116)} L692 175 L710 ${bpY(119)} L724 174 L742 ${bpY(120)} L760 176`
    : `M564 178 L582 ${bpY(108)} L596 176 L614 ${bpY(107)} L628 178 L646 ${bpY(88)} L660 182 L678 ${bpY(86)} L692 182 L710 ${bpY(104)} L724 177 L742 ${bpY(108)} L760 178`;

  const inspHighlightX = isInsp ? 634 : isExp ? 568 : 634;
  const inspHighlightW = isInsp ? 68 : isExp ? 62 : 68;
  const badgeColor = isInsp ? 'var(--mlab-eosin)' : isExp ? 'var(--mlab-amber)' : 'var(--mlab-green)';
  const badgeBg = isInsp ? 'var(--mlab-eosin-bg)' : isExp ? 'var(--mlab-amber-bg)' : 'var(--mlab-green-bg)';
  const badgeText = isInsp ? 'Inspiration → Pulsus Paradoxus!' : isExp ? 'Expiration → Baseline Squeeze' : 'Normal Inspiration (No Fluid)';

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Cardiac tamponade and pulsus paradoxus animation showing leftward septal bowing during inspiration">
    <defs>
      <radialGradient id="mlab-ct-fluid" cx="50%" cy="50%" r="55%">
        <stop offset="55%" stop-color="#f7cf6a" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#d98b18" stop-opacity="0.58"/>
      </radialGradient>
      <linearGradient id="mlab-ct-rv" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#5ea6e0"/>
        <stop offset="100%" stop-color="#2c6da8"/>
      </linearGradient>
      <linearGradient id="mlab-ct-lv" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#df6b82"/>
        <stop offset="100%" stop-color="#a1324c"/>
      </linearGradient>
      <marker id="mlab-ct-press" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#c78312"/>
      </marker>
      <marker id="mlab-ct-ven" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#2d7cc2"/>
      </marker>
      <marker id="mlab-ct-shift" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#c83760"/>
      </marker>
    </defs>

    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Heart & Pericardial Sac -->
    <rect x="16" y="16" width="518" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">4-Chamber Heart &amp; Pericardial Sac</text>
    <rect x="304" y="25" width="216" height="24" rx="12" fill="${badgeBg}"/>
    <text x="412" y="41" text-anchor="middle" font-size="10.5" font-weight="700" fill="${badgeColor}">${escapeHtml(badgeText)}</text>

    <!-- Outer Pericardial Sac -->
    <ellipse cx="284" cy="236" rx="158" ry="136"
             fill="${hasFluid ? 'url(#mlab-ct-fluid)' : 'var(--mlab-fluid-top)'}"
             stroke="${hasFluid ? '#c78312' : 'var(--mlab-rule)'}" stroke-width="${hasFluid ? '3' : '2'}"
             stroke-dasharray="${hasFluid ? 'none' : '6 4'}"/>

    <!-- Myocardial outer silhouette -->
    <g class="mlab-anim-beat">
      <path d="M214 134 C162 152 160 288 214 324 C256 350 326 350 364 322 C412 288 408 156 354 134 C318 120 250 120 214 134 Z"
            fill="var(--mlab-myo)" stroke="var(--mlab-myo-stroke)" stroke-width="2.2"/>

      <!-- Right Atrium (RA) & Left Atrium (LA) -->
      <ellipse cx="234" cy="166" rx="40" ry="26" fill="url(#mlab-ct-rv)" opacity="0.92"/>
      <ellipse cx="334" cy="166" rx="38" ry="25" fill="url(#mlab-ct-lv)" opacity="0.92"/>
      <text x="234" y="170" text-anchor="middle" font-size="11.5" font-weight="800" fill="#ffffff">RA</text>
      <text x="334" y="170" text-anchor="middle" font-size="11.5" font-weight="800" fill="#ffffff">LA</text>

      <!-- Right Ventricle (RV) & Left Ventricle (LV) -->
      <path d="${rvPath}" fill="url(#mlab-ct-rv)"/>
      <path d="${lvPath}" fill="url(#mlab-ct-lv)"/>

      <!-- Interventricular Septum -->
      <path d="${septumPath}" fill="none" stroke="var(--mlab-myo-stroke)" stroke-width="7" stroke-linecap="round"/>

      <!-- Crisp chamber codes centered in open lumen -->
      <text x="${isNormal ? 220 : 230}" y="264" text-anchor="middle" font-size="13" font-weight="800" fill="#ffffff">RV</text>
      <text x="${septShift ? 348 : 336}" y="264" text-anchor="middle" font-size="13" font-weight="800" fill="#ffffff">LV</text>
    </g>

    ${pressureArrows}
    ${venousArrows}
    ${shiftArrow}

    <!-- Clean Margin Callouts (zero overlap with heart or sac, pinpoint r=3 dots) -->
    <text x="30" y="90" font-size="10.5" font-weight="700" fill="var(--mlab-anchor)">${highVenous ? '↑↑ Venous Return' : 'Baseline Return'}</text>
    <text x="30" y="103" font-size="10" fill="var(--mlab-muted)">${highVenous ? 'Inspiration pulls blood in' : 'Expiration'}</text>

    <line x1="146" y1="308" x2="108" y2="334" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="146" cy="308" r="3" fill="${hasFluid ? 'var(--mlab-amber)' : 'var(--mlab-muted)'}"/>
    <text x="30" y="346" font-size="10.5" font-weight="700" fill="${hasFluid ? 'var(--mlab-amber)' : 'var(--mlab-muted)'}">${hasFluid ? 'Tense Effusion' : 'Open Sac'}</text>
    <text x="30" y="359" font-size="10" fill="var(--mlab-muted)">${hasFluid ? 'Blocks RV expansion' : 'RV expands freely'}</text>

    <line x1="${septShift ? 314 : 286}" y1="274" x2="438" y2="334" stroke="var(--mlab-muted)" stroke-width="1.2"/>
    <circle cx="${septShift ? 314 : 286}" cy="274" r="3" fill="#c83760"/>
    <text x="412" y="348" font-size="10.5" font-weight="700" fill="${septShift ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">${septShift ? 'Septum Bows → LV' : 'Neutral Septum'}</text>
    <text x="412" y="361" font-size="10" fill="var(--mlab-muted)">${septShift ? 'Crushes LV preload' : 'Normal LV room'}</text>

    <!-- Bottom Legend -->
    <g transform="translate(30, 378)">
      <rect x="0" y="0" width="490" height="32" rx="9" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
      <circle cx="18" cy="16" r="5.5" fill="#3a86c9"/>
      <text x="29" y="20" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Right Heart (Venous)</text>

      <circle cx="170" cy="16" r="5.5" fill="#c84c68"/>
      <text x="181" y="20" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Left Heart (Systemic)</text>

      <circle cx="328" cy="16" r="5.5" fill="#e2a028"/>
      <text x="339" y="20" font-size="10.5" font-weight="600" fill="var(--mlab-ink)">Pericardial Effusion</text>
    </g>

    <!-- RIGHT PANEL: Arterial Pressure Waveform & Pulsus Paradoxus -->
    <rect x="548" y="16" width="236" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="564" y="42" font-size="13.5" font-weight="800" fill="var(--mlab-ink)">Arterial SBP Waveform</text>
    <text x="564" y="59" font-size="10.5" fill="var(--mlab-muted)">Expiration → Inspiration → Expiration</text>

    <!-- BP Waveform Monitor -->
    <rect x="562" y="74" width="208" height="148" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <!-- Highlight active breath phase -->
    <rect x="${inspHighlightX}" y="80" width="${inspHighlightW}" height="122" rx="6" fill="${badgeBg}" opacity="0.75"/>
    <text x="${inspHighlightX + inspHighlightW / 2}" y="94" text-anchor="middle" font-size="9" font-weight="800" fill="${badgeColor}">${isExp ? 'EXP' : 'INSP'}</text>

    <line x1="566" y1="${bpY(120)}" x2="764" y2="${bpY(120)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
    <line x1="566" y1="${bpY(100)}" x2="764" y2="${bpY(100)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
    <line x1="566" y1="${bpY(80)}" x2="764" y2="${bpY(80)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
    <path d="${wavePath}" fill="none" stroke="${badgeColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"/>
    <text x="666" y="214" text-anchor="middle" font-size="10.5" font-weight="800" fill="${badgeColor}">${isNormal ? 'ΔSBP = 4 mmHg (Normal &lt;10)' : 'ΔSBP = 22 mmHg (&gt;10 = Pulsus Paradoxus!)'}</text>

    <!-- Live Hemodynamics Readout -->
    <rect x="562" y="236" width="208" height="172" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="574" y="258" font-size="10.5" font-weight="800" fill="var(--mlab-muted)">HEMODYNAMICS</text>

    <text x="574" y="282" font-size="10.5" fill="var(--mlab-muted)">Systolic BP (current)</text>
    <text x="574" y="299" font-size="16" font-weight="800" fill="${badgeColor}">${sbpVal} mmHg</text>

    <text x="574" y="324" font-size="10.5" fill="var(--mlab-muted)">Inspiratory SBP Drop</text>
    <text x="574" y="340" font-size="13" font-weight="800" fill="${isInsp ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">${isExp ? 'Baseline (Exp)' : `−${deltaSbp} mmHg`}</text>

    <text x="574" y="366" font-size="10.5" fill="var(--mlab-muted)">LV Stroke Volume</text>
    <text x="574" y="382" font-size="12.5" font-weight="700" fill="var(--mlab-ink)">${isInsp ? '↓↓ Sharply reduced' : isExp ? 'Mildly reduced' : 'Preserved'}</text>
    <text x="574" y="397" font-size="10" fill="var(--mlab-muted)">${isInsp ? 'Beck triad: ↓BP, ↑JVP, muffled S1/S2' : 'Toggle Inspiration to watch septum shift'}</text>
  </svg>`;
}

/* ==========================================================================
   Exported Scene Catalog (Node-testable!)
   ========================================================================== */

export const MOTION_SPEEDS = [
  { value: 0.25, label: '0.25×', hint: 'Ultra-slow study' },
  { value: 0.5, label: '0.5×', hint: 'Slow motion' },
  { value: 1, label: '1×', hint: 'Normal speed' },
  { value: 1.5, label: '1.5×', hint: 'Brisk' },
  { value: 2, label: '2×', hint: 'Fast review' },
];

export const MOTION_SCENES = [
  {
    id: 'competitive-binding',
    title: 'Competitive Binding Assay (Antigen X vs. Y)',
    shortTitle: 'Competitive Binding',
    discipline: 'Immunology · USMLE Classic',
    icon: 'bi-bullseye',
    tagline: 'See why adding tons of Antigen Y leaves radioactivity completely FLAT when epitopes differ.',
    plainEnglish:
      'Think of the Anti-X antibodies glued to the dish as tiny V-shaped pockets molded ONLY for Antigen X. You fill every pocket with glowing Antigen X*, then pour in heaps of unlabeled Antigen Y and rinse the dish. If Y is the wrong shape (a distinct epitope), it bounces right off the pockets and washes down the drain — every glowing X* stays glued in place, so the radioactivity meter reads a completely FLAT 100% line no matter how much Y you add!',
    usmleTakeaway:
      'A flat horizontal radioactivity curve vs. increasing unlabeled Antigen Y proves ZERO competitive displacement → Antigens X and Y do NOT share an epitope (no cross-reactivity). Only if Y shares the same epitope does it knock X* out of the Fab pockets and produce a falling curve.',
    askPrompt:
      'Explain competitive binding radioimmunoassay vs. sandwich ELISA with a step-by-step animated SVG diagram, starting in plain English before immunology jargon.',
    hasSlider: true,
    sliderLabel: 'Unlabeled [Antigen Y] concentration',
    defaultMode: 'distinct',
    defaultStep: 4,
    defaultConc: 60,
    legend: {
      moving: [
        { label: 'Radiolabeled Antigen X* (glows / displaces)', color: '#d9483b' },
        { label: 'Unlabeled Antigen Y (bounces / competes)', color: '#246899' },
        { label: 'Wash Buffer Stream (rinses unbound)', color: '#0284c7' },
      ],
      static: [
        { label: 'Coated Anti-X Antibodies (glued to plate)', color: '#4a3f8f' },
        { label: 'Assay Microplate Well & Radioactivity Plot', color: '#64748b' },
      ],
    },
    modes: [
      {
        id: 'distinct',
        label: 'Distinct Epitopes (Flat Line)',
        tone: 'ok',
        summary: 'Antigen Y has a different epitope shape — it bounces off Anti-X and washes away. Radioactivity stays flat at 100%.',
      },
      {
        id: 'shared',
        label: 'Shared Epitope (Falling Curve)',
        tone: 'bad',
        summary: 'Antigen Y shares the exact same epitope shape — high [Y] outcompetes and displaces glowing X*, so radioactivity drops sharply!',
      },
    ],
    steps: [
      { short: '1. Coat Anti-X', caption: 'Antibodies against Antigen X are glued to the bottom of the microplate well, exposing V-shaped Fab binding pockets.' },
      { short: '2. Add Fixed X*', caption: 'A fixed amount of glowing, radiolabeled Antigen X* is added and snaps snugly into every Anti-X pocket (100% signal).' },
      { short: '3. Add Unlabeled Y', caption: 'Increasing concentrations of unlabeled Antigen Y are poured in. Watch whether Y bounces off (distinct) or knocks X* out (shared)!' },
      { short: '4. Wash Plate', caption: 'Buffer rinses away every unbound molecule floating in the fluid. Anything still locked into an Anti-X pocket stays behind.' },
      { short: '5. Measure', caption: 'The gamma counter measures the glowing X* still bound to the plate and plots it against [Antigen Y] on the right.' },
    ],
    renderSvg: renderCompetitiveBindingSvg,
  },
  {
    id: 'myasthenia-gravis',
    title: 'Myasthenia Gravis & Pyridostigmine',
    shortTitle: 'Myasthenia Gravis',
    discipline: 'Neurology · Neuromuscular Junction',
    icon: 'bi-lightning-charge',
    tagline: 'Watch anti-AChR antibodies block muscle receptors — and how blocking AChE floods the cleft to restore firing.',
    plainEnglish:
      'To move a muscle, your nerve drops little green messenger balls (ACh) across a narrow gap onto muscle "doorbells" (nicotinic receptors). In Myasthenia Gravis, rogue antibodies tape over most of the doorbells, so the muscle weakens the more you try to use it. Pyridostigmine pauses the cleanup crew (AChE) that sweeps ACh away — flooding the gap with so much ACh that the remaining open doorbells ring nonstop and muscle power snaps back!',
    usmleTakeaway:
      'Myasthenia Gravis = Type II hypersensitivity (IgG against postsynaptic nicotinic ACh receptors) → fatigable weakness (ptosis, diplopia) worse late in the day, decremental response on repetitive nerve stimulation. First-line symptomatic treatment: Pyridostigmine (reversible AChE inhibitor).',
    askPrompt:
      'Compare Myasthenia Gravis vs. Lambert-Eaton Myasthenic Syndrome at the neuromuscular junction with a realistic animated SVG diagram and plain-English intuition.',
    hasSlider: false,
    defaultMode: 'mg',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'ACh Vesicles & Neurotransmitter (released)', color: '#1d6f44' },
        { label: 'Na⁺ Influx Arrows (depolarizes muscle)', color: '#16a34a' },
        { label: 'Anti-AChR IgG / Pyridostigmine (active binding)', color: '#c2375f' },
      ],
      static: [
        { label: 'Presynaptic Motor Nerve Terminal', color: '#64748b' },
        { label: 'Postsynaptic Nicotinic AChR Channels', color: '#4a3f8f' },
        { label: 'Skeletal Muscle Endplate & RNS Grid', color: '#8f3d52' },
      ],
    },
    modes: [
      {
        id: 'normal',
        label: 'Normal NMJ',
        tone: 'ok',
        summary: 'All 5 postsynaptic nicotinic receptors are open → robust Na⁺ influx keeps every contraction above threshold.',
      },
      {
        id: 'mg',
        label: 'Myasthenia Gravis (Anti-AChR IgG)',
        tone: 'bad',
        summary: 'Autoantibodies block postsynaptic receptors → endplate potentials fall below threshold on repeated stimulation (fatigable weakness).',
      },
      {
        id: 'pyridostigmine',
        label: '+ Pyridostigmine (AChE Inhibitor)',
        tone: 'treat',
        summary: 'Blocks AChE breakdown → cleft floods with ACh, maximizing firing at remaining open receptors and restoring muscle strength!',
      },
    ],
    steps: [
      { short: '1. Vesicle Release', caption: 'An action potential arrives at the motor nerve terminal, triggering Ca²⁺-mediated docking of ACh vesicles.' },
      { short: '2. Cleft Transit', caption: 'ACh diffuses across the synaptic cleft while AChE enzymes try to break it down (unless Pyridostigmine blocks AChE!).' },
      { short: '3. Receptor Binding', caption: 'ACh binds open nicotinic receptors — unless Anti-AChR IgG autoantibodies are physically occupying those sites.' },
      { short: '4. Muscle Firing', caption: 'Open channels let Na⁺ rush in. Watch the repetitive nerve stimulation (RNS) trace on the right cross or miss firing threshold!' },
    ],
    renderSvg: renderMyastheniaSvg,
  },
  {
    id: 'beta-lactam',
    title: 'Beta-Lactams, Beta-Lactamase & Clavulanate',
    shortTitle: 'β-Lactam & Clavulanate',
    discipline: 'Microbiology · Pharmacology',
    icon: 'bi-shield-check',
    tagline: 'See PBPs stitch bacterial walls, β-lactamase shred penicillin, and clavulanate act as a sacrificial decoy.',
    plainEnglish:
      'A bacterium is like a water balloon wrapped inside a woven brick wall. Its builder enzymes (PBPs) constantly glue the bricks together so water pressure does not pop the cell. Penicillin jams the builders so the wall develops holes and explodes. Clever resistant bacteria hire "scissor enzymes" (β-lactamase) to shred penicillin before it reaches the wall — so we pair penicillin with Clavulanate, a sticky decoy that clogs every scissor enzyme and lets penicillin finish the job!',
    usmleTakeaway:
      'Beta-lactams (penicillins, cephalosporins, carbapenems) are D-Ala-D-Ala structural analogs that irreversibly bind Penicillin-Binding Proteins (transpeptidases), halting peptidoglycan cross-linking → bactericidal osmotic lysis. Clavulanate, sulbactam, and tazobactam are β-lactamase suicide inhibitors that restore activity against β-lactamase-producing organisms.',
    askPrompt:
      'Explain the mechanism of action and resistance mechanisms of beta-lactam antibiotics (PBPs, beta-lactamase, altered PBP2a in MRSA) with an animated SVG diagram.',
    hasSlider: false,
    defaultMode: 'clavulanate',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'Penicillin Molecules (diffusing & binding)', color: '#246899' },
        { label: 'β-Lactamase & Clavulanate (cleaving / trapping)', color: '#b37107' },
        { label: 'Osmotic Water Influx (cell lysis)', color: '#c2375f' },
      ],
      static: [
        { label: 'Peptidoglycan Cell Wall (NAM–NAG)', color: '#1d6f44' },
        { label: 'Membrane-Bound PBPs (transpeptidases)', color: '#4a3f8f' },
        { label: 'Bacterial Cytoplasmic Membrane', color: '#64748b' },
      ],
    },
    modes: [
      {
        id: 'intact',
        label: 'Intact Wall',
        tone: 'treat',
        summary: 'PBPs cross-link NAM-NAG peptidoglycan chains smoothly → bacterial cell wall withstands internal osmotic pressure.',
      },
      {
        id: 'penicillin',
        label: '+ Penicillin (Sensitive)',
        tone: 'ok',
        summary: 'Intact β-lactam ring irreversibly binds PBPs → cross-links fail, wall ruptures, and water bursts the cell (bactericidal).',
      },
      {
        id: 'resistant',
        label: 'Resistant (+ β-Lactamase)',
        tone: 'bad',
        summary: 'Bacterial β-lactamase hydrolyzes the 4-membered β-lactam ring before it can reach PBPs → wall stays intact and bacteria survives.',
      },
      {
        id: 'clavulanate',
        label: '+ Clavulanate (Synergy)',
        tone: 'ok',
        summary: 'Clavulanate permanently traps β-lactamase as a suicide inhibitor → intact Penicillin reaches PBPs and restores bacterial lysis!',
      },
    ],
    steps: [
      { short: '1. Drug Entry', caption: 'Antibiotic molecules enter the bacterial periplasmic space heading toward the membrane-bound PBP builders.' },
      { short: '2. Enzyme Encounter', caption: 'In resistant bugs, β-lactamase tries to cleave penicillin — unless Clavulanate neutralizes β-lactamase first!' },
      { short: '3. PBP Cross-Linking', caption: 'Intact penicillin locks onto PBP active sites, preventing new D-Ala-D-Ala peptide cross-links from sealing the wall.' },
      { short: '4. Osmotic Fate', caption: 'Without intact cross-links, high internal osmotic pressure forces water through wall defects, bursting the bacterium.' },
    ],
    renderSvg: renderBetaLactamSvg,
  },
  {
    id: 'cardiac-tamponade',
    title: 'Cardiac Tamponade & Pulsus Paradoxus',
    shortTitle: 'Cardiac Tamponade',
    discipline: 'Cardiology · Hemodynamics',
    icon: 'bi-heart-pulse',
    tagline: 'Watch a deep breath surge blood into the RV, bow the septum into the LV, and crash systolic BP >10 mmHg.',
    plainEnglish:
      'Your heart sits inside a tough sac. Normally, taking a deep breath pulls extra blood into the right side of the heart, and the right wall simply expands outward into open chest space. In cardiac tamponade, pressurized fluid fills that sac like a tight plaster cast — so when extra blood rushes into the right ventricle on inspiration, it has nowhere to go EXCEPT sideways, pushing the middle wall (septum) straight into the left ventricle, squeezing out its room and making your blood pressure plunge!',
    usmleTakeaway:
      'Pulsus paradoxus (>10 mmHg drop in systolic BP during inspiration) occurs in cardiac tamponade, severe asthma/COPD, and constrictive pericarditis. In tamponade, fixed pericardial volume forces ventricular interdependence: ↑ venous return to RV on inspiration → leftward septal bowing → ↓ LV filling → ↓ LV stroke volume & ↓ SBP (Beck triad: hypotension, JVD, muffled heart sounds).',
    askPrompt:
      'Explain cardiac tamponade, ventricular interdependence, Beck triad, and pulsus paradoxus vs. constrictive pericarditis (Kussmaul sign) with an animated SVG diagram.',
    hasSlider: false,
    defaultMode: 'inspiration',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'Venous Return Surge (inspiration inflow)', color: '#1d5c8a' },
        { label: 'Interventricular Septum (bows into LV)', color: '#c2375f' },
        { label: 'Heart Contraction & Arterial Pulse', color: '#dc2626' },
      ],
      static: [
        { label: 'Rigid Pericardial Sac (fixed volume)', color: '#64748b' },
        { label: 'Tense Pericardial Effusion Fluid', color: '#b37107' },
        { label: 'Chamber Outline & BP Telemetry', color: '#8f3d52' },
      ],
    },
    modes: [
      {
        id: 'expiration',
        label: 'Tamponade · Expiration',
        tone: 'warn',
        summary: 'Effusion compresses the heart evenly; venous return is modest, septum stays neutral, SBP sits near baseline (~108 mmHg).',
      },
      {
        id: 'inspiration',
        label: 'Tamponade · Inspiration (Pulsus!)',
        tone: 'bad',
        summary: 'Negative intrathoracic pressure pulls extra blood into RV → rigid fluid blocks outward expansion → septum bows into LV → SBP drops 22 mmHg!',
      },
      {
        id: 'normal',
        label: 'Normal Heart · Inspiration',
        tone: 'ok',
        summary: 'Without tense pericardial fluid, the RV expands freely outward on inspiration → septum stays neutral and SBP drops only ~4 mmHg.',
      },
    ],
    steps: [
      { short: '1. Breath Phase', caption: 'Inspiration drops intrathoracic pressure, creating a vacuum that pulls venous blood back toward the right heart.' },
      { short: '2. ↑ RV Filling', caption: 'Extra blood surges into the right atrium and right ventricle. Toggle Normal vs. Tamponade to see the pericardial wall constraint!' },
      { short: '3. Septal Bowing', caption: 'Because the fluid-filled pericardial sac cannot stretch outward, the interventricular septum bows leftward directly into the LV.' },
      { short: '4. ↓ LV Output', caption: 'Less room in the LV means smaller stroke volume and a >10 mmHg drop in systolic blood pressure (pulsus paradoxus)!' },
    ],
    renderSvg: renderCardiacTamponadeSvg,
  },
  {
    id: 'starling-perfusion',
    title: 'Capillary Blood Flow, Interstitial Space & Organ Perfusion',
    shortTitle: 'Blood & Interstitium',
    discipline: 'Physiology · Microcirculation',
    icon: 'bi-droplet-half',
    tagline: 'Watch red blood cells & albumin stream from the heart through a capillary past real tissue cells, interstitial fluid, and lymphatics.',
    plainEnglish:
      'Blood does not magically teleport into your organs. Your left heart pumps oxygenated red blood cells and water-holding albumin proteins into microscopic single-cell-thick capillaries that weave between living tissue cells. The fluid-filled gap between the blood vessel and the surrounding cells is the interstitial space: at the arterial entry, blood pressure pushes water and oxygen out into that fluid to feed cells; at the venous exit, albumin pulls most of the water back into the blood while lymphatic vessels drain any extra. Whenever pressure backs up (heart failure), albumin disappears (nephrotic/cirrhosis), or the vessel wall gets leaky (sepsis), fluid floods the interstitial space and pushes the cells apart — causing swelling (edema)!',
    usmleTakeaway:
      'Net filtration = Kf · [(Pc − Pi) − σ(πc − πi)]. Transudative (protein-poor) edema comes from ↑ capillary hydrostatic pressure Pc (heart failure, venous obstruction) or ↓ plasma oncotic pressure πc (nephrotic syndrome, cirrhosis, malnutrition). Exudative (protein-rich) edema comes from ↑ endothelial permeability Kf (sepsis, burns, inflammation) letting albumin leak into the interstitial space.',
    askPrompt:
      'Explain Starling forces across a capillary bed — showing real blood flow with red blood cells and albumin, the interstitial space and tissue cells in-between, lymphatic drainage, and how heart failure, nephrotic syndrome, and sepsis cause edema — with a realistic motion-animated SVG diagram.',
    hasSlider: false,
    defaultMode: 'normal',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'Red Blood Cells (crimson O₂ → venous blue)', color: '#d92b3a' },
        { label: 'Plasma Albumin (oncotic πc spheres)', color: '#ca8a04' },
        { label: 'Filtration Out (red) / Reabsorption In (blue)', color: '#2563eb' },
        { label: 'Lymphatic Fluid Drainage', color: '#15803d' },
      ],
      static: [
        { label: 'Capillary Endothelial Wall & Junctions', color: '#c46b82' },
        { label: 'Nucleated Organ Parenchymal Cells', color: '#5a4999' },
        { label: 'Heart / Venous Organ & Interstitial Bed', color: '#3b5b9a' },
      ],
    },
    modes: [
      {
        id: 'normal',
        label: 'Normal Perfusion',
        tone: 'ok',
        summary: 'Pc 35→15 mmHg balances albumin πc 25 mmHg: O₂ & water filter out early, return late, lymphatics clear the ~3 L/day remainder → dry tissue.',
      },
      {
        id: 'hf',
        label: 'Heart Failure (↑ Pc)',
        tone: 'bad',
        summary: 'Venous backup raises Pc to 48 mmHg across the capillary → fluid surges into the interstitial space, pushing tissue cells apart (transudate edema).',
      },
      {
        id: 'nephrotic',
        label: 'Nephrotic / Cirrhosis (↓ Albumin)',
        tone: 'warn',
        summary: 'Loss of plasma albumin drops πc from 25 → 12 mmHg → blood loses its oncotic sponge, leaving fluid stranded in the interstitial space.',
      },
      {
        id: 'sepsis',
        label: 'Sepsis / Inflammation (Leaky Wall)',
        tone: 'bad',
        summary: 'Cytokines open wide endothelial gaps (↑ Kf, ↓ σ) → both fluid AND albumin proteins pour into the interstitium (protein-rich exudate).',
      },
    ],
    steps: [
      { short: '1. Arterial Blood In', caption: 'The left heart pumps bright-red oxygenated RBCs and golden albumin into the arteriole feeding the target organ.' },
      { short: '2. Interstitial Filtration', caption: 'Hydrostatic pressure (Pc) pushes plasma fluid, O₂, and nutrients through capillary junctions into the interstitial space bathing tissue cells.' },
      { short: '3. Cellular Exchange', caption: 'Living nucleated parenchymal cells take up O₂/glucose from the interstitial fluid and release CO₂; RBCs shift crimson → venous blue.' },
      { short: '4. Reabsorption & Lymph', caption: 'Albumin (πc) pulls water back at the venular end while the lymphatic capillary drains surplus fluid back toward the right heart.' },
    ],
    renderSvg: renderStarlingPerfusionSvg,
  },
  {
    id: 'ion-drug-cell',
    title: 'Cell Membrane, Drug Targets & Labelled Electrolytes',
    shortTitle: 'Drugs & Ions',
    discipline: 'Pharmacology · Cellular Physiology',
    icon: 'bi-capsule-pill',
    tagline: 'Watch real drugs dock onto membrane proteins and see labelled Na⁺, K⁺, Cl⁻, Ca²⁺, and Mg²⁺ physically move in and out of the cell.',
    plainEnglish:
      'Every drug that changes your blood pressure, heart squeeze, or potassium level works by physically docking onto a specific protein gate embedded in the cell’s fatty phospholipid membrane. Watch the real ions — Na⁺, K⁺, Cl⁻, Ca²⁺, and Mg²⁺ — move one by one into and out of the cell: block the NKCC2 salt gate with Furosemide and salt, water, calcium, and magnesium flush into urine; activate the Na⁺/K⁺ pump with Insulin and K⁺ rushes out of blood into cells; block the Na⁺/K⁺ pump with Digoxin and trapped Na⁺ keeps Ca²⁺ inside heart cells for a stronger beat!',
    usmleTakeaway:
      'Furosemide inhibits NKCC2 in the thick ascending limb → loses lumen-positive potential → wastes Na⁺, Cl⁻, K⁺, Ca²⁺, Mg²⁺ ("Loops Lose Calcium"). Insulin & β₂-agonists (albuterol) stimulate Na⁺/K⁺-ATPase → shift K⁺ into cells (acute hyperkalemia treatment). Digoxin inhibits Na⁺/K⁺-ATPase → ↑ intracellular Na⁺ → slows Na⁺/Ca²⁺ exchanger (NCX) → ↑ intracellular Ca²⁺ → ↑ cardiac contractility.',
    askPrompt:
      'Explain how Furosemide on NKCC2, Insulin on Na+/K+-ATPase, and Digoxin on Na+/K+-ATPase + NCX move Na+, K+, Cl-, Ca2+, and Mg2+ in and out of cells — with a realistic phospholipid bilayer SVG diagram showing every membrane protein target and labelled ion moving.',
    hasSlider: false,
    defaultMode: 'normal',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'Na⁺ (orange) & K⁺ (violet) Flux', color: '#c2410c' },
        { label: 'Cl⁻ (teal), Ca²⁺ (gold) & Mg²⁺ (green) Flux', color: '#0f766e' },
        { label: 'Docked Drugs (Furosemide / Insulin / Digoxin)', color: '#b91c1c' },
      ],
      static: [
        { label: 'Phospholipid Bilayer Membrane', color: '#d97706' },
        { label: 'Transmembrane Proteins (NKCC2, ROMK, ATPase, NCX)', color: '#2563eb' },
        { label: 'Lumen, Living Cytoplasm & Nucleus', color: '#5b21b6' },
      ],
    },
    modes: [
      {
        id: 'normal',
        label: 'Normal Cell Transport',
        tone: 'ok',
        summary: 'NKCC2 pulls Na⁺, K⁺, 2Cl⁻ into the cell; ROMK recycles K⁺ (+ lumen pushes Ca²⁺/Mg²⁺ into blood); Na⁺/K⁺-ATPase pumps 3 Na⁺ out & 2 K⁺ in.',
      },
      {
        id: 'furosemide',
        label: '+ Furosemide (Blocks NKCC2)',
        tone: 'warn',
        summary: 'Furosemide docks on NKCC2 (✕) → Na⁺, K⁺, 2Cl⁻ stay in urine → lumen loses (+) charge → Ca²⁺, Mg²⁺ & H₂O flush out in urine!',
      },
      {
        id: 'insulin',
        label: '+ Insulin / Albuterol (K⁺ Shift In)',
        tone: 'ok',
        summary: 'Insulin docks on its receptor → turbocharges Na⁺/K⁺-ATPase → labelled K⁺ ions surge OUT of blood and INTO the cell (treats hyperkalemia)!',
      },
      {
        id: 'digoxin',
        label: '+ Digoxin (Blocks Na⁺/K⁺ Pump)',
        tone: 'bad',
        summary: 'Digoxin docks on Na⁺/K⁺-ATPase (✕) → Na⁺ piles up inside cell → NCX stops expelling Ca²⁺ → ↑ intracellular Ca²⁺ strengthens contraction!',
      },
    ],
    steps: [
      { short: '1. Bilayer & Targets', caption: 'A real phospholipid bilayer separates extracellular fluid/lumen from cytoplasm, studded with NKCC2, ROMK, Na⁺/K⁺-ATPase, and NCX proteins.' },
      { short: '2. Drug Docks on Protein', caption: 'Switch clinical modes above to watch Furosemide, Insulin, or Digoxin physically dock onto its exact transmembrane protein target.' },
      { short: '3. Electrolytes Shift', caption: 'Watch every labelled ion (Na⁺, K⁺, Cl⁻, Ca²⁺, Mg²⁺) speed up, reverse, or get blocked from crossing the membrane.' },
      { short: '4. Clinical Effect', caption: 'Read the intracellular vs. blood compartment changes below — zero memorisation needed when you can see the gates!' },
    ],
    renderSvg: renderIonDrugCellSvg,
  },
  {
    id: 'nephron-diuretics',
    title: 'Nephron Diuretics & Segment Transporters',
    shortTitle: 'Nephron & Diuretics',
    discipline: 'Renal · Pharmacology',
    icon: 'bi-funnel',
    tagline: 'Spot every diuretic site along the nephron — and watch Na⁺, K⁺, Cl⁻, Ca²⁺, HCO₃⁻, and blood pH shift live.',
    plainEnglish:
      'Think of the nephron as a four-station salt-recycling assembly line: the PCT recycles bicarbonate (blocked by Acetazolamide → metabolic acidosis), the Thick Ascending Limb pulls in salt and drives calcium back into blood (blocked by Loop diuretics → "Loops Lose Calcium" + alkalosis), the DCT reabsorbs salt while swapping calcium into blood (blocked by Thiazides → hypercalcemia + alkalosis), and the Collecting Duct trades Na⁺ for K⁺ and H⁺ (blocked by K⁺-sparing diuretics → hyperkalemia + acidosis)!',
    usmleTakeaway:
      'Acetazolamide (PCT CA-i) → NAGMA (bicarbonaturia, hypokalemia). Loop diuretics (TAL NKCC2-i) → hypokalemia, hypocalcemia, hypomagnesemia, contraction metabolic alkalosis, ototoxicity. Thiazides (DCT NCC-i) → hypokalemia, HYPERcalcemia, hyperuricemia, hyperglycemia, metabolic alkalosis. K⁺-sparing (CD ENaC / Aldo-R blockers) → HYPERkalemia & metabolic acidosis.',
    askPrompt:
      'Explain all five nephron diuretic classes (Acetazolamide, Loop, Thiazide, K+-sparing, Mannitol) with an interactive multi-mode SVG diagram showing each nephron segment transporter, moving Na+/K+/Cl-/Ca2+/HCO3-/H+ ions, and acid-base outcomes.',
    hasSlider: false,
    defaultMode: 'loop',
    defaultStep: 3,
    legend: {
      moving: [
        { label: 'Na⁺ & Cl⁻ Salt Flux (reabsorbed vs wasted)', color: '#c2410c' },
        { label: 'K⁺, Ca²⁺ & HCO₃⁻ / H⁺ Electrolyte Shifts', color: '#0f766e' },
        { label: 'H₂O Urine Flow & Active Diuretic Blockade', color: '#2563eb' },
      ],
      static: [
        { label: 'Glomerulus & Nephron Tubular Segments (PCT–CD)', color: '#64748b' },
        { label: 'Segment Transporters (CA/NHE3, NKCC2, NCC, ENaC)', color: '#4a3f8f' },
        { label: 'Serum & Urine Telemetry Monitor', color: '#1d6f44' },
      ],
    },
    modes: [
      {
        id: 'normal',
        label: 'Normal Nephron',
        tone: 'ok',
        summary: 'PCT reabsorbs 65% Na⁺ & 85% HCO₃⁻; TAL reabsorbs 25% Na⁺ + paracellular Ca²⁺; DCT reabsorbs 5–8% Na⁺; Collecting Duct fine-tunes K⁺/H⁺.',
      },
      {
        id: 'acetazolamide',
        label: 'Acetazolamide (PCT · CA-i)',
        tone: 'warn',
        summary: 'Inhibits carbonic anhydrase in PCT → HCO₃⁻ & Na⁺ spill into urine → urine pH rises while blood develops hyperchloremic NAGMA!',
      },
      {
        id: 'loop',
        label: 'Furosemide (TAL · NKCC2-i)',
        tone: 'bad',
        summary: 'Blocks NKCC2 in TAL → destroys lumen (+) potential → massive Na⁺/H₂O diuresis + Ca²⁺ & Mg²⁺ loss + hypokalemic metabolic alkalosis!',
      },
      {
        id: 'thiazide',
        label: 'HCTZ (DCT · NCC-i)',
        tone: 'treat',
        summary: 'Blocks NCC in early DCT → boosts basolateral Na⁺/Ca²⁺ exchange → SAVES Ca²⁺ (hypercalcemia, prevents stones) + hypokalemic metabolic alkalosis.',
      },
      {
        id: 'k-sparing',
        label: 'Spironolactone / Amiloride (CD)',
        tone: 'ok',
        summary: 'Blocks Aldosterone receptor or ENaC in Collecting Duct → stops K⁺ & H⁺ secretion → HYPERkalemia + non-anion gap metabolic acidosis!',
      },
    ],
    steps: [
      { short: '1. Filtration', caption: 'Plasma filters at the glomerulus into Bowman’s capsule carrying Na⁺, Cl⁻, K⁺, Ca²⁺, HCO₃⁻, and H₂O down the tubular lumen.' },
      { short: '2. Segment Target', caption: 'Switch diuretic modes above to spotlight the exact nephron segment and dock the drug onto CA/NHE3, NKCC2, NCC, or ENaC.' },
      { short: '3. Ion & Acid-Base Shift', caption: 'Watch labelled Na⁺, K⁺, Cl⁻, Ca²⁺, HCO₃⁻, and H⁺ ions either cross back into blood or wash downstream into urine!' },
      { short: '4. Serum & Urine Outcome', caption: 'Check the right-hand telemetry panel for exact serum K⁺, serum Ca²⁺, blood pH, and signature USMLE clinical pearl.' },
    ],
    renderSvg: renderNephronDiureticsSvg,
  },
  {
    id: 'cardiac-cycle',
    title: 'Cardiac Cycle, Wiggers Curves & Valve Sounds',
    shortTitle: 'Cardiac Cycle (Wiggers)',
    discipline: 'Cardiology · Physiology',
    icon: 'bi-activity',
    tagline: 'Step through all 5 Wiggers phases and watch pressure curves, mitral/aortic valves, and S1/S2/S3/S4 align in real time.',
    plainEnglish:
      'Every heartbeat is a simple pressure race between three rooms: Left Atrium (LA), Left Ventricle (LV), and Aorta. Blood only flows from higher pressure to lower pressure, and valves slam shut the instant pressure flips! When LV pressure rises above LA pressure, the Mitral valve slams shut = S1 ("lub"). When LV pressure climbs above Aortic pressure, the Aortic valve pops open and blood ejects. When LV relaxes below Aortic pressure, the Aortic valve slams shut = S2 ("dub") — leaving the dicrotic notch!',
    usmleTakeaway:
      'S1 = Mitral/Tricuspid closure (start of isovolumetric contraction). S2 = Aortic/Pulmonic closure (start of isovolumetric relaxation, dicrotic notch). S3 = rapid ventricular filling in volume overload (systolic HF, MR). S4 = atrial kick against a stiff non-compliant ventricle (LVH, AS, diastolic HF).',
    askPrompt:
      'Explain the Cardiac Cycle Wiggers diagram (Aortic, LV, and LA pressure curves with a/c/v waves, S1/S2/S3/S4, valve openings/closures) across Normal, Aortic Stenosis, Mitral Regurgitation, and Heart Failure with an interactive multi-mode SVG diagram.',
    hasSlider: false,
    defaultMode: 'normal',
    defaultStep: 2,
    legend: {
      moving: [
        { label: 'Active Phase Cursor & Blood Flow Jet', color: '#dc2626' },
        { label: 'LV & Aortic Pressure Trace Dynamics', color: '#2563eb' },
        { label: 'Opening / Closing Mitral & Aortic Leaflets', color: '#d97706' },
      ],
      static: [
        { label: 'Wiggers Pressure Grid & S1 / S2 Reference', color: '#64748b' },
        { label: 'Left Atrium, Left Ventricle & Aortic Root', color: '#8f3d52' },
        { label: 'Live Hemodynamics & Heart Sound Readout', color: '#4a3f8f' },
      ],
    },
    modes: [
      {
        id: 'normal',
        label: 'Normal Cardiac Cycle',
        tone: 'ok',
        summary: 'LV peaks at ~120 mmHg matching Aorta (zero gradient); crisp S1 & S2; normal LVEDP ~8 mmHg.',
      },
      {
        id: 'aortic-stenosis',
        label: 'Aortic Stenosis (LV–Ao Gradient)',
        tone: 'bad',
        summary: 'LV pressure spikes to 180 mmHg while Aortic pressure lags at 110 mmHg (70 mmHg systolic gradient!) + crescendo–decrescendo murmur + S4.',
      },
      {
        id: 'mitral-regurg',
        label: 'Mitral Regurgitation (Tall V Wave)',
        tone: 'warn',
        summary: 'Blood leaks back into LA during systole → giant LA "v" wave, holosystolic murmur, NO true isovolumetric contraction, and S3 in diastole!',
      },
      {
        id: 'heart-failure',
        label: 'Systolic HF (S3 + High LVEDP)',
        tone: 'bad',
        summary: 'Weak dilated LV ejects poorly (low systolic peak, high residual volume) → elevated LVEDP (24 mmHg) + prominent S3 gallop during rapid filling!',
      },
    ],
    steps: [
      { short: '1. Atrial Kick', caption: 'LA contracts ("a" wave) topping off the final ~20% of LV filling. Mitral valve is OPEN, Aortic valve CLOSED (S4 if LV is stiff!).' },
      { short: '2. Isovol. Contraction', caption: 'LV pressure rockets above LA → Mitral valve slams shut = S1 ("lub"). Both valves are CLOSED while LV builds pressure!' },
      { short: '3. Ventricular Ejection', caption: 'LV pressure exceeds Aorta → Aortic valve opens wide and blood surges into systemic circulation (watch the AS gradient or MR backflow!).' },
      { short: '4. Isovol. Relaxation', caption: 'LV pressure drops below Aorta → Aortic valve snaps shut = S2 ("dub") creating the dicrotic notch. Both valves CLOSED while LV relaxes.' },
      { short: '5. Rapid Filling', caption: 'LV pressure falls below LA → Mitral valve swings open and blood rushes passively into LV (produces S3 gallop in volume-overloaded HF/MR!).' },
    ],
    renderSvg: renderCardiacCycleSvg,
  },
];

function renderIonDrugCellSvg({ mode = 'normal', step = 3, paused = false }) {
  const isFuro = mode === 'furosemide';
  const isIns = mode === 'insulin';
  const isDig = mode === 'digoxin';
  const showDrug = step >= 1 && (isFuro || isIns || isDig);
  const showFlow = step >= 2;

  // Helper to draw a clearly labelled electrolyte circle (deep saturated fills for crisp #fff text)
  const ion = (x, y, label, fill, stroke, anim = '', delay = '0s') => `
    <g class="${anim}" style="animation-delay:${delay}">
      <circle cx="${x}" cy="${y}" r="13" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>
      <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="8.8" font-weight="800" fill="#ffffff">${label}</text>
    </g>`;

  // High-contrast pill label helper so text NEVER blends with phospholipids or dark/light backgrounds
  const pillLabel = (cx, y, text, w, stroke = 'var(--mlab-rule)', color = 'var(--mlab-ink)', bg = 'var(--mlab-surface)') => `
    <g>
      <rect x="${cx - w / 2}" y="${y - 11.5}" width="${w}" height="16" rx="8" fill="${bg}" stroke="${stroke}" stroke-width="1.15"/>
      <text x="${cx}" y="${y - 0.5}" text-anchor="middle" font-size="8.8" font-weight="800" fill="${color}">${text}</text>
    </g>`;

  // Phospholipid bilayer heads along left (apical/lumen x=208..230) and right (basolateral/blood x=568..590) walls
  const bilayerWall = (xLeft, skipRanges) => {
    const out = [];
    for (let y = 78; y <= 346; y += 16) {
      if (skipRanges.some(([a, b]) => y >= a && y <= b)) continue;
      out.push(
        `<circle cx="${xLeft}" cy="${y}" r="5.5" fill="#f59e0b" stroke="#92400e" stroke-width="0.9"/>
         <circle cx="${xLeft + 22}" cy="${y}" r="5.5" fill="#f59e0b" stroke="#92400e" stroke-width="0.9"/>
         <line x1="${xLeft + 5.5}" y1="${y - 2}" x2="${xLeft + 16.5}" y2="${y - 2}" stroke="#d97706" stroke-width="1.2"/>
         <line x1="${xLeft + 5.5}" y1="${y + 2}" x2="${xLeft + 16.5}" y2="${y + 2}" stroke="#d97706" stroke-width="1.2"/>`,
      );
    }
    return out.join('');
  };

  // Left wall channels: NKCC2 (118..178), ROMK (216..264), Paracellular Ca2+/Mg2+ path (306..340)
  const leftMembrane = bilayerWall(208, [
    [102, 184],
    [202, 266],
    [304, 348],
  ]);
  // Right wall channels: Insulin/Beta2 Receptor (98..146), Na+/K+-ATPase (182..246), NCX Na+/Ca2+ Exchanger (276..328)
  const rightMembrane = bilayerWall(568, [
    [82, 150],
    [164, 250],
    [258, 332],
  ]);

  const badge = isFuro
    ? { text: 'FUROSEMIDE · NKCC2 BLOCKED', color: 'var(--mlab-amber)', bg: 'var(--mlab-amber-bg)' }
    : isIns
      ? { text: 'INSULIN · Na⁺/K⁺ PUMP TURBO (↓ K⁺)', color: 'var(--mlab-green)', bg: 'var(--mlab-green-bg)' }
      : isDig
        ? { text: 'DIGOXIN · PUMP BLOCKED → ↑↑ Ca²⁺ IN', color: 'var(--mlab-eosin)', bg: 'var(--mlab-eosin-bg)' }
        : { text: 'NORMAL CELL · ION HOMEOSTASIS', color: 'var(--mlab-hema)', bg: 'var(--mlab-hema-bg)' };

  // Dynamic ion flows across NKCC2 (left membrane, y=148)
  const nkccIons = showFlow
    ? isFuro
      ? `${ion(118, 128, 'Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-bounce', '0s')}
         ${ion(146, 154, 'K⁺', '#6d28d9', '#3b0764', 'mlab-anim-bounce', '0.25s')}
         ${ion(114, 174, 'Cl⁻', '#0f766e', '#134e4a', 'mlab-anim-bounce', '0.5s')}`
      : `<path d="M138 148 H292" stroke="#c2410c" stroke-width="2.4" stroke-dasharray="6 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-in)"/>
         ${ion(152, 134, 'Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-drift', '0s')}
         ${ion(268, 134, 'K⁺', '#6d28d9', '#3b0764', 'mlab-anim-drift', '0.3s')}
         ${ion(286, 162, '2Cl⁻', '#0f766e', '#134e4a', 'mlab-anim-drift', '0.6s')}`
    : '';

  // ROMK K+ recycling & Paracellular Ca2+/Mg2+
  const romkParaIons = showFlow
    ? isFuro
      ? `${ion(118, 320, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-bounce', '0.1s')}
         ${ion(154, 338, 'Mg²⁺', '#15803d', '#14532d', 'mlab-anim-bounce', '0.35s')}
         ${pillLabel(112, 294, 'Lost (+) → wasted!', 114, 'var(--mlab-eosin)', 'var(--mlab-eosin)', 'var(--mlab-eosin-bg)')}`
      : `<path d="M276 240 H156" stroke="#6d28d9" stroke-width="2" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-k)"/>
         ${ion(168, 240, 'K⁺', '#6d28d9', '#3b0764', 'mlab-anim-drift', '0.2s')}
         ${pillLabel(104, 244, '+ Lumen', 64, 'var(--mlab-hema)', 'var(--mlab-hema)', 'var(--mlab-hema-bg)')}
         <path d="M156 324 H296" stroke="#a16207" stroke-width="2.2" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-ca)"/>
         ${ion(168, 324, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-drift', '0.15s')}
         ${ion(274, 324, 'Mg²⁺', '#15803d', '#14532d', 'mlab-anim-drift', '0.45s')}`
    : '';

  // Right membrane: Na+/K+-ATPase (y=214) & NCX (y=302)
  const pumpFlowWidth = isIns ? 3.4 : 2.2;
  const pumpIons = showFlow
    ? isDig
      ? `${ion(486, 200, 'Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-glow', '0s')}
         ${ion(516, 224, 'Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-glow', '0.25s')}
         ${ion(456, 226, 'Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-glow', '0.5s')}
         ${pillLabel(486, 255, '↑↑ Trapped Na⁺ inside', 118, 'var(--mlab-eosin)', 'var(--mlab-eosin)', 'var(--mlab-eosin-bg)')}`
      : `<path d="M510 202 H668" stroke="#c2410c" stroke-width="${pumpFlowWidth}" stroke-dasharray="6 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-in)"/>
         <path d="M668 228 H510" stroke="#6d28d9" stroke-width="${pumpFlowWidth}" stroke-dasharray="6 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-k)"/>
         ${ion(644, 194, '3Na⁺', '#c2410c', '#7c2d12', 'mlab-anim-drift', '0s')}
         ${ion(522, 232, '2K⁺', '#6d28d9', '#3b0764', 'mlab-anim-drift', '0.25s')}
         ${isIns ? `${ion(638, 238, 'K⁺', '#6d28d9', '#3b0764', 'mlab-anim-drift', '0.1s')}${ion(486, 232, 'K⁺', '#6d28d9', '#3b0764', 'mlab-anim-drift', '0.4s')}` : ''}`
    : '';

  const ncxIons = showFlow
    ? isDig
      ? `${ion(480, 298, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-glow', '0s')}
         ${ion(512, 314, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-glow', '0.25s')}
         ${ion(450, 320, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-glow', '0.5s')}
         ${pillLabel(480, 351, '↑↑ Ca²⁺ IN → strong beat!', 132, 'var(--mlab-amber)', 'var(--mlab-amber)', 'var(--mlab-amber-bg)')}`
      : `<path d="M652 294 H522" stroke="#c2410c" stroke-width="1.8" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-k)"/>
         <path d="M522 314 H652" stroke="#a16207" stroke-width="1.8" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-ca)"/>
         ${ion(636, 316, 'Ca²⁺', '#a16207', '#713f12', 'mlab-anim-drift', '0.3s')}`
    : '';

  // Docked Drug Molecules (high-contrast badges + white halo behind red X)
  const furoDrug =
    showDrug && isFuro
      ? `<g class="mlab-anim-glow">
          <rect x="164" y="132" width="48" height="32" rx="10" fill="#fbbf24" stroke="#78350f" stroke-width="1.6"/>
          <text x="188" y="146" text-anchor="middle" font-size="8.5" font-weight="800" fill="#1f1b2d">FURO</text>
          <text x="188" y="157" text-anchor="middle" font-size="7.5" font-weight="800" fill="#7f1d1d">BLOCKS</text>
          <circle cx="220" cy="148" r="11" fill="#ffffff" stroke="#dc2626" stroke-width="2"/>
          <text x="220" y="153" text-anchor="middle" font-size="15" font-weight="900" fill="#dc2626">✕</text>
        </g>`
      : '';
  const insDrug =
    showDrug && isIns
      ? `<g class="mlab-anim-glow">
          <rect x="600" y="106" width="58" height="28" rx="14" fill="#0f766e" stroke="#134e4a" stroke-width="1.6"/>
          <text x="629" y="123" text-anchor="middle" font-size="9" font-weight="800" fill="#ffffff">INSULIN</text>
          <path d="M558 128 C532 146, 532 164, 558 184" fill="none" stroke="var(--mlab-green)" stroke-width="2.4" stroke-dasharray="5 3" class="mlab-anim-flow-dash" marker-end="url(#mlab-ic-arr-ins)"/>
          ${pillLabel(488, 158, 'Activates pump!', 88, 'var(--mlab-green)', 'var(--mlab-green)', 'var(--mlab-green-bg)')}
        </g>`
      : '';
  const digDrug =
    showDrug && isDig
      ? `<g class="mlab-anim-glow">
          <rect x="602" y="198" width="58" height="30" rx="10" fill="#b91c1c" stroke="#7f1d1d" stroke-width="1.6"/>
          <text x="631" y="212" text-anchor="middle" font-size="8.5" font-weight="800" fill="#ffffff">DIGOXIN</text>
          <text x="631" y="222" text-anchor="middle" font-size="7.5" font-weight="800" fill="#fee2e2">K⁺ SITE</text>
          <circle cx="579" cy="214" r="11" fill="#ffffff" stroke="#dc2626" stroke-width="2"/>
          <text x="579" y="219" text-anchor="middle" font-size="15" font-weight="900" fill="#dc2626">✕</text>
        </g>`
      : '';

  return `<svg class="mlab-svg${paused ? ' mlab-paused' : ''}" viewBox="0 0 800 440" role="img" aria-label="Cell membrane phospholipid bilayer showing drug targets and labelled electrolytes moving in and out of the cell">
    <title>Cell Membrane, Drug Targets and Labelled Electrolyte Flux</title>
    <defs>
      <linearGradient id="mlab-ic-nkcc" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#2563eb"/>
        <stop offset="100%" stop-color="#1d4ed8"/>
      </linearGradient>
      <linearGradient id="mlab-ic-pump" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#7c3aed"/>
        <stop offset="100%" stop-color="#5b21b6"/>
      </linearGradient>
      <marker id="mlab-ic-arr-in" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#c2410c"/>
      </marker>
      <marker id="mlab-ic-arr-k" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#6d28d9"/>
      </marker>
      <marker id="mlab-ic-arr-ca" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#a16207"/>
      </marker>
      <marker id="mlab-ic-arr-ins" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#15803d"/>
      </marker>
    </defs>

    <!-- Canvas & Header -->
    <rect x="0" y="0" width="800" height="440" fill="var(--mlab-bg)"/>
    <text x="20" y="28" font-size="13" font-weight="800" fill="var(--mlab-ink)">CELL MEMBRANE · DRUG PROTEIN TARGETS &amp; ELECTROLYTE MOVEMENT</text>
    <rect x="520" y="11" width="260" height="24" rx="12" fill="${badge.bg}" stroke="${badge.color}" stroke-width="1"/>
    <text x="650" y="27" text-anchor="middle" font-size="10.2" font-weight="800" fill="${badge.color}">${badge.text}</text>

    <!-- 3 Real Compartments (theme-aware light/dark backgrounds for crisp readability) -->
    <rect x="20" y="48" width="186" height="320" rx="14" fill="var(--mlab-anchor-bg)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="113" y="68" text-anchor="middle" font-size="10.5" font-weight="800" fill="var(--mlab-anchor)">LUMEN / EXTRACELLULAR</text>
    <text x="113" y="82" text-anchor="middle" font-size="9" font-weight="600" fill="var(--mlab-muted)">High Na⁺ (140) · Low K⁺ (4)</text>

    <rect x="220" y="48" width="358" height="320" rx="16" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="399" y="68" text-anchor="middle" font-size="10.5" font-weight="800" fill="var(--mlab-ink)">INTRACELLULAR CYTOPLASM (LIVING CELL)</text>
    <text x="399" y="82" text-anchor="middle" font-size="9" font-weight="600" fill="var(--mlab-muted)">Low Na⁺ (14) · High K⁺ (140) · Resting −70 mV</text>

    <!-- Cell Nucleus subtly in center -->
    <ellipse cx="384" cy="212" rx="44" ry="34" fill="var(--mlab-hema-bg)" stroke="var(--mlab-hema)" stroke-width="1.3" stroke-dasharray="4 3"/>
    <text x="384" y="216" text-anchor="middle" font-size="10" font-weight="800" fill="var(--mlab-hema)">Nucleus</text>

    <rect x="592" y="48" width="188" height="320" rx="14" fill="var(--mlab-eosin-bg)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="686" y="68" text-anchor="middle" font-size="10.5" font-weight="800" fill="var(--mlab-eosin)">BLOOD / INTERSTITIUM</text>
    <text x="686" y="82" text-anchor="middle" font-size="9" font-weight="600" fill="var(--mlab-muted)">Serum K⁺ · Na⁺ · Ca²⁺</text>

    <!-- Phospholipid Bilayer Walls -->
    ${leftMembrane}
    ${rightMembrane}

    <!-- Embedded Transmembrane Protein Targets + High-Contrast Label Pills -->
    <!-- 1. NKCC2 Cotransporter (left wall) -->
    <rect x="200" y="118" width="38" height="60" rx="10" fill="url(#mlab-ic-nkcc)" stroke="#1e3a8a" stroke-width="1.5"/>
    ${pillLabel(219, 111, 'NKCC2', 52, 'var(--mlab-anchor)', 'var(--mlab-anchor)')}

    <!-- 2. ROMK Potassium Channel (left wall) -->
    <rect x="202" y="218" width="34" height="44" rx="9" fill="#6d28d9" stroke="#3b0764" stroke-width="1.4"/>
    ${pillLabel(219, 211, 'ROMK', 46, 'var(--mlab-hema)', 'var(--mlab-hema)')}

    <!-- 3. Paracellular Junction (left bottom) -->
    <rect x="206" y="308" width="26" height="30" rx="6" fill="var(--mlab-amber-bg)" stroke="var(--mlab-amber)" stroke-width="1.5" stroke-dasharray="4 3"/>
    ${pillLabel(219, 355, 'Paracellular', 68, 'var(--mlab-amber)', 'var(--mlab-amber)')}

    <!-- 4. Insulin / Beta-2 Receptor (right top) -->
    <rect x="560" y="98" width="38" height="46" rx="10" fill="#0f766e" stroke="#134e4a" stroke-width="1.5"/>
    ${pillLabel(579, 91, 'Insulin R', 56, 'var(--mlab-green)', 'var(--mlab-green)')}

    <!-- 5. Na+/K+-ATPase Pump (right middle) -->
    <rect x="558" y="182" width="42" height="64" rx="12" fill="url(#mlab-ic-pump)" stroke="#3b0764" stroke-width="1.5"/>
    ${pillLabel(579, 175, 'Na⁺/K⁺-ATPase', 84, 'var(--mlab-hema)', 'var(--mlab-hema)')}

    <!-- 6. NCX Na+/Ca2+ Exchanger (right bottom) -->
    <rect x="560" y="276" width="38" height="52" rx="10" fill="#a16207" stroke="#713f12" stroke-width="1.5"/>
    ${pillLabel(579, 269, 'NCX (Na/Ca)', 74, 'var(--mlab-amber)', 'var(--mlab-amber)')}

    <!-- Dynamic Ion Flows & Docked Drugs -->
    ${nkccIons}
    ${romkParaIons}
    ${pumpIons}
    ${ncxIons}
    ${furoDrug}
    ${insDrug}
    ${digDrug}

    <!-- Bottom Compartment Outcome Bar (uses defined --mlab-surface for guaranteed light/dark contrast) -->
    <rect x="20" y="382" width="760" height="46" rx="12" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="38" y="401" font-size="10" font-weight="800" fill="var(--mlab-ink)">DRUG TARGET:</text>
    <text x="38" y="417" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">${isFuro ? 'Furosemide → blocks NKCC2' : isIns ? 'Insulin → activates Na⁺/K⁺-ATPase' : isDig ? 'Digoxin → blocks Na⁺/K⁺-ATPase' : 'No drug · baseline ion pumps'}</text>

    <text x="292" y="401" font-size="10" font-weight="800" fill="var(--mlab-ink)">ELECTROLYTE SHIFT:</text>
    <text x="292" y="417" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">${isFuro ? '↑ Urine Na⁺, Cl⁻, K⁺, Ca²⁺, Mg²⁺' : isIns ? 'K⁺ moves Blood → Inside Cell' : isDig ? '↑ Intracellular Na⁺ → ↑↑ Intracellular Ca²⁺' : '3 Na⁺ out, 2 K⁺ in, Ca²⁺/Mg²⁺ saved'}</text>

    <text x="572" y="401" font-size="10" font-weight="800" fill="${badge.color}">CLINICAL RESULT:</text>
    <text x="572" y="417" font-size="9.5" font-weight="700" fill="var(--mlab-ink)">${isFuro ? 'Diuresis · ↓ Ca²⁺ · ↓ K⁺' : isIns ? 'Rapid ↓ Serum K⁺ (safe ECG)' : isDig ? '↑ Cardiac contractility (inotropy)' : 'Normal volume &amp; resting potential'}</text>
  </svg>`;
}

function renderStarlingPerfusionSvg({ mode = 'normal', step = 3, paused = false }) {
  const isHf = mode === 'hf';
  const isNeph = mode === 'nephrotic';
  const isSepsis = mode === 'sepsis';
  const isEdema = isHf || isNeph || isSepsis;

  const pcArt = isHf ? 48 : isSepsis ? 34 : 35;
  const pcVen = isHf ? 32 : isSepsis ? 16 : 15;
  const piC = isNeph ? 12 : isSepsis ? 18 : 25;
  const netArt = pcArt - piC;
  const netVen = pcVen - piC;

  // Endothelial cells lining top & bottom capillary walls (wider gaps in sepsis!)
  const gapW = isSepsis ? 14 : 4;
  const endoSegments = [168, 240, 312, 384, 456, 528];
  const endoWall = (y, isTop) =>
    endoSegments
      .map((x) => {
        const w = 68 - gapW;
        const ny = isTop ? y + 4 : y + 4;
        return `<rect x="${x}" y="${y}" width="${w}" height="8" rx="4" fill="url(#mlab-sp-endo)" stroke="#8b3a50" stroke-width="1"/>
          <ellipse cx="${x + w / 2}" cy="${ny}" rx="7" ry="2.2" fill="#5e2744" opacity="0.72"/>`;
      })
      .join('');

  // Biconcave RBCs flowing left→right across the capillary lumen (crimson → venous blue)
  const rbcSpecs = [
    { x: 184, y: 175, c: '#d92b3a', delay: '0s' },
    { x: 256, y: 188, c: '#d13046', delay: '0.28s' },
    { x: 332, y: 173, c: '#a43b68', delay: '0.56s' },
    { x: 408, y: 187, c: '#6e498d', delay: '0.84s' },
    { x: 486, y: 176, c: '#445aa8', delay: '1.12s' },
    { x: 558, y: 186, c: '#3b5b9a', delay: '1.4s' },
  ];
  const rbcSvg = rbcSpecs
    .map(
      (r) => `<g class="mlab-anim-drift" style="animation-delay:${r.delay}">
        <ellipse cx="${r.x}" cy="${r.y}" rx="12" ry="6.5" fill="${r.c}" stroke="#591220" stroke-width="1"/>
        <ellipse cx="${r.x}" cy="${r.y}" rx="5.5" ry="2.4" fill="#ffffff" opacity="0.28"/>
      </g>`,
    )
    .join('');

  // Plasma albumin proteins (golden spheres inside capillary — fewer in nephrotic, leaking out in sepsis!)
  const albPositions = isNeph
    ? [
        { x: 224, y: 170 },
        { x: 454, y: 192 },
      ]
    : [
        { x: 210, y: 192 },
        { x: 288, y: 170 },
        { x: 368, y: 192 },
        { x: 446, y: 170 },
        { x: 522, y: 191 },
        { x: 582, y: 172 },
      ];
  const albSvg = albPositions
    .map(
      (a, i) => `<g class="mlab-anim-drift" style="animation-delay:${(i * 0.22).toFixed(2)}s">
        <circle cx="${a.x}" cy="${a.y}" r="4.8" fill="#eab308" stroke="#92400e" stroke-width="1"/>
      </g>`,
    )
    .join('');

  // Leaked albumin in interstitial space during Sepsis
  const leakedAlbSvg =
    isSepsis && step >= 1
      ? [
          { x: 238, y: 242 },
          { x: 310, y: 266 },
          { x: 382, y: 248 },
          { x: 452, y: 260 },
        ]
          .map(
            (a, i) => `<g class="mlab-anim-drift" style="animation-delay:${(i * 0.3).toFixed(2)}s">
              <circle cx="${a.x}" cy="${a.y}" r="4.5" fill="#eab308" stroke="#92400e" stroke-width="1"/>
            </g>`,
          )
          .join('')
      : '';

  // Tissue cells in the interstitial space (pushed wider apart when edema fluid accumulates!)
  const spread = isEdema && step >= 1 ? 10 : 0;
  const cells = [
    { x: 224 - spread, y: 312 + spread * 0.5 },
    { x: 318, y: 320 + spread * 0.6 },
    { x: 416 + spread * 0.4, y: 314 + spread * 0.5 },
    { x: 512 + spread, y: 318 + spread * 0.5 },
  ];
  const cellsSvg = cells
    .map(
      (c, i) => `<g>
        <path d="M${c.x - 30} ${c.y - 14} C${c.x - 24} ${c.y - 28}, ${c.x + 22} ${c.y - 28}, ${c.x + 30} ${c.y - 12} C${c.x + 36} ${c.y + 4}, ${c.x + 26} ${c.y + 24}, ${c.x} ${c.y + 26} C${c.x - 24} ${c.y + 26}, ${c.x - 36} ${c.y + 6}, ${c.x - 30} ${c.y - 14} Z"
              fill="url(#mlab-sp-cell)" stroke="#9d5c74" stroke-width="1.4"/>
        <ellipse cx="${c.x + (i % 2 ? -3 : 4)}" cy="${c.y - 1}" rx="11" ry="8" fill="url(#mlab-sp-nuc)" stroke="#3b2c66" stroke-width="1"/>
        <circle cx="${c.x + (i % 2 ? -1 : 6)}" cy="${c.y - 3}" r="2.2" fill="#e9e4ff" opacity="0.5"/>
      </g>`,
    )
    .join('');

  // Filtration (outward) & reabsorption (inward) Starling arrows
  const showFilt = step >= 1;
  const showReabs = step >= 3;
  const filtStroke = isHf || isSepsis ? 3.4 : 2.2;
  const filtArrows = showFilt
    ? `<g class="mlab-anim-flow-dash">
        <path d="M235 206 V258" stroke="#dc2626" stroke-width="${filtStroke}" stroke-dasharray="6 4" marker-end="url(#mlab-sp-arr-out)"/>
        <path d="M308 206 V258" stroke="#dc2626" stroke-width="${filtStroke}" stroke-dasharray="6 4" marker-end="url(#mlab-sp-arr-out)"/>
        ${isEdema ? `<path d="M380 206 V262" stroke="#dc2626" stroke-width="${filtStroke}" stroke-dasharray="6 4" marker-end="url(#mlab-sp-arr-out)"/>` : ''}
      </g>`
    : '';
  const reabsArrows =
    showReabs && !isHf && !isSepsis
      ? `<g class="mlab-anim-flow-dash">
          <path d="M462 258 V208" stroke="#2563eb" stroke-width="${isNeph ? 1.4 : 2.3}" stroke-dasharray="6 4" opacity="${isNeph ? 0.45 : 0.92}" marker-end="url(#mlab-sp-arr-in)"/>
          <path d="M532 258 V208" stroke="#2563eb" stroke-width="${isNeph ? 1.4 : 2.3}" stroke-dasharray="6 4" opacity="${isNeph ? 0.45 : 0.92}" marker-end="url(#mlab-sp-arr-in)"/>
        </g>`
      : showReabs && isHf
        ? `<g class="mlab-anim-flow-dash"><path d="M462 206 V256" stroke="#dc2626" stroke-width="2.6" stroke-dasharray="6 4" marker-end="url(#mlab-sp-arr-out)"/></g>`
        : '';

  const fluidBg = isSepsis ? 'var(--mlab-amber-bg)' : isEdema ? 'var(--mlab-fluid-bot)' : 'var(--mlab-fluid-top)';
  const badgeText = isHf
    ? 'EDEMA · ↑ Pc (Transudate)'
    : isNeph
      ? 'EDEMA · ↓ Albumin πc (Transudate)'
      : isSepsis
        ? 'EDEMA · Leaky Wall (Exudate)'
        : 'BALANCED · Healthy Tissue';
  const badgeInk = isEdema ? 'var(--mlab-eosin)' : 'var(--mlab-green)';
  const badgeBg = isEdema ? 'var(--mlab-eosin-bg)' : 'var(--mlab-green-bg)';

  return `<svg class="mlab-svg${paused ? ' mlab-paused' : ''}" viewBox="0 0 800 440" role="img" aria-label="Realistic capillary blood flow, interstitial fluid space, tissue cells, lymphatics, and target organ perfusion">
    <title>Capillary Blood Flow, Interstitial Space and Organ Perfusion</title>
    <defs>
      <linearGradient id="mlab-sp-lumen" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#e03131" stop-opacity="0.34"/>
        <stop offset="50%" stop-color="#9c3675" stop-opacity="0.28"/>
        <stop offset="100%" stop-color="#3b5b9a" stop-opacity="0.34"/>
      </linearGradient>
      <linearGradient id="mlab-sp-endo" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#f7c8d0"/>
        <stop offset="55%" stop-color="#e69aaa"/>
        <stop offset="100%" stop-color="#c46b82"/>
      </linearGradient>
      <radialGradient id="mlab-sp-cell" cx="35%" cy="30%" r="70%">
        <stop offset="0%" stop-color="#fce4ec"/>
        <stop offset="55%" stop-color="#f2b8c9"/>
        <stop offset="100%" stop-color="#d489a1"/>
      </radialGradient>
      <radialGradient id="mlab-sp-nuc" cx="35%" cy="30%" r="65%">
        <stop offset="0%" stop-color="#8b7cc8"/>
        <stop offset="55%" stop-color="#5a4999"/>
        <stop offset="100%" stop-color="#352866"/>
      </radialGradient>
      <linearGradient id="mlab-sp-heart" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#f06565"/>
        <stop offset="55%" stop-color="#c92a2a"/>
        <stop offset="100%" stop-color="#7f1d1d"/>
      </linearGradient>
      <linearGradient id="mlab-sp-organ" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#6b8fd4"/>
        <stop offset="55%" stop-color="#3b5b9a"/>
        <stop offset="100%" stop-color="#1e3566"/>
      </linearGradient>
      <marker id="mlab-sp-arr-out" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#dc2626"/>
      </marker>
      <marker id="mlab-sp-arr-in" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#2563eb"/>
      </marker>
      <marker id="mlab-sp-arr-lym" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M1 1.5 L8.5 5 L1 8.5 Z" fill="#15803d"/>
      </marker>
    </defs>

    <!-- Archival canvas & header -->
    <rect x="0" y="0" width="800" height="440" fill="var(--mlab-bg)"/>
    <text x="20" y="28" font-size="13" font-weight="800" fill="var(--mlab-ink)">MICROCIRCULATION · BLOOD FLOW, INTERSTITIAL SPACE &amp; TARGET ORGANS</text>
    <rect x="526" y="11" width="254" height="24" rx="12" fill="${badgeBg}" stroke="${badgeInk}" stroke-width="1"/>
    <text x="653" y="27" text-anchor="middle" font-size="10.8" font-weight="800" fill="${badgeInk}">${badgeText}</text>

    <!-- Source Organ (Left Heart / Arterial Supply) -->
    <g transform="translate(22, 118)">
      <rect x="0" y="0" width="122" height="128" rx="16" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
      <text x="61" y="20" text-anchor="middle" font-size="10" font-weight="800" fill="var(--mlab-eosin)">FROM LEFT HEART</text>
      <!-- Arteriole in cross-section: thick smooth-muscle media around a narrow lumen -->
      <circle cx="61" cy="60" r="31" fill="#f8e7dc" stroke="#c9a48a" stroke-width="1"/>
      <circle cx="61" cy="60" r="25" fill="#d9707a" stroke="#9f3a46" stroke-width="1"/>
      ${[0, 30, 60, 90, 120, 150].map((a) => `<ellipse cx="61" cy="60" rx="21" ry="3.2" transform="rotate(${a} 61 60)" fill="none" stroke="#b44a57" stroke-width=".7" opacity=".6"/>`).join('')}
      <circle cx="61" cy="60" r="13" fill="#fff0f0" stroke="#7f1d1d" stroke-width="1.2"/>
      <circle cx="58" cy="58" r="5" fill="#c92a2a"/><circle cx="58" cy="58" r="2" fill="#e88c8c"/>
      <circle cx="65" cy="63" r="4.5" fill="#c92a2a"/><circle cx="65" cy="63" r="1.8" fill="#e88c8c"/>
      <text x="61" y="106" text-anchor="middle" font-size="10" font-weight="700" fill="var(--mlab-ink)">Arteriole Inflow</text>
      <text x="61" y="120" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">O₂-rich · Pc ${pcArt} mmHg</text>
    </g>

    <!-- Destination Organ / Venous Return -->
    <g transform="translate(652, 118)">
      <rect x="0" y="0" width="128" height="128" rx="16" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
      <text x="64" y="20" text-anchor="middle" font-size="10" font-weight="800" fill="var(--mlab-anchor)">TO VEINS &amp; HEART</text>
      <!-- Venule in cross-section: thin wall, wide lumen of deoxygenated blood -->
      <ellipse cx="64" cy="60" rx="34" ry="28" fill="#eef1f8" stroke="#7d8cb5" stroke-width="1"/>
      <ellipse cx="64" cy="60" rx="30" ry="24" fill="#dfe6f6" stroke="#3b5b9a" stroke-width="1.4"/>
      <circle cx="54" cy="56" r="5.5" fill="#8a2a3a"/><circle cx="54" cy="56" r="2.2" fill="#b86a78"/>
      <circle cx="68" cy="66" r="5.5" fill="#8a2a3a"/><circle cx="68" cy="66" r="2.2" fill="#b86a78"/>
      <circle cx="76" cy="52" r="5" fill="#8a2a3a"/><circle cx="76" cy="52" r="2" fill="#b86a78"/>
      <text x="64" y="106" text-anchor="middle" font-size="10" font-weight="700" fill="var(--mlab-ink)">Venule Outflow</text>
      <text x="64" y="120" text-anchor="middle" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">Pc ${pcVen} · πc ${piC} mmHg</text>
    </g>

    <!-- Interstitial Space & Living Parenchymal Tissue Bed (Lung / Muscle / Kidney interstitium) -->
    <rect x="164" y="210" width="468" height="162" rx="16" fill="${fluidBg}" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="312" y="230" font-size="10.2" font-weight="800" fill="var(--mlab-ink)">INTERSTITIAL SPACE</text>
    <text x="312" y="244" font-size="9" font-weight="600" fill="var(--mlab-muted)">fluid + matrix</text>
    <text x="312" y="259" font-size="9.5" font-weight="800" fill="${badgeInk}">${isEdema ? 'Fluid pushes cells apart' : 'Thin, drained fluid film'}</text>

    <!-- Capillary Lumen & Endothelial Walls -->
    <rect x="144" y="160" width="508" height="44" fill="url(#mlab-sp-lumen)"/>
    <path d="M150 182 H646" stroke="#ffffff" stroke-width="1.6" stroke-dasharray="10 10" opacity="0.38" class="mlab-anim-flow-dash"/>
    ${endoWall(152, true)}
    ${endoWall(204, false)}
    ${rbcSvg}
    ${albSvg}
    ${leakedAlbSvg}

    <!-- Tissue Cells bathing in interstitial fluid -->
    ${cellsSvg}
    <text x="372" y="362" text-anchor="middle" font-size="10" font-weight="700" fill="var(--mlab-ink)">Organ Parenchymal Cells (nucleated cells receiving O₂ &amp; glucose from interstitial fluid)</text>

    <!-- Starling Filtration & Reabsorption Arrows -->
    ${filtArrows}
    ${reabsArrows}

    <!-- Lymphatic Drainage Capillary (bottom right) -->
    <g transform="translate(554, 242)">
      <path d="M12 8 C12 2, 22 2, 22 8 V96 H12 Z" fill="var(--mlab-green-bg)" stroke="var(--mlab-green)" stroke-width="1.5"/>
      <path d="M17 88 V18" stroke="var(--mlab-green)" stroke-width="2" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-sp-arr-lym)"/>
      <text x="30" y="42" font-size="9.5" font-weight="800" fill="var(--mlab-green)">Lymphatic</text>
      <text x="30" y="54" font-size="9" font-weight="600" fill="var(--mlab-muted)">Drains extra</text>
      <text x="30" y="65" font-size="9" font-weight="600" fill="var(--mlab-muted)">fluid &amp; protein</text>
    </g>

    <!-- Top Callout Bar (Clean margin annotations with pinpoint dots — zero overlap!) -->
    <g>
      <circle cx="256" cy="188" r="3" fill="#c92a2a" stroke="#ffffff" stroke-width="1.2"/>
      <polyline points="256,185 256,88 228,88" fill="none" stroke="var(--mlab-muted)" stroke-width="1.2"/>
      <text x="222" y="84" text-anchor="end" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Red Blood Cells (RBCs)</text>
      <text x="222" y="97" text-anchor="end" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">Crimson O₂ → venous blue</text>

      <circle cx="368" cy="192" r="3" fill="#ca8a04" stroke="#ffffff" stroke-width="1.2"/>
      <polyline points="368,189 368,88 394,88" fill="none" stroke="var(--mlab-muted)" stroke-width="1.2"/>
      <text x="400" y="84" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">Plasma Albumin (πc = ${piC} mmHg)</text>
      <text x="400" y="97" font-size="9.5" font-weight="600" fill="var(--mlab-muted)">Oncotic sponge holding water in blood</text>

      <circle cx="546" cy="156" r="3" fill="#9d174d" stroke="#ffffff" stroke-width="1.2"/>
      <polyline points="546,153 546,124 540,124" fill="none" stroke="var(--mlab-muted)" stroke-width="1.2"/>
      <text x="534" y="121" text-anchor="end" font-size="10" font-weight="700" fill="var(--mlab-ink)">Capillary Endothelium</text>
      <text x="534" y="133" text-anchor="end" font-size="9" font-weight="600" fill="var(--mlab-muted)">${isSepsis ? 'Wide leaky gaps (↑ Kf)' : 'Tight junctions block albumin'}</text>
    </g>

    <!-- Bottom Live Starling Telemetry Strip -->
    <rect x="20" y="386" width="760" height="42" rx="12" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="38" y="405" font-size="10" font-weight="800" fill="var(--mlab-eosin)">ARTERIOLAR NET: ${netArt >= 0 ? `+${netArt}` : netArt} mmHg</text>
    <text x="38" y="419" font-size="9" font-weight="600" fill="var(--mlab-muted)">Pc (${pcArt}) − πc (${piC}) → ${netArt > 0 ? 'Filtration OUT' : 'Reabsorption IN'}</text>

    <text x="290" y="405" font-size="10" font-weight="800" fill="var(--mlab-anchor)">VENULAR NET: ${netVen >= 0 ? `+${netVen}` : netVen} mmHg</text>
    <text x="290" y="419" font-size="9" font-weight="600" fill="var(--mlab-muted)">Pc (${pcVen}) − πc (${piC}) → ${netVen > 0 ? 'Still leaking OUT!' : 'Reabsorption IN'}</text>

    <text x="545" y="405" font-size="10" font-weight="800" fill="${badgeInk}">ORGAN RESULT:</text>
    <text x="545" y="419" font-size="9.5" font-weight="700" fill="var(--mlab-ink)">${isHf ? 'Pulmonary crackles &amp; pitting edema' : isNeph ? 'Periorbital &amp; dependent edema' : isSepsis ? 'Protein-rich inflammatory swelling' : 'Healthy O₂ delivery, zero edema'}</text>
  </svg>`;
}

function renderNephronDiureticsSvg({ mode = 'loop', step = 3, paused = false }) {
  const isNormal = mode === 'normal';
  const isAceta = mode === 'acetazolamide';
  const isLoop = mode === 'loop';
  const isThiaz = mode === 'thiazide';
  const isKspar = mode === 'k-sparing';
  const showTarget = step >= 1 && !isNormal;
  const showIons = step >= 2;

  const meta = {
    normal: {
      badge: 'NORMAL NEPHRON · BALANCED',
      color: 'var(--mlab-green)',
      bg: 'var(--mlab-green-bg)',
      serumK: '4.1 mEq/L (Normal)',
      serumCa: '9.4 mg/dL (Normal)',
      bloodPh: '7.40 (Balanced)',
      urineOut: '1.5 L/day · Normal Na⁺',
      pearl: 'PCT 65% Na⁺ · TAL 25% · DCT 6% · CD 3%',
      spotX: 0, spotY: 0,
    },
    acetazolamide: {
      badge: 'ACETAZOLAMIDE · PCT CA-i',
      color: 'var(--mlab-amber)',
      bg: 'var(--mlab-amber-bg)',
      serumK: '↓ Hypokalemia',
      serumCa: 'Normal Ca²⁺',
      bloodPh: '↓ Acidosis (NAGMA)',
      urineOut: '↑ Alkaline urine (↑ HCO₃⁻)',
      pearl: 'Glaucoma, altitude sickness, IIH',
      spotX: 196, spotY: 146,
    },
    loop: {
      badge: 'FUROSEMIDE · TAL NKCC2-i',
      color: 'var(--mlab-eosin)',
      bg: 'var(--mlab-eosin-bg)',
      serumK: '↓↓ Hypokalemia',
      serumCa: '↓ Hypocalcemia ("Loops Lose")',
      bloodPh: '↑ Contraction Alkalosis',
      urineOut: '↑↑↑ Massive Na⁺/H₂O/Ca²⁺ loss',
      pearl: 'Edema (CHF/cirrhosis), ototoxicity',
      spotX: 294, spotY: 256,
    },
    thiazide: {
      badge: 'HCTZ · DCT NCC-i',
      color: 'var(--mlab-hema)',
      bg: 'var(--mlab-hema-bg)',
      serumK: '↓ Hypokalemia',
      serumCa: '↑ HYPERcalcemia (saves Ca²⁺!)',
      bloodPh: '↑ Metabolic Alkalosis',
      urineOut: '↑ Moderate Na⁺/Cl⁻ loss',
      pearl: 'HTN, Ca²⁺ kidney stones, nephrogenic DI',
      spotX: 382, spotY: 138,
    },
    'k-sparing': {
      badge: 'SPIRONOLACTONE / AMILORIDE · CD',
      color: 'var(--mlab-green)',
      bg: 'var(--mlab-green-bg)',
      serumK: '↑↑ HYPERkalemia!',
      serumCa: 'Normal Ca²⁺',
      bloodPh: '↓ Acidosis (H⁺ retained)',
      urineOut: 'Mild Na⁺ loss · K⁺ spared',
      pearl: 'CHF mortality ↓, cirrhosis ascites, Conn',
      spotX: 468, spotY: 236,
    },
  }[mode] || {
    badge: 'NORMAL NEPHRON · BALANCED',
    color: 'var(--mlab-green)',
    bg: 'var(--mlab-green-bg)',
    serumK: '4.1 mEq/L',
    serumCa: '9.4 mg/dL',
    bloodPh: '7.40',
    urineOut: '1.5 L/day',
    pearl: 'Segmental reabsorption',
    spotX: 0, spotY: 0,
  };

  const ionDot = (x, y, label, fill, anim = 'mlab-anim-drift', delay = '0s') => `
    <g class="${anim}" style="animation-delay:${delay}">
      <circle cx="${x}" cy="${y}" r="12.5" fill="${fill}" stroke="#ffffff" stroke-width="1.4"/>
      <text x="${x}" y="${y + 3.5}" text-anchor="middle" font-size="8.2" font-weight="800" fill="#ffffff">${label}</text>
    </g>`;

  const xMark = (x, y) => `
    <g class="mlab-anim-pulse">
      <circle cx="${x}" cy="${y}" r="13" fill="#dc2626" stroke="#ffffff" stroke-width="2"/>
      <text x="${x}" y="${y + 4.5}" text-anchor="middle" font-size="13" font-weight="900" fill="#ffffff">✕</text>
    </g>`;

  const activeIons = showIons
    ? isAceta
      ? `${ionDot(176, 188, 'HCO₃⁻', '#0f766e', 'mlab-anim-bounce', '0s')}
         ${ionDot(204, 214, 'Na⁺', '#c2410c', 'mlab-anim-drift', '0.2s')}
         ${ionDot(454, 344, 'HCO₃⁻', '#0f766e', 'mlab-anim-wash', '0.35s')}
         ${ionDot(484, 358, 'H₂O', '#2563eb', 'mlab-anim-wash', '0.5s')}`
      : isLoop
        ? `${ionDot(282, 212, 'Na⁺', '#c2410c', 'mlab-anim-bounce', '0s')}
           ${ionDot(312, 224, 'Cl⁻', '#0f766e', 'mlab-anim-bounce', '0.2s')}
           ${ionDot(314, 286, 'Ca²⁺', '#ca8a04', 'mlab-anim-wash', '0.35s')}
           ${ionDot(456, 336, 'K⁺', '#6d28d9', 'mlab-anim-wash', '0.45s')}
           ${ionDot(486, 358, 'H₂O', '#2563eb', 'mlab-anim-wash', '0.6s')}`
        : isThiaz
          ? `${ionDot(378, 178, 'Na⁺', '#c2410c', 'mlab-anim-bounce', '0s')}
             ${ionDot(406, 178, 'Cl⁻', '#0f766e', 'mlab-anim-bounce', '0.2s')}
             ${ionDot(352, 92, 'Ca²⁺', '#ca8a04', 'mlab-anim-drift', '0.3s')}
             ${ionDot(468, 352, 'K⁺', '#6d28d9', 'mlab-anim-wash', '0.5s')}`
          : isKspar
            ? `${ionDot(434, 232, 'K⁺', '#6d28d9', 'mlab-anim-pulse', '0s')}
               ${ionDot(434, 266, 'H⁺', '#b91c1c', 'mlab-anim-pulse', '0.25s')}
               ${ionDot(484, 348, 'Na⁺', '#c2410c', 'mlab-anim-wash', '0.4s')}
               ${ionDot(458, 362, 'H₂O', '#2563eb', 'mlab-anim-wash', '0.55s')}`
            : `${ionDot(176, 114, 'Na⁺', '#c2410c', 'mlab-anim-drift', '0s')}
               ${ionDot(212, 114, 'HCO₃⁻', '#0f766e', 'mlab-anim-drift', '0.2s')}
               ${ionDot(326, 250, 'Ca²⁺', '#ca8a04', 'mlab-anim-drift', '0.35s')}
               ${ionDot(422, 256, 'K⁺', '#6d28d9', 'mlab-anim-drift', '0.5s')}`
    : '';

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Nephron diuretics and tubular segment transporters animation">
    <defs>
      <marker id="mlab-nd-arr" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto">
        <path d="M0 1 L9 5 L0 9 Z" fill="#2563eb"/>
      </marker>
    </defs>

    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Anatomical Looping Nephron -->
    <rect x="16" y="16" width="516" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Nephron &amp; Diuretic Targets</text>
    <rect x="292" y="25" width="228" height="24" rx="12" fill="${meta.bg}"/>
    <text x="406" y="41" text-anchor="middle" font-size="10" font-weight="800" fill="${meta.color}">${escapeHtml(meta.badge)}</text>

    <!-- Cortex vs Medulla subtle horizon -->
    <line x1="28" y1="216" x2="520" y2="216" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="5 4"/>
    <text x="34" y="209" font-size="9" font-weight="700" fill="var(--mlab-muted)">CORTEX</text>
    <text x="34" y="230" font-size="9" font-weight="700" fill="var(--mlab-muted)">MEDULLA</text>

    <!-- Active segment spotlight halo -->
    ${showTarget && meta.spotX ? `<circle cx="${meta.spotX}" cy="${meta.spotY}" r="54" fill="${meta.bg}" stroke="${meta.color}" stroke-width="2" stroke-dasharray="5 3" class="mlab-anim-pulse"/>` : ''}

    <!-- Glomerulus & Bowman's Capsule -->
    <circle cx="88" cy="148" r="34" fill="var(--mlab-eosin-bg)" stroke="var(--mlab-eosin)" stroke-width="2.5"/>
    <path d="M70 144 C78 128 98 128 104 146 C96 164 78 164 70 144 Z" fill="#dc2626" opacity="0.72"/>
    <text x="88" y="196" text-anchor="middle" font-size="10" font-weight="800" fill="var(--mlab-ink)">Glomerulus</text>

    <!-- Nephron Tubule Path (PCT -> Thin Descending -> TAL -> DCT -> Collecting Duct) -->
    <path d="M122 148 C154 128 176 168 206 146 C224 132 230 166 230 208 L230 336 C230 364 294 364 294 336 L294 176 C294 134 336 124 382 142 C416 154 452 138 468 158 L468 378"
          fill="none" stroke="var(--mlab-well-border)" stroke-width="24" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M122 148 C154 128 176 168 206 146 C224 132 230 166 230 208 L230 336 C230 364 294 364 294 336 L294 176 C294 134 336 124 382 142 C416 154 452 138 468 158 L468 378"
          fill="none" stroke="var(--mlab-fluid-top)" stroke-width="18" stroke-linecap="round" stroke-linejoin="round"/>
    <!-- Animated filtrate stream -->
    <path d="M124 148 C154 128 176 168 206 146 C224 132 230 166 230 208 L230 336 C230 364 294 364 294 336 L294 176 C294 134 336 124 382 142 C416 154 452 138 468 158 L468 372"
          fill="none" stroke="#2563eb" stroke-width="2.6" stroke-dasharray="7 6" class="mlab-anim-flow-dash" marker-end="url(#mlab-nd-arr)"/>

    <!-- Segment Transporter Badges -->
    <!-- PCT: CA / NHE3 -->
    <rect x="148" y="84" width="96" height="26" rx="8" fill="${isAceta ? 'var(--mlab-amber-bg)' : 'var(--mlab-surface-2)'}" stroke="${isAceta ? 'var(--mlab-amber)' : 'var(--mlab-hema)'}" stroke-width="${isAceta ? '2' : '1.2'}"/>
    <text x="196" y="100" text-anchor="middle" font-size="9.5" font-weight="800" fill="${isAceta ? 'var(--mlab-amber)' : 'var(--mlab-ink)'}">PCT · CA / NHE3</text>
    ${showTarget && isAceta ? xMark(196, 146) : ''}

    <!-- TAL: NKCC2 -->
    <rect x="242" y="252" width="104" height="26" rx="8" fill="${isLoop ? 'var(--mlab-eosin-bg)' : 'var(--mlab-surface-2)'}" stroke="${isLoop ? 'var(--mlab-eosin)' : 'var(--mlab-hema)'}" stroke-width="${isLoop ? '2' : '1.2'}"/>
    <text x="294" y="268" text-anchor="middle" font-size="9.5" font-weight="800" fill="${isLoop ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">TAL · NKCC2</text>
    ${showTarget && isLoop ? xMark(294, 240) : ''}

    <!-- DCT: NCC -->
    <rect x="334" y="84" width="96" height="26" rx="8" fill="${isThiaz ? 'var(--mlab-hema-bg)' : 'var(--mlab-surface-2)'}" stroke="${isThiaz ? 'var(--mlab-hema)' : 'var(--mlab-hema)'}" stroke-width="${isThiaz ? '2' : '1.2'}"/>
    <text x="382" y="100" text-anchor="middle" font-size="9.5" font-weight="800" fill="${isThiaz ? 'var(--mlab-hema)' : 'var(--mlab-ink)'}">DCT · NCC</text>
    ${showTarget && isThiaz ? xMark(382, 138) : ''}

    <!-- Collecting Duct: ENaC / Aldo-R -->
    <rect x="404" y="188" width="114" height="26" rx="8" fill="${isKspar ? 'var(--mlab-green-bg)' : 'var(--mlab-surface-2)'}" stroke="${isKspar ? 'var(--mlab-green)' : 'var(--mlab-hema)'}" stroke-width="${isKspar ? '2' : '1.2'}"/>
    <text x="461" y="204" text-anchor="middle" font-size="9.2" font-weight="800" fill="${isKspar ? 'var(--mlab-green)' : 'var(--mlab-ink)'}">CD · ENaC / Aldo-R</text>
    ${showTarget && isKspar ? xMark(468, 236) : ''}

    <text x="262" y="384" text-anchor="middle" font-size="9.5" font-weight="700" fill="var(--mlab-muted)">Loop of Henle</text>
    <text x="468" y="402" text-anchor="middle" font-size="10.5" font-weight="800" fill="var(--mlab-anchor)">URINE OUT ↓</text>

    ${activeIons}

    <!-- RIGHT PANEL: Live Serum & Urine Telemetry -->
    <rect x="546" y="16" width="238" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="562" y="42" font-size="13.5" font-weight="800" fill="var(--mlab-ink)">Serum &amp; Urine Telemetry</text>
    <text x="562" y="59" font-size="10" fill="var(--mlab-muted)">Electrolyte &amp; acid-base shifts</text>

    <rect x="560" y="74" width="210" height="62" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="572" y="94" font-size="10" font-weight="700" fill="var(--mlab-muted)">SERUM POTASSIUM (K⁺)</text>
    <text x="572" y="120" font-size="14" font-weight="800" fill="${isKspar ? 'var(--mlab-green)' : isNormal ? 'var(--mlab-ink)' : 'var(--mlab-eosin)'}">${escapeHtml(meta.serumK)}</text>

    <rect x="560" y="148" width="210" height="62" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="572" y="168" font-size="10" font-weight="700" fill="var(--mlab-muted)">SERUM CALCIUM (Ca²⁺)</text>
    <text x="572" y="194" font-size="12.5" font-weight="800" fill="${isThiaz ? 'var(--mlab-hema)' : isLoop ? 'var(--mlab-eosin)' : 'var(--mlab-ink)'}">${escapeHtml(meta.serumCa)}</text>

    <rect x="560" y="222" width="210" height="62" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="572" y="242" font-size="10" font-weight="700" fill="var(--mlab-muted)">BLOOD ACID–BASE (pH)</text>
    <text x="572" y="268" font-size="13" font-weight="800" fill="${isAceta || isKspar ? 'var(--mlab-amber)' : isLoop || isThiaz ? 'var(--mlab-hema)' : 'var(--mlab-green)'}">${escapeHtml(meta.bloodPh)}</text>

    <rect x="560" y="296" width="210" height="112" rx="10" fill="${meta.bg}" stroke="${meta.color}" stroke-width="1.2"/>
    <text x="572" y="317" font-size="10" font-weight="800" fill="${meta.color}">URINE OUTPUT &amp; PEARL</text>
    <text x="572" y="340" font-size="11.5" font-weight="800" fill="var(--mlab-ink)">${escapeHtml(meta.urineOut)}</text>
    <text x="572" y="366" font-size="10.2" font-weight="700" fill="var(--mlab-muted)">Board Signature:</text>
    <text x="572" y="385" font-size="10.5" font-weight="700" fill="var(--mlab-ink)">${escapeHtml(meta.pearl)}</text>
  </svg>`;
}

function renderCardiacCycleSvg({ mode = 'normal', step = 2, paused = false }) {
  const isNormal = mode === 'normal';
  const isAs = mode === 'aortic-stenosis';
  const isMr = mode === 'mitral-regurg';
  const isHf = mode === 'heart-failure';

  // Phase cursor positions along Wiggers x-axis (x = 58 .. 494)
  const phases = [
    { x: 96, w: 68, name: 'Atrial Kick', mvOpen: true, avOpen: false, sound: isAs ? 'S4 (stiff LV)' : 'a wave' },
    { x: 164, w: 58, name: 'Isovol. Contraction', mvOpen: false, avOpen: false, sound: 'S1 ("lub")' },
    { x: 222, w: 102, name: 'Ventricular Ejection', mvOpen: false, avOpen: true, sound: isAs ? 'Harsh AS Diamond' : isMr ? 'MR Holosystolic' : 'Ejection' },
    { x: 324, w: 58, name: 'Isovol. Relaxation', mvOpen: false, avOpen: false, sound: 'S2 ("dub")' },
    { x: 382, w: 106, name: 'Rapid Filling', mvOpen: true, avOpen: false, sound: isHf || isMr ? 'S3 Gallop!' : 'Passive Filling' },
  ];
  const stepNum = Number(step);
  const stepIdx = Number.isFinite(stepNum) ? Math.max(0, Math.min(phases.length - 1, Math.trunc(stepNum))) : 2;
  const ph = phases[stepIdx];

  // Y mapping on Wiggers plot: 0 mmHg -> y=276, 180 mmHg -> y=78
  const py = (mmhg) => (276 - (mmhg / 180) * 198).toFixed(1);

  // LV pressure curve
  const lvPeak = isAs ? 176 : isHf ? 96 : isMr ? 114 : 122;
  const lvedp = isHf ? 24 : isAs ? 16 : isMr ? 15 : 8;
  const lvPath = `M58 ${py(lvedp - 2)} L116 ${py(lvedp)} L164 ${py(lvedp + 4)} L222 ${py(isAs ? 92 : 80)} Q274 ${py(lvPeak + 14)} 324 ${py(isAs ? 96 : 98)} L382 ${py(lvedp + 2)} Q434 ${py(lvedp - 3)} 490 ${py(lvedp - 1)}`;

  // Aortic pressure curve (with dicrotic notch at S2 x=324)
  const aoPeak = isAs ? 108 : isHf ? 94 : isMr ? 110 : 120;
  const aoDias = isHf ? 66 : 78;
  const aoPath = `M58 ${py(aoDias + 4)} L222 ${py(aoDias)} Q276 ${py(aoPeak + 6)} 324 ${py(aoPeak - 20)} L336 ${py(aoPeak - 12)} Q412 ${py(aoDias + 12)} 490 ${py(aoDias + 2)}`;

  // LA pressure curve (a, c, v waves — giant v wave in MR!)
  const vPeak = isMr ? 54 : isHf ? 28 : 14;
  const aPeak = isAs ? 22 : isHf ? 26 : 12;
  const laPath = `M58 ${py(8)} Q96 ${py(aPeak + 8)} 132 ${py(9)} Q176 ${py(14)} 214 ${py(8)} Q292 ${py(vPeak + 6)} 354 ${py(vPeak)} L398 ${py(isHf ? 20 : 7)} L490 ${py(isHf ? 22 : 8)}`;

  const badge = isAs
    ? { text: 'AORTIC STENOSIS · 70 mmHg GRADIENT', color: 'var(--mlab-eosin)', bg: 'var(--mlab-eosin-bg)', grad: '70 mmHg (Severe!)', murmur: 'Diamond systolic (R 2nd ICS)' }
    : isMr
      ? { text: 'MITRAL REGURG · GIANT LA V-WAVE', color: 'var(--mlab-amber)', bg: 'var(--mlab-amber-bg)', grad: '0 mmHg (LV → LA leak)', murmur: 'Holosystolic blowing (Apex)' }
      : isHf
        ? { text: 'SYSTOLIC HF · S3 + HIGH LVEDP', color: 'var(--mlab-eosin)', bg: 'var(--mlab-eosin-bg)', grad: '0 mmHg (Low EF)', murmur: 'S3 ventricular gallop' }
        : { text: 'NORMAL WIGGERS CARDIAC CYCLE', color: 'var(--mlab-green)', bg: 'var(--mlab-green-bg)', grad: '0 mmHg (Normal)', murmur: 'Crisp S1 & S2 (No murmur)' };

  // Animated Left Heart valve geometry (Right panel)
  const mvLeaflet = ph.mvOpen
    ? '<line x1="628" y1="162" x2="646" y2="194" stroke="#d97706" stroke-width="4" stroke-linecap="round"/><line x1="684" y1="162" x2="666" y2="194" stroke="#d97706" stroke-width="4" stroke-linecap="round"/>'
    : '<line x1="628" y1="162" x2="656" y2="162" stroke="#d97706" stroke-width="4" stroke-linecap="round"/><line x1="684" y1="162" x2="656" y2="162" stroke="#d97706" stroke-width="4" stroke-linecap="round"/>';
  const avLeaflet = ph.avOpen
    ? '<line x1="704" y1="158" x2="722" y2="128" stroke="#d97706" stroke-width="4" stroke-linecap="round"/><line x1="744" y1="158" x2="728" y2="128" stroke="#d97706" stroke-width="4" stroke-linecap="round"/>'
    : '<line x1="704" y1="158" x2="724" y2="158" stroke="#d97706" stroke-width="4" stroke-linecap="round"/><line x1="744" y1="158" x2="724" y2="158" stroke="#d97706" stroke-width="4" stroke-linecap="round"/>';

  const flowArrow = ph.avOpen
    ? `<path d="M686 218 Q716 184 724 114" fill="none" stroke="#dc2626" stroke-width="3.6" stroke-dasharray="6 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-cc-red)"/>${isMr ? '<path d="M656 206 L656 128" fill="none" stroke="#f59e0b" stroke-width="3.4" stroke-dasharray="5 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-cc-amb)"/>' : ''}`
    : ph.mvOpen
      ? '<path d="M656 124 L656 216" fill="none" stroke="#2563eb" stroke-width="3.4" stroke-dasharray="6 4" class="mlab-anim-flow-dash" marker-end="url(#mlab-cc-blu)"/>'
      : '';

  return `<svg viewBox="0 0 800 440" class="mlab-svg ${paused ? 'mlab-paused' : ''}" role="img" aria-label="Cardiac cycle Wiggers pressure curves and valve sounds animation">
    <defs>
      <marker id="mlab-cc-red" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="#dc2626"/></marker>
      <marker id="mlab-cc-blu" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="#2563eb"/></marker>
      <marker id="mlab-cc-amb" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto"><path d="M0 1 L9 5 L0 9 Z" fill="#f59e0b"/></marker>
    </defs>

    <rect x="0" y="0" width="800" height="440" rx="16" fill="var(--mlab-bg)"/>

    <!-- LEFT PANEL: Wiggers Pressure & Sound Curves -->
    <rect x="16" y="16" width="510" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="34" y="42" font-size="14" font-weight="800" fill="var(--mlab-ink)">Wiggers Diagram</text>
    <rect x="278" y="25" width="234" height="24" rx="12" fill="${badge.bg}"/>
    <text x="395" y="41" text-anchor="middle" font-size="9.5" font-weight="800" fill="${badge.color}">${escapeHtml(badge.text)}</text>

    <!-- Plot area -->
    <rect x="56" y="64" width="446" height="224" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <!-- Active phase highlight band -->
    <rect x="${ph.x}" y="66" width="${ph.w}" height="220" rx="6" fill="${badge.bg}" opacity="0.72"/>
    <text x="${ph.x + ph.w / 2}" y="80" text-anchor="middle" font-size="9" font-weight="800" fill="${badge.color}">${escapeHtml(ph.name)}</text>

    <!-- Horizontal pressure gridlines (40, 80, 120, 160 mmHg) -->
    ${[40, 80, 120, 160].map((v) => `
      <line x1="58" y1="${py(v)}" x2="498" y2="${py(v)}" stroke="var(--mlab-rule)" stroke-width="1" stroke-dasharray="3 3"/>
      <text x="50" y="${Number(py(v)) + 3}" text-anchor="end" font-size="9" font-weight="700" fill="var(--mlab-muted)">${v}</text>`).join('')}

    <!-- S1 & S2 vertical markers -->
    <line x1="164" y1="68" x2="164" y2="338" stroke="var(--mlab-ink)" stroke-width="1.4" stroke-dasharray="4 3" opacity="0.55"/>
    <line x1="324" y1="68" x2="324" y2="338" stroke="var(--mlab-ink)" stroke-width="1.4" stroke-dasharray="4 3" opacity="0.55"/>

    <!-- Curves: Aorta (red), LV (blue), LA (amber) -->
    <path d="${aoPath}" fill="none" stroke="#dc2626" stroke-width="2.6" stroke-linecap="round"/>
    <path d="${lvPath}" fill="none" stroke="#2563eb" stroke-width="3" stroke-linecap="round"/>
    <path d="${laPath}" fill="none" stroke="#d97706" stroke-width="2.4" stroke-linecap="round"/>

    <!-- Curve labels -->
    <text x="488" y="${Number(py(aoDias + 10)) - 6}" text-anchor="end" font-size="9.5" font-weight="800" fill="#dc2626">Aorta</text>
    <text x="272" y="${Number(py(lvPeak)) - 6}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#2563eb">LV (${lvPeak})</text>
    <text x="358" y="${Number(py(vPeak)) - 7}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#d97706">${isMr ? 'Giant V-wave!' : 'LA (a/c/v)'}</text>

    <!-- Phonocardiogram Sound Strip beneath Wiggers plot -->
    <rect x="56" y="302" width="446" height="58" rx="10" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <line x1="68" y1="331" x2="490" y2="331" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <!-- S1 spike -->
    <line x1="164" y1="312" x2="164" y2="350" stroke="var(--mlab-ink)" stroke-width="3.2" stroke-linecap="round"/>
    <text x="164" y="310" text-anchor="middle" font-size="9.5" font-weight="800" fill="var(--mlab-ink)">S1</text>
    <!-- S2 spike -->
    <line x1="324" y1="314" x2="324" y2="348" stroke="var(--mlab-ink)" stroke-width="3" stroke-linecap="round"/>
    <text x="324" y="310" text-anchor="middle" font-size="9.5" font-weight="800" fill="var(--mlab-ink)">S2</text>
    ${isAs ? '<path d="M180 331 L248 313 L314 331 L248 349 Z" fill="var(--mlab-eosin-bg)" stroke="var(--mlab-eosin)" stroke-width="1.6"/><text x="108" y="318" text-anchor="middle" font-size="9" font-weight="800" fill="var(--mlab-eosin)">S4</text><line x1="108" y1="322" x2="108" y2="340" stroke="var(--mlab-eosin)" stroke-width="2.6"/>' : ''}
    ${isMr ? '<rect x="168" y="318" width="152" height="26" rx="4" fill="var(--mlab-amber-bg)" stroke="var(--mlab-amber)" stroke-width="1.5"/>' : ''}
    ${isHf || isMr ? '<line x1="408" y1="320" x2="408" y2="342" stroke="var(--mlab-eosin)" stroke-width="2.8"/><text x="408" y="315" text-anchor="middle" font-size="9" font-weight="800" fill="var(--mlab-eosin)">S3</text>' : ''}

    <!-- Bottom Legend bar -->
    <g transform="translate(56, 374)">
      <rect x="0" y="0" width="446" height="34" rx="9" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
      <circle cx="18" cy="17" r="5" fill="#dc2626"/><text x="28" y="20.5" font-size="10" font-weight="700" fill="var(--mlab-ink)">Aortic Pressure</text>
      <circle cx="146" cy="17" r="5" fill="#2563eb"/><text x="156" y="20.5" font-size="10" font-weight="700" fill="var(--mlab-ink)">LV Pressure</text>
      <circle cx="256" cy="17" r="5" fill="#d97706"/><text x="266" y="20.5" font-size="10" font-weight="700" fill="var(--mlab-ink)">LA Pressure &amp; Valves</text>
    </g>

    <!-- RIGHT PANEL: Synchronized 2-Chamber Left Heart + Valve States + Hemodynamics -->
    <rect x="542" y="16" width="242" height="408" rx="14" fill="var(--mlab-surface)" stroke="var(--mlab-rule)" stroke-width="1.2"/>
    <text x="558" y="42" font-size="13.5" font-weight="800" fill="var(--mlab-ink)">Left Heart Valves</text>
    <text x="558" y="59" font-size="10" fill="var(--mlab-muted)">Phase: ${escapeHtml(ph.name)}</text>

    <!-- 2-Chamber Left Heart Schematic -->
    <rect x="556" y="70" width="214" height="196" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <!-- Aorta outflow trunk -->
    <path d="M704 158 L704 90 C704 78 744 78 744 90 L744 158" fill="var(--mlab-eosin-bg)" stroke="var(--mlab-myo-stroke)" stroke-width="2.4"/>
    <text x="724" y="102" text-anchor="middle" font-size="9.5" font-weight="800" fill="var(--mlab-ink)">Aorta</text>
    <!-- LA chamber -->
    <rect x="614" y="96" width="84" height="66" rx="22" fill="var(--mlab-myo)" stroke="var(--mlab-myo-stroke)" stroke-width="2.2"/>
    <text x="656" y="128" text-anchor="middle" font-size="11.5" font-weight="800" fill="var(--mlab-ink)">LA</text>
    <!-- LV chamber -->
    <path d="M612 162 L744 162 C748 214 726 254 678 256 C630 254 608 214 612 162 Z" fill="var(--mlab-myo)" stroke="var(--mlab-myo-stroke)" stroke-width="2.6"/>
    <text x="678" y="238" text-anchor="middle" font-size="12" font-weight="800" fill="var(--mlab-ink)">LV</text>
    <!-- Animated Mitral & Aortic Valve Leaflets -->
    ${mvLeaflet}
    ${avLeaflet}
    ${flowArrow}

    <!-- Valve Status Pills -->
    <text x="572" y="156" font-size="8.8" font-weight="800" fill="var(--mlab-amber)">MV:</text>
    <text x="572" y="168" font-size="8.8" font-weight="800" fill="${ph.mvOpen ? 'var(--mlab-green)' : 'var(--mlab-eosin)'}">${ph.mvOpen ? 'OPEN' : 'SHUT'}</text>
    <text x="748" y="156" font-size="8.8" font-weight="800" fill="var(--mlab-amber)">AV:</text>
    <text x="748" y="168" font-size="8.8" font-weight="800" fill="${ph.avOpen ? 'var(--mlab-green)' : 'var(--mlab-eosin)'}">${ph.avOpen ? 'OPEN' : 'SHUT'}</text>

    <!-- Hemodynamics Readout -->
    <rect x="556" y="278" width="214" height="132" rx="11" fill="var(--mlab-surface-2)" stroke="var(--mlab-rule)" stroke-width="1"/>
    <text x="568" y="298" font-size="10" font-weight="800" fill="var(--mlab-muted)">LIVE HEMODYNAMICS</text>
    <text x="568" y="319" font-size="10.2" fill="var(--mlab-muted)">LVEDP: <tspan font-weight="800" fill="var(--mlab-ink)">${lvedp} mmHg</tspan></text>
    <text x="568" y="339" font-size="10.2" fill="var(--mlab-muted)">Systolic Gradient: <tspan font-weight="800" fill="${badge.color}">${escapeHtml(badge.grad)}</tspan></text>
    <text x="568" y="362" font-size="10.2" fill="var(--mlab-muted)">Current Phase Sound:</text>
    <text x="568" y="378" font-size="12" font-weight="800" fill="${badge.color}">${escapeHtml(ph.sound)}</text>
    <text x="568" y="398" font-size="9.6" font-weight="700" fill="var(--mlab-ink)">${escapeHtml(badge.murmur)}</text>
  </svg>`;
}

/* ==========================================================================
   Runtime State & Clean Teardown
   ========================================================================== */

function prefersReducedMotion() {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
}

const labState = {
  sceneId: MOTION_SCENES[0].id,
  mode: MOTION_SCENES[0].defaultMode,
  step: MOTION_SCENES[0].defaultStep,
  conc: MOTION_SCENES[0].defaultConc ?? 60,
  speed: 1,
  spotlightMoving: false,
  playing: false,
  motionPaused: prefersReducedMotion(),
};

let playTimer = null;
let hashHandler = null;
let activeHost = null;

function clearTimers() {
  if (playTimer) {
    clearInterval(playTimer);
    playTimer = null;
  }
  if (hashHandler && typeof window !== 'undefined') {
    window.removeEventListener('hashchange', hashHandler);
    hashHandler = null;
  }
}

/** Public teardown called on Practice tab switches or navigation away from Practice. */
let lab3dInstance = null;

export function stopMotionLab() {
  clearTimers();
  labState.playing = false;
  activeHost = null;
  if (lab3dInstance) {
    lab3dInstance.destroy?.();
    lab3dInstance = null;
  }
}

function currentScene() {
  return MOTION_SCENES.find((s) => s.id === labState.sceneId) || MOTION_SCENES[0];
}

function currentSpeedMeta() {
  return MOTION_SPEEDS.find((s) => s.value === labState.speed) || MOTION_SPEEDS[2];
}

function selectScene(sceneId) {
  const sc = MOTION_SCENES.find((s) => s.id === sceneId) || MOTION_SCENES[0];
  clearTimers();
  labState.playing = false;
  labState.sceneId = sc.id;
  labState.mode = sc.defaultMode;
  labState.step = sc.defaultStep;
  labState.conc = sc.defaultConc ?? 60;
}

async function askAiToAnimate(promptText, onAskAi) {
  const clean = String(promptText || '').trim();
  if (!clean) return;
  if (typeof onAskAi === 'function') {
    onAskAi(clean);
    return;
  }
  const { composeAndSend } = await import('./chat.js');
  composeAndSend(clean);
}

function startPlayTimer() {
  if (playTimer) clearInterval(playTimer);
  const intervalMs = Math.max(850, Math.round(2600 / (labState.speed || 1)));
  playTimer = setInterval(() => {
    if (!activeHost || (typeof document !== 'undefined' && !document.body.contains(activeHost))) {
      stopMotionLab();
      return;
    }
    const cur = currentScene();
    if (labState.step < cur.steps.length - 1) {
      labState.step += 1;
      updateDynamicRegion(activeHost);
    } else {
      clearInterval(playTimer);
      playTimer = null;
      labState.playing = false;
      updateDynamicRegion(activeHost);
    }
  }, intervalMs);
}

function applySpeedUi(host) {
  const stage = $('[data-mlab-stage]', host);
  if (stage) {
    stage.style.setProperty('--mlab-speed', String(labState.speed));
    stage.classList.toggle('mlab-spotlight-moving', Boolean(labState.spotlightMoving));
  }
  const legendCard = $('[data-mlab-legend]', host);
  if (legendCard) legendCard.style.setProperty('--mlab-speed', String(labState.speed));

  const speedMeta = currentSpeedMeta();
  const hint = $('[data-mlab-speed-hint]', host);
  if (hint) hint.textContent = `${speedMeta.label} · ${speedMeta.hint}`;

  $$('[data-mlab-speed]', host).forEach((btn) => {
    const active = Number(btn.dataset.mlabSpeed) === labState.speed;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  const spotBtn = $('[data-mlab-spotlight]', host);
  if (spotBtn) {
    spotBtn.classList.toggle('active', Boolean(labState.spotlightMoving));
    spotBtn.setAttribute('aria-pressed', String(Boolean(labState.spotlightMoving)));
  }
}

function updateDynamicRegion(host) {
  const sc = currentScene();
  const modeObj = sc.modes.find((m) => m.id === labState.mode) || sc.modes[0];
  const stepObj = sc.steps[labState.step] || sc.steps[0];
  const paused = labState.motionPaused;

  const stage = $('[data-mlab-stage]', host);
  if (stage) {
    stage.innerHTML = sc.renderSvg({
      mode: labState.mode,
      step: labState.step,
      conc: labState.conc,
      paused,
    });
  }
  applySpeedUi(host);

  const cap = $('[data-mlab-caption]', host);
  if (cap) {
    cap.innerHTML = `<strong>${escapeHtml(stepObj.short)}:</strong> ${escapeHtml(stepObj.caption)}`;
  }
  const modeNote = $('[data-mlab-mode-note]', host);
  if (modeNote) {
    modeNote.textContent = modeObj.summary;
    modeNote.dataset.tone = modeObj.tone || 'ok';
  }
  const sliderVal = $('[data-mlab-conc-val]', host);
  if (sliderVal) sliderVal.textContent = `${labState.conc}×`;

  $$('[data-mlab-mode]', host).forEach((btn) => {
    const active = btn.dataset.mlabMode === labState.mode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
  $$('[data-mlab-step]', host).forEach((btn) => {
    const idx = Number(btn.dataset.mlabStep);
    const active = idx === labState.step;
    btn.classList.toggle('active', active);
    btn.classList.toggle('done', idx < labState.step);
    btn.setAttribute('aria-current', active ? 'step' : 'false');
  });
  const playBtn = $('[data-mlab-play]', host);
  if (playBtn) {
    playBtn.innerHTML = labState.playing
      ? '<i class="bi bi-pause-fill"></i><span>Pause steps</span>'
      : '<i class="bi bi-play-fill"></i><span>Play steps</span>';
    playBtn.setAttribute('aria-pressed', String(labState.playing));
  }
  const motionBtn = $('[data-mlab-motion]', host);
  if (motionBtn) {
    motionBtn.innerHTML = paused
      ? '<i class="bi bi-play-circle"></i><span>Resume motion</span>'
      : '<i class="bi bi-pause-circle"></i><span>Pause motion</span>';
    motionBtn.setAttribute('aria-pressed', String(paused));
  }
}

function togglePlaySteps(host) {
  const sc = currentScene();
  if (labState.playing) {
    clearInterval(playTimer);
    playTimer = null;
    labState.playing = false;
    updateDynamicRegion(host);
    return;
  }
  // Start from step 0 if already at the final step so learner watches the full sequence!
  if (labState.step >= sc.steps.length - 1) labState.step = 0;
  labState.playing = true;
  updateDynamicRegion(host);
  startPlayTimer();
}

export function renderMotionLab(host, opts = {}) {
  if (!host) return;
  const isNewMount = activeHost !== host;
  if (isNewMount && opts.scene && MOTION_SCENES.some((s) => s.id === opts.scene) && opts.scene !== labState.sceneId) {
    selectScene(opts.scene);
  }
  clearTimers();
  labState.playing = false;
  activeHost = host;

  if (typeof window !== 'undefined') {
    hashHandler = () => {
      if (!location.hash.startsWith('#/practice')) stopMotionLab();
    };
    window.addEventListener('hashchange', hashHandler);
  }

  const sc = currentScene();
  const modeObj = sc.modes.find((m) => m.id === labState.mode) || sc.modes[0];
  const stepObj = sc.steps[labState.step] || sc.steps[0];
  const speedMeta = currentSpeedMeta();
  const paused = labState.motionPaused;
  const movingItems = sc.legend?.moving || [];
  const staticItems = sc.legend?.static || [];

  host.innerHTML = `
    <div class="mlab-shell">
      <div class="mlab-banner">
        <div>
          <span class="mlab-eyebrow"><i class="bi bi-play-circle-fill"></i> Seeing Is Believing · Offline Motion Lab</span>
          <h3 class="mlab-title">${escapeHtml(sc.title)}</h3>
          <p class="mlab-tagline">${escapeHtml(sc.tagline)}</p>
        </div>
        <span class="mlab-disc-badge"><i class="bi ${escapeHtml(sc.icon)}"></i> ${escapeHtml(sc.discipline)}</span>
      </div>

      <!-- On-Demand Live Generative Visual Studio Bar (Pillar 1 Launcher) -->
      <section class="mlab-gen-studio" aria-label="Generate live interactive visual for any topic">
        <div class="mlab-gen-head">
          <span class="mlab-gen-eyebrow"><i class="bi bi-stars"></i> Live Generative Visual Studio · Any Concept</span>
          <p class="mlab-gen-sub">Don’t stop at the 8 offline benchmarks below — generate a live interactive multi-mode SVG studio with speed controls and Moving-vs-Static key for ANY medical concept in Chat.</p>
        </div>
        <div class="mlab-gen-row">
          <input type="text" class="form-control form-control-sm mlab-gen-input" data-mlab-gen-topic placeholder="Type ANY mechanism, pathway, drug, or disease (e.g., RAAS &amp; ACEi, Coagulation cascade, Michaelis-Menten)…" aria-label="Type any medical topic to generate a live interactive visual">
          <button type="button" class="btn btn-primary btn-sm mlab-gen-btn" data-mlab-gen-go>
            <i class="bi bi-magic me-1"></i>Generate Live Visual
          </button>
        </div>
        <div class="mlab-gen-chips" role="group" aria-label="One-tap visual starter topics">
          ${[
            'RAAS & ACE Inhibitors',
            'Coagulation Cascade & Anticoagulants',
            'Insulin vs Glucagon Signaling',
            'Cardiac Action Potential Phases',
            'Heme Synthesis & Porphyrias',
          ].map((topic) => `<button type="button" class="mlab-gen-chip" data-mlab-gen-chip="${escapeHtml(topic)}"><i class="bi bi-lightning-charge-fill"></i><span>${escapeHtml(topic)}</span></button>`).join('')}
        </div>
      </section>

      <!-- Interactive GPU WebGL 3D Studio (Instant Offline Presets + Generative Any-Concept 3D) -->
      <section class="mlab-3d-studio" aria-label="Interactive 3D GPU Medical Visualization Studio">
        <div class="mlab-gen-head">
          <span class="mlab-gen-eyebrow"><i class="bi bi-box"></i> Interactive 3D GPU Studio · All 12 Core Disciplines · Drag to Spin</span>
          <p class="mlab-gen-sub">Launch any of the 12 instant offline 60 fps WebGL 3D models below (0 wait, 0 tokens), or type ANY abstract medical concept to generate a custom interactive 3D walkthrough.</p>
        </div>
        <div class="mlab-gen-row">
          <input type="text" class="form-control form-control-sm mlab-gen-input" data-mlab-3d-topic placeholder="Type ANY concept across all 12 subjects (e.g., Dopamine D2 blockade, Complement MAC, Nephrotic syndrome)…" aria-label="Type any concept to visualize in 3D">
          <button type="button" class="btn btn-primary btn-sm mlab-gen-btn" data-mlab-3d-go>
            <i class="bi bi-box me-1"></i>Generate 3D
          </button>
        </div>
        <div class="mlab-gen-chips" role="group" aria-label="Instant offline 3D presets across 12 disciplines">
          ${[
            [0, 'bi-lightning-charge-fill', 'Neurology · Action Potential'],
            [1, 'bi-shield-check', 'Immunology · T-Cell & CTLA4-Ig'],
            [2, 'bi-droplet-half', 'Renal · Furosemide & NKCC2'],
            [3, 'bi-fire', 'Biochemistry · ETC & Cyanide'],
            [4, 'bi-heart-pulse', 'Cardiovascular · Cardiac Ca²⁺ & Digoxin'],
            [5, 'bi-activity', 'Endocrine · Insulin RTK & GLUT4'],
            [6, 'bi-bug', 'Microbiology · Beta-Lactam & Clavulanate'],
            [7, 'bi-capsule', 'Pharmacology · β₁ GPCR & Beta-Blocker'],
            [8, 'bi-diagram-2', 'Psychiatry · 5-HT Synapse & SSRI'],
            [9, 'bi-exclamation-diamond', 'Pathology · Plaque Rupture & Clot'],
            [10, 'bi-water', 'Pathophysiology · Starling Forces & Edema'],
            [11, 'bi-bandaid', 'GI · Parietal H⁺/K⁺ Pump & PPI'],
          ].map(([idx, icon, label]) => `<button type="button" class="mlab-gen-chip" data-mlab-3d-preset="${idx}"><i class="bi ${icon}"></i><span>${label}</span></button>`).join('')}
        </div>
        <div class="mlab-3d-stage" data-mlab-3d-host></div>
      </section>

      <!-- Scene Switcher -->
      <div class="mlab-scene-grid" role="tablist" aria-label="Interactive medical animations">
        ${MOTION_SCENES.map((item) => `
          <button type="button" class="mlab-scene-card ${item.id === sc.id ? 'active' : ''}" data-mlab-scene="${escapeHtml(item.id)}" role="tab" aria-selected="${item.id === sc.id}">
            <i class="bi ${escapeHtml(item.icon)}"></i>
            <span class="mlab-scene-meta">
              <b>${escapeHtml(item.shortTitle)}</b>
              <small>${escapeHtml(item.discipline.split('·')[0].trim())}</small>
            </span>
          </button>`).join('')}
      </div>

      <!-- Plain-English Mental Model FIRST -->
      <section class="mlab-intuition-card">
        <div class="mlab-card-kicker"><i class="bi bi-lightbulb-fill"></i> Plain-English Mental Picture (Read This First!)</div>
        <p class="mlab-intuition-text">${escapeHtml(sc.plainEnglish)}</p>
      </section>

      <!-- Experiment Controls -->
      <section class="mlab-controls-card">
        <div class="mlab-mode-row" role="group" aria-label="Experiment condition">
          ${sc.modes.map((m) => `
            <button type="button" class="mlab-mode-btn ${m.id === labState.mode ? 'active' : ''}" data-mlab-mode="${escapeHtml(m.id)}" data-tone="${escapeHtml(m.tone)}" aria-pressed="${m.id === labState.mode}">
              ${escapeHtml(m.label)}
            </button>`).join('')}
        </div>

        <div class="mlab-mode-note" data-mlab-mode-note data-tone="${escapeHtml(modeObj.tone)}">${escapeHtml(modeObj.summary)}</div>

        ${sc.hasSlider ? `
          <label class="mlab-slider-row">
            <span class="mlab-slider-head">
              <span>${escapeHtml(sc.sliderLabel)}</span>
              <strong data-mlab-conc-val>${labState.conc}×</strong>
            </span>
            <input type="range" class="form-range mlab-range" min="0" max="100" step="5" value="${labState.conc}" data-mlab-conc aria-label="${escapeHtml(sc.sliderLabel)}">
            <span class="mlab-slider-ticks"><span>0× (None)</span><span>25×</span><span>50×</span><span>75×</span><span>100× (Huge excess)</span></span>
          </label>` : ''}
      </section>

      <!-- Animated SVG Stage + Color-Coded Moving vs. Static Key + Speed Regulator -->
      <section class="mlab-stage-card">
        <div class="mlab-legend-card" data-mlab-legend style="--mlab-speed:${labState.speed}">
          <div class="mlab-legend-head">
            <span class="mlab-legend-title"><i class="bi bi-palette2"></i> Color-Coded Visual Key · Moving vs. Static</span>
            <button type="button" class="mlab-spotlight-btn ${labState.spotlightMoving ? 'active' : ''}" data-mlab-spotlight aria-pressed="${Boolean(labState.spotlightMoving)}">
              <i class="bi bi-broadcast"></i><span>Spotlight Moving</span>
            </button>
          </div>
          <div class="mlab-legend-groups">
            <div class="mlab-legend-group moving">
              <span class="mlab-legend-kind"><i class="bi bi-arrow-left-right"></i> Moving / Active (Pulsing Dot)</span>
              <div class="mlab-legend-chips">
                ${movingItems
                  .map(
                    (it) => `<span class="mlab-legend-chip"><span class="mlab-swatch-moving" style="background:${escapeHtml(it.color)};color:${escapeHtml(it.color)}" aria-hidden="true"></span><span>${escapeHtml(it.label)}</span></span>`,
                  )
                  .join('')}
              </div>
            </div>
            <div class="mlab-legend-group static">
              <span class="mlab-legend-kind"><i class="bi bi-bounding-box-circles"></i> Static / Fixed Structure (Solid Square)</span>
              <div class="mlab-legend-chips">
                ${staticItems
                  .map(
                    (it) => `<span class="mlab-legend-chip"><span class="mlab-swatch-static" style="background:${escapeHtml(it.color)}" aria-hidden="true"></span><span>${escapeHtml(it.label)}</span></span>`,
                  )
                  .join('')}
              </div>
            </div>
          </div>
        </div>

        <div class="mlab-stage-wrap${labState.spotlightMoving ? ' mlab-spotlight-moving' : ''}" data-mlab-stage style="--mlab-speed:${labState.speed}">
          ${sc.renderSvg({ mode: labState.mode, step: labState.step, conc: labState.conc, paused })}
        </div>

        <!-- Step-by-Step Playback & Speed Regulator -->
        <div class="mlab-playback">
          <div class="mlab-play-actions">
            <button type="button" class="btn btn-primary btn-sm mlab-play-btn" data-mlab-play aria-pressed="false">
              <i class="bi bi-play-fill"></i><span>Play steps</span>
            </button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-mlab-prev aria-label="Previous step">
              <i class="bi bi-skip-backward-fill"></i>
            </button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-mlab-next aria-label="Next step">
              <i class="bi bi-skip-forward-fill"></i>
            </button>
            <button type="button" class="btn btn-outline-secondary btn-sm mlab-motion-btn" data-mlab-motion aria-pressed="${paused}">
              <i class="bi ${paused ? 'bi-play-circle' : 'bi-pause-circle'}"></i><span>${paused ? 'Resume motion' : 'Pause motion'}</span>
            </button>
          </div>

          <div class="mlab-speed-bar" role="group" aria-label="Animation speed regulator">
            <span class="mlab-speed-label"><i class="bi bi-speedometer2"></i> Speed</span>
            <div class="mlab-speed-pills">
              ${MOTION_SPEEDS.map(
                (sp) => `<button type="button" class="mlab-speed-btn ${sp.value === labState.speed ? 'active' : ''}" data-mlab-speed="${sp.value}" aria-pressed="${sp.value === labState.speed}" title="${escapeHtml(sp.hint)}">${escapeHtml(sp.label)}</button>`,
              ).join('')}
            </div>
            <span class="mlab-speed-hint" data-mlab-speed-hint>${escapeHtml(speedMeta.label)} · ${escapeHtml(speedMeta.hint)}</span>
          </div>

          <div class="mlab-step-pills" role="list" aria-label="Experiment steps">
            ${sc.steps.map((st, idx) => `
              <button type="button" class="mlab-step-pill ${idx === labState.step ? 'active' : idx < labState.step ? 'done' : ''}" data-mlab-step="${idx}" aria-current="${idx === labState.step ? 'step' : 'false'}">
                ${escapeHtml(st.short)}
              </button>`).join('')}
          </div>
          <div class="mlab-step-caption" data-mlab-caption>
            <strong>${escapeHtml(stepObj.short)}:</strong> ${escapeHtml(stepObj.caption)}
          </div>
        </div>
      </section>

      <!-- USMLE Takeaway + Ask SmartMedicineLM CTA -->
      <section class="mlab-takeaway-card">
        <div class="mlab-card-kicker mlab-kicker-exam"><i class="bi bi-mortarboard-fill"></i> Exact USMLE Exam Takeaway</div>
        <p class="mlab-takeaway-text">${escapeHtml(sc.usmleTakeaway)}</p>
        <div class="mlab-ask-bar">
          <input type="text" class="form-control form-control-sm mlab-ask-input" data-mlab-topic placeholder="Any tough concept (e.g., Michaelis-Menten, Frank-Starling, nephron diuretics)…" aria-label="Concept to animate in chat">
          <button type="button" class="btn btn-primary btn-sm mlab-ask-btn" data-mlab-ask>
            <i class="bi bi-stars me-1"></i>Ask SmartMedicineLM to animate another concept
          </button>
        </div>
      </section>
    </div>`;

  // Wire scene switcher
  $$('[data-mlab-scene]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      selectScene(btn.dataset.mlabScene);
      renderMotionLab(host, opts);
    });
  });

  // Wire experiment mode toggles
  $$('[data-mlab-mode]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      labState.mode = btn.dataset.mlabMode;
      updateDynamicRegion(host);
    });
  });

  // Wire concentration slider (Scene 1)
  const slider = $('[data-mlab-conc]', host);
  if (slider) {
    slider.addEventListener('input', (e) => {
      labState.conc = Number(e.target.value) || 0;
      if (labState.step < 2) labState.step = 2; // Jump to Add Y so learner immediately sees Y molecules!
      updateDynamicRegion(host);
    });
  }

  // Wire Speed Regulator (scales both live SVG CSS motion and auto-play step cadence)
  $$('[data-mlab-speed]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = Number(btn.dataset.mlabSpeed);
      if (!Number.isFinite(next) || next <= 0) return;
      labState.speed = next;
      applySpeedUi(host);
      if (labState.playing) startPlayTimer();
    });
  });

  // Wire Spotlight Moving toggle
  $('[data-mlab-spotlight]', host)?.addEventListener('click', () => {
    labState.spotlightMoving = !labState.spotlightMoving;
    applySpeedUi(host);
  });

  // Wire step pills + prev/next/play/pause motion
  $$('[data-mlab-step]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (playTimer) {
        clearInterval(playTimer);
        playTimer = null;
        labState.playing = false;
      }
      labState.step = Number(btn.dataset.mlabStep) || 0;
      updateDynamicRegion(host);
    });
  });

  $('[data-mlab-prev]', host)?.addEventListener('click', () => {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      labState.playing = false;
    }
    labState.step = Math.max(0, labState.step - 1);
    updateDynamicRegion(host);
  });

  $('[data-mlab-next]', host)?.addEventListener('click', () => {
    if (playTimer) {
      clearInterval(playTimer);
      playTimer = null;
      labState.playing = false;
    }
    labState.step = Math.min(sc.steps.length - 1, labState.step + 1);
    updateDynamicRegion(host);
  });

  $('[data-mlab-play]', host)?.addEventListener('click', () => togglePlaySteps(host));

  $('[data-mlab-motion]', host)?.addEventListener('click', () => {
    labState.motionPaused = !labState.motionPaused;
    updateDynamicRegion(host);
  });

  // Wire top "Generate Live Interactive Visual for ANY Topic" studio bar
  const buildLiveVisualPrompt = (topic) =>
    `Teach me "${topic}" from absolute zero in plain English first, and generate a live interactive multi-mode SVG visual studio with interactive data-mode toggles (Normal vs Pathology vs Drug/Intervention), explicit data-role="moving|static" and data-legend color-coded annotations, live motion animations, and step-by-step playback so I can see every mechanism happen.`;

  const genInput = $('[data-mlab-gen-topic]', host);
  const triggerGen = (explicitTopic = '') => {
    const chosen = String(explicitTopic || genInput?.value || '').trim() || sc.title;
    stopMotionLab();
    askAiToAnimate(buildLiveVisualPrompt(chosen), opts.onAskAi);
  };
  $('[data-mlab-gen-go]', host)?.addEventListener('click', () => triggerGen());
  genInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerGen();
    }
  });
  $$('[data-mlab-gen-chip]', host).forEach((btn) => {
    btn.addEventListener('click', () => triggerGen(btn.dataset.mlabGenChip));
  });

  // Wire bottom "Ask SmartMedicineLM to animate another concept"
  const topicInput = $('[data-mlab-topic]', host);
  const triggerAsk = () => {
    const custom = topicInput?.value?.trim();
    const prompt = custom ? buildLiveVisualPrompt(custom) : sc.askPrompt;
    stopMotionLab();
    askAiToAnimate(prompt, opts.onAskAi);
  };
  $('[data-mlab-ask]', host)?.addEventListener('click', triggerAsk);
  topicInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      triggerAsk();
    }
  });

  // Wire Interactive 3D GPU Studio (12 offline presets + generative any-concept 3D)
  const stage3d = $('[data-mlab-3d-host]', host);
  const input3d = $('[data-mlab-3d-topic]', host);
  const goBtn3d = $('[data-mlab-3d-go]', host);
  const presetBtns3d = $$('[data-mlab-3d-preset]', host);
  let generating3d = false;
  const setActivePresetChip = (activeIdx) => {
    presetBtns3d.forEach((b) => b.classList.toggle('active', Number(b.dataset.mlab3dPreset) === activeIdx));
  };
  const mountLab3D = async (specObj, regenFn = null) => {
    if (!stage3d) return;
    if (lab3dInstance) { lab3dInstance.destroy?.(); lab3dInstance = null; }
    const { mountScene3D } = await import('./webgl3d.js');
    lab3dInstance = mountScene3D(stage3d, specObj, {
      onClose: () => {
        if (lab3dInstance) { lab3dInstance.destroy?.(); lab3dInstance = null; }
        stage3d.innerHTML = '';
        setActivePresetChip(-1);
      },
      onRegenerate: regenFn || undefined,
    });
    stage3d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };
  const generateLab3D = async (topic) => {
    if (generating3d || !stage3d) return;
    const chosen = String(topic || input3d?.value || '').trim();
    if (!chosen) {
      input3d?.focus();
      stage3d.innerHTML = `<div class="s3d-error"><i class="bi bi-info-circle me-1"></i>Type any medical concept above (e.g., <strong>Complement MAC</strong> or <strong>Dopamine D2 blockade</strong>), or tap one of the 12 instant presets.</div>`;
      return;
    }
    generating3d = true;
    setActivePresetChip(-1);
    if (goBtn3d) goBtn3d.disabled = true;
    if (lab3dInstance) { lab3dInstance.destroy?.(); lab3dInstance = null; }
    stage3d.innerHTML = `<div class="s3d-loading"><span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Building interactive 3D GPU model for <strong>${escapeHtml(chosen)}</strong>…</div>`;
    try {
      const [{ generateJson }, { normalizeScene3D }] = await Promise.all([import('./ai-tasks.js'), import('./scene3d-spec.js')]);
      const raw = await generateJson('scene3d', { concept: chosen, context: `Explain ${chosen} thoroughly in 3D for medical exam preparation.` });
      const clean = normalizeScene3D(raw);
      if (!clean) throw new Error('Could not build a 3D model for that topic. Please try again.');
      await mountLab3D(clean, () => generateLab3D(chosen));
    } catch (err) {
      stage3d.innerHTML = `<div class="s3d-error"><i class="bi bi-exclamation-triangle me-1"></i>${escapeHtml(err?.message || 'Could not generate 3D visualization.')}</div>`;
    } finally {
      generating3d = false;
      if (goBtn3d) goBtn3d.disabled = false;
    }
  };
  presetBtns3d.forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (generating3d) return;
      const idx = Number(btn.dataset.mlab3dPreset) || 0;
      setActivePresetChip(idx);
      const { CURATED_3D_PRESETS } = await import('./scene3d-spec.js');
      const preset = CURATED_3D_PRESETS[idx] || CURATED_3D_PRESETS[0];
      if (preset) await mountLab3D(preset);
    });
  });
  goBtn3d?.addEventListener('click', () => generateLab3D());
  input3d?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      generateLab3D();
    }
  });
}
