/*
 * Pure declarative medical scene compiler (no DOM; Node-testable).
 *
 * Compiles a compact ```medscene JSON spec into a mathematically exact, zero-overlap,
 * 3-column Master Editorial SVG (<svg viewBox="0 0 800 600">), with pixel-perfect
 * orthogonal leader lines and target pinpoint dots computed directly from each structure's
 * true geometry.
 *
 * Supported templates:
 *   - "synapse"  : two opposed cells (APC ↔ T cell, or pre ↔ post-synaptic neuron) with receptor-ligand bridges & blockers
 *   - "membrane" : phospholipid bilayer with embedded channels/pumps/receptors, docking drugs, and moving ions
 *   - "vessel"   : endothelial capillary (arterial → venous), flowing RBCs, interstitial fluid, tissue cells & Starling forces
 */

const esc = (s = '') =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const clip = (s = '', max = 44) => String(s ?? '').trim().slice(0, max);

const TONE = {
  normal: { stroke: '#15803d', bg: '#ecfdf5', ink: '#14532d', dot: '#15803d' },
  pathology: { stroke: '#c92a2a', bg: '#fef2f2', ink: '#7f1d1d', dot: '#c92a2a' },
  drug: { stroke: '#6d28d9', bg: '#f5f3ff', ink: '#4c1d95', dot: '#6d28d9' },
  accent: { stroke: '#0f766e', bg: '#f0fdfa', ink: '#134e4a', dot: '#0f766e' },
  amber: { stroke: '#d97706', bg: '#fffbeb', ink: '#78350f', dot: '#d97706' },
  neutral: { stroke: '#56506b', bg: '#ffffff', ink: '#1e1b2e', dot: '#4a4158' },
};
const toneOf = (k) => TONE[String(k || '').toLowerCase()] || TONE.neutral;

function wrapLines(text = '', maxChars = 19, maxLines = 2) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if (cur.length + 1 + w.length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
      if (lines.length === maxLines - 1) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  if (lines.length === maxLines) {
    const used = lines.join(' ').split(/\s+/).length;
    if (used < words.length) lines[maxLines - 1] = clip(lines[maxLines - 1], maxChars - 1) + '…';
  }
  return lines;
}

/**
 * Lays out a vertical rail of callout pills in monotonic Y-order matching their target Ys,
 * guaranteeing zero overlap (minGap >= 10) and strictly staying within [yMin, yMax].
 */
export function layoutCalloutRail(entries = [], { yMin = 104, yMax = 508, gap = 10 } = {}) {
  const sorted = [...entries].sort((a, b) => a.ty - b.ty);
  const items = sorted.map((e) => {
    const lines = wrapLines(e.label, 19, 2);
    const h = lines.length > 1 ? 46 : 32;
    return { ...e, lines, h, y: Math.max(yMin, Math.min(yMax - h, e.ty - h / 2)) };
  });
  // Forward pass: push overlapping pills downward
  for (let i = 1; i < items.length; i++) {
    const prev = items[i - 1];
    if (items[i].y < prev.y + prev.h + gap) items[i].y = prev.y + prev.h + gap;
  }
  // Backward pass: if bottom overflows yMax, pull stack upward cleanly
  if (items.length) {
    const last = items[items.length - 1];
    if (last.y + last.h > yMax) {
      last.y = yMax - last.h;
      for (let i = items.length - 2; i >= 0; i--) {
        const next = items[i + 1];
        if (items[i].y + items[i].h + gap > next.y) items[i].y = Math.max(yMin, next.y - items[i].h - gap);
      }
    }
  }
  return items;
}

function renderCalloutRail(items, side) {
  const isLeft = side === 'left';
  const pillX = isLeft ? 18 : 606;
  const pillW = 176;
  const edgeX = isLeft ? pillX + pillW : pillX;
  const elbowBase = isLeft ? edgeX + 18 : edgeX - 18;
  const parts = [];
  items.forEach((it, idx) => {
    const t = toneOf(it.tone);
    const midY = it.y + it.h / 2;
    const elbowX = isLeft ? elbowBase + (idx % 2) * 8 : elbowBase - (idx % 2) * 8;
    const tx = Number(it.tx).toFixed(1);
    const ty = Number(it.ty).toFixed(1);
    const dataFor = it.id ? ` data-for="${esc(it.id)}"` : '';
    parts.push(
      `<polyline points="${edgeX},${midY.toFixed(1)} ${elbowX},${midY.toFixed(1)} ${tx},${ty}" fill="none" stroke="${t.stroke}" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"${dataFor}/>`,
      `<circle cx="${tx}" cy="${ty}" r="3.5" fill="${t.dot}" stroke="#ffffff" stroke-width="1.4"${dataFor}/>`,
      `<rect x="${pillX}" y="${it.y.toFixed(1)}" width="${pillW}" height="${it.h}" rx="7" fill="${t.bg}" stroke="${t.stroke}" stroke-width="1.25"/>`,
    );
    const textX = pillX + pillW / 2;
    if (it.lines.length === 1) {
      parts.push(
        `<text x="${textX}" y="${(midY + 4.5).toFixed(1)}" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="13" font-weight="600" fill="${t.ink}">${esc(it.lines[0])}</text>`,
      );
    } else {
      parts.push(
        `<text x="${textX}" y="${(it.y + 19).toFixed(1)}" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="600" fill="${t.ink}">${esc(it.lines[0])}<tspan x="${textX}" dy="15">${esc(it.lines[1])}</tspan></text>`,
      );
    }
  });
  return parts.join('\n');
}

function svgShell({ title, subtitle, takeaway, defs = '', stage = '', callouts = [] }) {
  const H = 600;
  const leftItems = layoutCalloutRail(callouts.filter((c) => c.side === 'left'));
  const rightItems = layoutCalloutRail(callouts.filter((c) => c.side === 'right'));
  const subText = clip(subtitle || 'Mechanistic Medical Illustration', 46);
  const subW = Math.min(380, Math.max(150, subText.length * 7.2 + 28));
  const subX = (800 - subW) / 2;

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 ${H}">
<title>${esc(title || 'Medical mechanism illustration')}</title>
<defs>
  <filter id="ms-shadow" x="-10%" y="-10%" width="120%" height="120%">
    <feDropShadow dx="0" dy="2" stdDeviation="2.5" flood-color="#2b2433" flood-opacity="0.12"/>
  </filter>
  <linearGradient id="ms-artery" x1="0%" y1="0%" x2="100%" y2="0%">
    <stop offset="0%" stop-color="#c92a2a"/>
    <stop offset="55%" stop-color="#8b4271"/>
    <stop offset="100%" stop-color="#3b5b9a"/>
  </linearGradient>
  <radialGradient id="ms-cell-left" cx="35%" cy="30%" r="70%">
    <stop offset="0%" stop-color="#eef2ff"/>
    <stop offset="58%" stop-color="#c7d2fe"/>
    <stop offset="100%" stop-color="#818cf8"/>
  </radialGradient>
  <radialGradient id="ms-cell-right" cx="65%" cy="30%" r="70%">
    <stop offset="0%" stop-color="#f0fdfa"/>
    <stop offset="58%" stop-color="#99f6e4"/>
    <stop offset="100%" stop-color="#2dd4bf"/>
  </radialGradient>
  <linearGradient id="ms-protein" x1="0%" y1="0%" x2="0%" y2="100%">
    <stop offset="0%" stop-color="#a78bfa"/>
    <stop offset="55%" stop-color="#6d28d9"/>
    <stop offset="100%" stop-color="#4c1d95"/>
  </linearGradient>
  <marker id="ms-arrow-dark" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
    <path d="M 0 1 L 10 5 L 0 9 z" fill="#1e1b2e"/>
  </marker>
  <marker id="ms-arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto">
    <path d="M 0 1 L 10 5 L 0 9 z" fill="#d97706"/>
  </marker>
  ${defs}
</defs>
<rect width="800" height="${H}" fill="#faf9fd"/>
<rect x="214" y="92" width="372" height="426" rx="14" fill="#ffffff" stroke="#e4e2ee" stroke-width="1.2" filter="url(#ms-shadow)"/>
<text x="400" y="34" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="20" font-weight="700" fill="#1e1b2e">${esc(clip(title || 'Medical Mechanism', 56))}</text>
<rect x="${subX.toFixed(1)}" y="46" width="${subW.toFixed(1)}" height="24" rx="12" fill="#ede9fe" stroke="#c4b5fd" stroke-width="1"/>
<text x="400" y="62" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12" font-weight="600" fill="#4c1d95">${esc(subText)}</text>
${stage}
${renderCalloutRail(leftItems, 'left')}
${renderCalloutRail(rightItems, 'right')}
<rect x="18" y="534" width="764" height="48" rx="10" fill="#f5f3ff" stroke="#ddd6fe" stroke-width="1.2"/>
<text x="400" y="563" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="13.5" font-weight="600" fill="#1e1b2e">${esc(clip(takeaway || 'Mechanism links directly to clinical findings', 96))}</text>
</svg>`;
}

function renderSynapseScene(spec) {
  const leftName = clip(spec.leftCell || 'Antigen-Presenting Cell', 24);
  const rightName = clip(spec.rightCell || 'CD4+ T Lymphocyte', 24);
  const bridges = (Array.isArray(spec.bridges) && spec.bridges.length ? spec.bridges : [
    { id: 'sig1', left: 'MHC II + Peptide', right: 'TCR', label: 'Signal 1 · Recognition', tone: 'accent' },
    { id: 'sig2', left: 'CD80 / CD86', right: 'CD28', label: 'Signal 2 · Costimulation', tone: 'drug' },
  ]).slice(0, 3);

  const stageParts = [
    // Left cell (APC / Presynaptic)
    `<g id="cell-left" data-role="static" data-legend="${esc(leftName)}">`,
    `<path d="M 226 122 C 296 122 332 182 332 300 C 332 418 296 478 226 478 Z" fill="url(#ms-cell-left)" stroke="#4338ca" stroke-width="2"/>`,
    `<ellipse cx="264" cy="300" rx="28" ry="48" fill="#6366f1" fill-opacity="0.32" stroke="#4338ca" stroke-width="1.2"/>`,
    `</g>`,
    // Right cell (T cell / Postsynaptic)
    `<g id="cell-right" data-role="static" data-legend="${esc(rightName)}">`,
    `<path d="M 574 122 C 504 122 468 182 468 300 C 468 418 504 478 574 478 Z" fill="url(#ms-cell-right)" stroke="#0f766e" stroke-width="2"/>`,
    `<ellipse cx="536" cy="300" rx="28" ry="48" fill="#14b8a6" fill-opacity="0.32" stroke="#0f766e" stroke-width="1.2"/>`,
    `</g>`,
  ];

  const callouts = [
    { id: 'cell-left', side: 'left', label: leftName, tx: 274, ty: 158, tone: 'neutral' },
    { id: 'cell-right', side: 'right', label: rightName, tx: 526, ty: 158, tone: 'accent' },
  ];

  const startY = bridges.length === 1 ? 300 : bridges.length === 2 ? 242 : 210;
  const stepY = bridges.length === 3 ? 92 : 116;

  bridges.forEach((b, i) => {
    const y = startY + i * stepY;
    const id = clip(b.id || `bridge-${i + 1}`, 24).replace(/[^a-zA-Z0-9_-]/g, '');
    const t = toneOf(b.tone || (b.blocked ? 'pathology' : 'drug'));
    stageParts.push(`<g id="${esc(id)}" data-role="moving" data-legend="${esc(clip(b.label || b.left || 'Receptor', 22))}">`);
    // Left surface ligand/receptor
    stageParts.push(`<rect x="326" y="${y - 12}" width="46" height="24" rx="6" fill="#4338ca" stroke="#312e81" stroke-width="1.3"/>`);
    // Right surface receptor
    stageParts.push(`<rect x="428" y="${y - 12}" width="46" height="24" rx="6" fill="#0f766e" stroke="#134e4a" stroke-width="1.3"/>`);
    if (b.blocked) {
      // Decoy / inhibitor docking between them + crimson X
      stageParts.push(
        `<rect x="378" y="${y - 16}" width="44" height="32" rx="8" fill="#6d28d9" stroke="#4c1d95" stroke-width="1.5" data-motion="bind"/>`,
        `<path d="M 392 ${y - 8} L 408 ${y + 8} M 408 ${y - 8} L 392 ${y + 8}" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/>`,
      );
    } else {
      stageParts.push(
        `<line x1="372" y1="${y}" x2="424" y2="${y}" stroke="${t.stroke}" stroke-width="2.4" marker-end="url(#ms-arrow-dark)" data-motion="bind"/>`,
      );
    }
    stageParts.push(`</g>`);

    if (b.left) callouts.push({ id, side: 'left', label: clip(b.left, 28), tx: 348, ty: y, tone: b.tone || 'neutral' });
    if (b.right) callouts.push({ id, side: 'right', label: clip(b.right, 28), tx: 452, ty: y, tone: b.blocked ? 'pathology' : b.tone || 'accent' });
    if (b.blocked && b.blocker) {
      callouts.push({ id, side: 'right', label: clip(`Blocked: ${b.blocker}`, 32), tx: 400, ty: y + 16, tone: 'drug' });
    }
  });

  if (spec.output) {
    stageParts.push(
      `<g id="syn-out" data-role="moving" data-legend="${esc(clip(spec.output, 22))}">`,
      `<rect x="486" y="426" width="76" height="26" rx="13" fill="#fef2f2" stroke="#c92a2a" stroke-width="1.3" data-motion="pulse"/>`,
      `<text x="524" y="443" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="11" font-weight="700" fill="#7f1d1d">Signal</text>`,
      `</g>`,
    );
    callouts.push({ id: 'syn-out', side: 'right', label: clip(spec.output, 32), tx: 524, ty: 439, tone: 'pathology' });
  }

  return svgShell({
    title: spec.title || `${leftName} ↔ ${rightName}`,
    subtitle: spec.subtitle || 'Cellular Synapse & Receptor Interaction',
    takeaway: spec.takeaway || `${leftName} communicates with ${rightName} via exact receptor-ligand coupling.`,
    stage: stageParts.join('\n'),
    callouts,
  });
}

function renderMembraneScene(spec) {
  const topLabel = clip(spec.topLabel || 'Extracellular / Lumen', 28);
  const bottomLabel = clip(spec.bottomLabel || 'Intracellular Cytoplasm', 28);
  const targets = (Array.isArray(spec.targets) && spec.targets.length ? spec.targets : [
    { id: 'ch1', name: 'Transmembrane Channel', ions: [{ symbol: 'Na⁺', dir: 'in' }] },
  ]).slice(0, 2);

  const memY = 290;
  const stageParts = [
    `<rect x="220" y="98" width="360" height="172" rx="10" fill="#eff6ff" fill-opacity="0.55"/>`,
    `<rect x="220" y="318" width="360" height="192" rx="10" fill="#fefce8" fill-opacity="0.6"/>`,
    `<text x="400" y="120" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="700" fill="#1e3a8a">${esc(topLabel)}</text>`,
    `<text x="400" y="496" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12.5" font-weight="700" fill="#78350f">${esc(bottomLabel)}</text>`,
    `<g id="bilayer" data-role="static" data-legend="Phospholipid bilayer">`,
  ];

  // Draw lipid heads + tails skipping the embedded protein slots
  const centers = targets.length === 1 ? [400] : [328, 472];
  for (let x = 232; x <= 568; x += 14) {
    if (centers.some((cx) => Math.abs(x - cx) < 34)) continue;
    stageParts.push(
      `<circle cx="${x}" cy="${memY - 16}" r="5.2" fill="#d97706" stroke="#92400e" stroke-width="0.9"/>`,
      `<line x1="${x - 2}" y1="${memY - 10}" x2="${x - 2}" y2="${memY + 10}" stroke="#b45309" stroke-width="1"/>`,
      `<line x1="${x + 2}" y1="${memY - 10}" x2="${x + 2}" y2="${memY + 10}" stroke="#b45309" stroke-width="1"/>`,
      `<circle cx="${x}" cy="${memY + 16}" r="5.2" fill="#d97706" stroke="#92400e" stroke-width="0.9"/>`,
    );
  }
  stageParts.push(`</g>`);

  const callouts = [{ id: 'bilayer', side: 'left', label: 'Phospholipid bilayer', tx: 254, ty: memY, tone: 'amber' }];

  targets.forEach((tg, i) => {
    const cx = centers[i];
    const id = clip(tg.id || `target-${i + 1}`, 24).replace(/[^a-zA-Z0-9_-]/g, '');
    const side = i === 0 ? 'left' : 'right';
    stageParts.push(
      `<g id="${esc(id)}" data-role="static" data-legend="${esc(clip(tg.name || 'Protein target', 22))}">`,
      `<rect x="${cx - 26}" y="${memY - 34}" width="20" height="68" rx="9" fill="url(#ms-protein)" stroke="#4c1d95" stroke-width="1.5"/>`,
      `<rect x="${cx + 6}" y="${memY - 34}" width="20" height="68" rx="9" fill="url(#ms-protein)" stroke="#4c1d95" stroke-width="1.5"/>`,
      `</g>`,
    );
    callouts.push({ id, side, label: clip(tg.name || 'Membrane target', 28), tx: side === 'left' ? cx - 22 : cx + 22, ty: memY - 18, tone: 'drug' });

    if (tg.drug) {
      const drugId = `${id}-drug`;
      stageParts.push(
        `<g id="${esc(drugId)}" data-role="moving" data-legend="${esc(clip(tg.drug, 20))}" data-motion="bind">`,
        `<circle cx="${cx}" cy="${memY - 54}" r="14" fill="#c92a2a" stroke="#7f1d1d" stroke-width="1.5"/>`,
        tg.blocked ? `<path d="M ${cx - 6} ${memY - 60} L ${cx + 6} ${memY - 48} M ${cx + 6} ${memY - 60} L ${cx - 6} ${memY - 48}" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round"/>` : '',
        `</g>`,
      );
      callouts.push({ id: drugId, side: 'right', label: clip(tg.blocked ? `Blocked by ${tg.drug}` : tg.drug, 30), tx: cx, ty: memY - 54, tone: 'pathology' });
    }

    const ions = Array.isArray(tg.ions) ? tg.ions.slice(0, 2) : [];
    ions.forEach((ion, j) => {
      const goingIn = String(ion.dir || 'in').toLowerCase() !== 'out';
      const ix = cx + (j === 0 ? 0 : 18);
      const y1 = goingIn ? memY - 96 : memY + 96;
      const y2 = goingIn ? memY + 96 : memY - 96;
      const ionId = `${id}-ion-${j}`;
      stageParts.push(
        `<g id="${esc(ionId)}" data-role="moving" data-legend="${esc(clip(ion.symbol || 'Ion', 14))}" data-motion="flow">`,
        `<line x1="${ix}" y1="${y1}" x2="${ix}" y2="${y2}" stroke="#0f766e" stroke-width="2" stroke-dasharray="${tg.blocked ? '4 4' : 'none'}" marker-end="url(#ms-arrow-dark)"/>`,
        `<circle cx="${ix}" cy="${goingIn ? memY + 64 : memY - 64}" r="13" fill="#0f766e" stroke="#134e4a" stroke-width="1.2"/>`,
        `<text x="${ix}" y="${(goingIn ? memY + 68 : memY - 60)}" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="10.5" font-weight="700" fill="#ffffff">${esc(clip(ion.symbol || 'Ion', 6))}</text>`,
        `</g>`,
      );
      callouts.push({
        id: ionId,
        side: j % 2 === 0 ? 'right' : 'left',
        label: clip(`${ion.symbol || 'Ion'} ${goingIn ? 'influx' : 'efflux'}${tg.blocked ? ' (blocked)' : ''}`, 28),
        tx: ix,
        ty: goingIn ? memY + 64 : memY - 64,
        tone: tg.blocked ? 'pathology' : 'accent',
      });
    });
  });

  return svgShell({
    title: spec.title || 'Transmembrane Drug Target & Ion Flux',
    subtitle: spec.subtitle || 'Phospholipid Bilayer & Electrolyte Transport',
    takeaway: spec.takeaway || 'Drug binding at the membrane protein directly alters transmembrane ion flux.',
    stage: stageParts.join('\n'),
    callouts,
  });
}

function renderVesselScene(spec) {
  const stageParts = [
    // Interstitial space background
    `<rect x="224" y="268" width="352" height="128" rx="10" fill="#f0fdfa" stroke="#99f6e4" stroke-width="1"/>`,
    `<text x="400" y="340" text-anchor="middle" font-family="-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif" font-size="12" font-weight="600" fill="#134e4a">Interstitial Fluid Space</text>`,
    // Capillary vessel (arterial crimson → venous blue)
    `<g id="capillary" data-role="static" data-legend="Endothelial capillary">`,
    `<rect x="224" y="168" width="352" height="72" rx="22" fill="url(#ms-artery)" stroke="#7f1d1d" stroke-width="2"/>`,
    `<line x1="234" y1="176" x2="566" y2="176" stroke="#ffffff" stroke-opacity="0.35" stroke-width="2" stroke-linecap="round"/>`,
    `</g>`,
    // Flowing biconcave RBCs
    `<g id="rbc-flow" data-role="moving" data-legend="Red blood cells" data-motion="flow">`,
    `<ellipse cx="272" cy="204" rx="14" ry="8" fill="#fca5a5" stroke="#7f1d1d" stroke-width="1.3"/>`,
    `<ellipse cx="356" cy="198" rx="14" ry="8" fill="#f87171" stroke="#7f1d1d" stroke-width="1.3"/>`,
    `<ellipse cx="442" cy="208" rx="14" ry="8" fill="#93c5fd" stroke="#1e3a8a" stroke-width="1.3"/>`,
    `<ellipse cx="524" cy="202" rx="14" ry="8" fill="#60a5fa" stroke="#1e3a8a" stroke-width="1.3"/>`,
    `</g>`,
    // Nucleated tissue cells along the bottom
    `<g id="tissue-cells" data-role="static" data-legend="Parenchymal tissue cells">`,
    `<rect x="242" y="408" width="96" height="84" rx="18" fill="#fef3c7" stroke="#b45309" stroke-width="1.6"/>`,
    `<circle cx="290" cy="450" r="16" fill="#d97706" fill-opacity="0.45" stroke="#92400e" stroke-width="1.2"/>`,
    `<rect x="352" y="408" width="96" height="84" rx="18" fill="#fef3c7" stroke="#b45309" stroke-width="1.6"/>`,
    `<circle cx="400" cy="450" r="16" fill="#d97706" fill-opacity="0.45" stroke="#92400e" stroke-width="1.2"/>`,
    `<rect x="462" y="408" width="96" height="84" rx="18" fill="#fef3c7" stroke="#b45309" stroke-width="1.6"/>`,
    `<circle cx="510" cy="450" r="16" fill="#d97706" fill-opacity="0.45" stroke="#92400e" stroke-width="1.2"/>`,
    `</g>`,
  ];

  const callouts = [
    { id: 'capillary', side: 'left', label: clip(spec.arterialLabel || 'Arterial end (Pc high)', 28), tx: 256, ty: 204, tone: 'pathology' },
    { id: 'capillary', side: 'right', label: clip(spec.venousLabel || 'Venous end (πc pulls)', 28), tx: 544, ty: 204, tone: 'accent' },
    { id: 'tissue-cells', side: 'right', label: clip(spec.tissueLabel || 'Nucleated tissue cells', 28), tx: 510, ty: 450, tone: 'amber' },
  ];

  const forces = (Array.isArray(spec.forces) && spec.forces.length ? spec.forces : [
    { id: 'filt', label: 'Filtration out (Pc)', dir: 'out', side: 'arterial', tone: 'pathology' },
    { id: 'reab', label: 'Reabsorption in (πc)', dir: 'in', side: 'venous', tone: 'accent' },
  ]).slice(0, 3);

  forces.forEach((f, idx) => {
    const isArt = String(f.side || '').toLowerCase() !== 'venous';
    const fx = isArt ? 316 + idx * 14 : 474 - idx * 14;
    const out = String(f.dir || 'out').toLowerCase() !== 'in';
    const fid = clip(f.id || `force-${idx}`, 20).replace(/[^a-zA-Z0-9_-]/g, '');
    stageParts.push(
      `<g id="${esc(fid)}" data-role="moving" data-legend="${esc(clip(f.label || 'Fluid flux', 20))}" data-motion="flow">`,
      `<line x1="${fx}" y1="${out ? 242 : 302}" x2="${fx}" y2="${out ? 302 : 242}" stroke="#d97706" stroke-width="2.4" marker-end="url(#ms-arrow-amber)"/>`,
      `</g>`,
    );
    callouts.push({ id: fid, side: isArt ? 'left' : 'right', label: clip(f.label || 'Fluid shift', 28), tx: fx, ty: 274, tone: f.tone || 'amber' });
  });

  return svgShell({
    title: spec.title || 'Microvascular Capillary Exchange',
    subtitle: spec.subtitle || 'Endothelial Perfusion & Interstitial Fluid Dynamics',
    takeaway: spec.takeaway || 'Net fluid movement reflects the balance of hydrostatic push and oncotic pull across the endothelium.',
    stage: stageParts.join('\n'),
    callouts,
  });
}

/* ---------------------------------------------------------------------------
 * TEMPLATE 4: PATHWAY (enzymatic / signaling / endocrine / coagulation cascade)
 * { template:"pathway", title, subtitle, steps:[{id,label,sub,enzyme,blocker,tone}], takeaway }
 * ------------------------------------------------------------------------- */
function renderPathwayScene(spec) {
  const raw = Array.isArray(spec.steps) && spec.steps.length ? spec.steps : [
    { id: 's1', label: 'Substrate A', enzyme: 'Enzyme 1', tone: 'normal' },
    { id: 's2', label: 'Intermediate B', enzyme: 'Enzyme 2', blocker: 'Inhibitor', tone: 'drug' },
    { id: 's3', label: 'Active Effect', tone: 'accent' },
  ];
  const steps = raw.slice(0, 5);
  const n = steps.length;
  const stageParts = [];
  const callouts = [];
  const topY = 128;
  const botY = 468;
  const stepH = n >= 5 ? 52 : 60;
  const gap = n > 1 ? Math.floor((botY - topY - n * stepH) / (n - 1)) : 0;

  steps.forEach((st, i) => {
    const y = topY + i * (stepH + gap);
    const midY = y + stepH / 2;
    const tone = toneOf(st.tone || (st.blocker ? 'pathology' : i === n - 1 ? 'accent' : 'normal'));
    const sid = clip(st.id || `step-${i}`, 20).replace(/[^a-zA-Z0-9_-]/g, '');
    stageParts.push(
      `<g id="${esc(sid)}" data-role="static" data-legend="${esc(clip(st.label || `Step ${i + 1}`, 22))}" filter="url(#ms-shadow)">`,
      `<rect x="268" y="${y}" width="264" height="${stepH}" rx="12" fill="${tone.bg}" stroke="${tone.stroke}" stroke-width="2"/>`,
      `<text x="400" y="${st.sub ? midY - 4 : midY + 5}" text-anchor="middle" font-size="14" font-weight="800" fill="${tone.ink}">${esc(clip(st.label || `Step ${i + 1}`, 30))}</text>`,
      st.sub ? `<text x="400" y="${midY + 14}" text-anchor="middle" font-size="11.5" font-weight="600" fill="#56506b">${esc(clip(st.sub, 34))}</text>` : '',
      `</g>`,
    );
    if (i < n - 1) {
      const y1 = y + stepH + 2;
      const y2 = y + stepH + gap - 4;
      const arrowMid = Math.round((y1 + y2) / 2);
      const blocked = Boolean(st.blocker);
      stageParts.push(
        `<line x1="400" y1="${y1}" x2="400" y2="${y2}" stroke="${blocked ? '#c92a2a' : '#0f766e'}" stroke-width="2.4" ${blocked ? 'stroke-dasharray="5 3"' : ''} marker-end="${blocked ? 'url(#ms-arrow-red)' : 'url(#ms-arrow-teal)'}" data-motion="${blocked ? 'bounce' : 'flow'}"/>`,
      );
      if (st.enzyme) {
        const eid = `${sid}-enz`;
        stageParts.push(`<circle id="${esc(eid)}" cx="400" cy="${arrowMid}" r="3" fill="#0f766e"/>`);
        callouts.push({ id: eid, side: 'left', label: clip(st.enzyme, 28), tx: 396, ty: arrowMid, tone: 'accent' });
      }
      if (blocked) {
        const bid = `${sid}-blk`;
        stageParts.push(
          `<g id="${esc(bid)}" data-role="moving" data-legend="${esc(clip(st.blocker, 20))}" data-motion="bind">`,
          `<circle cx="400" cy="${arrowMid}" r="10" fill="#fef2f2" stroke="#c92a2a" stroke-width="2"/>`,
          `<path d="M395 ${arrowMid - 5} L405 ${arrowMid + 5} M405 ${arrowMid - 5} L395 ${arrowMid + 5}" stroke="#c92a2a" stroke-width="2.2" stroke-linecap="round"/>`,
          `</g>`,
        );
        callouts.push({ id: bid, side: 'right', label: clip(`Blocked: ${st.blocker}`, 30), tx: 410, ty: arrowMid, tone: 'pathology' });
      }
    }
  });

  return svgShell({
    title: spec.title || 'Biological Cascade',
    subtitle: spec.subtitle || 'Stepwise Mechanism & Regulatory Targets',
    takeaway: spec.takeaway || 'Each enzyme or receptor step offers a specific diagnostic marker or pharmacologic target.',
    stage: stageParts.join('\n'),
    callouts,
  });
}

/* ---------------------------------------------------------------------------
 * TEMPLATE 5: CURVE (physiology / pharmacology curve: baseline vs shifted)
 * { template:"curve", title, subtitle, xLabel, yLabel, shape:"sigmoid"|"hyperbola"|"bell",
 *   baselineLabel, shiftedLabel, shiftDir:"right"|"left"|"down"|"up", takeaway }
 * ------------------------------------------------------------------------- */
function renderCurveScene(spec) {
  const xLabel = clip(spec.xLabel || 'Stimulus / Concentration', 30);
  const yLabel = clip(spec.yLabel || 'Response / Saturation', 26);
  const shape = String(spec.shape || 'sigmoid').toLowerCase();
  const dir = String(spec.shiftDir || 'right').toLowerCase();
  const baseLabel = clip(spec.baselineLabel || 'Normal / Baseline', 26);
  const shiftLabel = clip(spec.shiftedLabel || 'Shifted / Drug', 26);

  // Plot region inside center stage: x 268..552, y 146..446
  const basePath =
    shape === 'hyperbola'
      ? 'M 274 438 C 296 240, 360 186, 540 176'
      : shape === 'bell'
      ? 'M 274 430 C 330 420, 355 186, 410 186 C 465 186, 490 420, 544 430'
      : 'M 274 436 C 330 432, 358 310, 402 252 C 446 194, 488 180, 542 178';

  const shiftMap = {
    right: { dx: 44, dy: 0 },
    left: { dx: -36, dy: 0 },
    down: { dx: 0, dy: 58 },
    up: { dx: 0, dy: -36 },
  };
  const { dx, dy } = shiftMap[dir] || shiftMap.right;

  const baseDot = { x: 402, y: shape === 'hyperbola' ? 210 : shape === 'bell' ? 186 : 252 };
  const shiftDot = { x: Math.max(284, Math.min(538, baseDot.x + dx)), y: Math.max(162, Math.min(430, baseDot.y + dy)) };

  const stageParts = [
    `<g data-role="static" data-legend="Axes & grid">`,
    `<rect x="268" y="142" width="284" height="304" rx="10" fill="#ffffff" stroke="#e4e2ee" stroke-width="1.2"/>`,
    `<line x1="268" y1="294" x2="552" y2="294" stroke="#efedf6" stroke-width="1" stroke-dasharray="4 4"/>`,
    `<line x1="410" y1="142" x2="410" y2="446" stroke="#efedf6" stroke-width="1" stroke-dasharray="4 4"/>`,
    `<line x1="268" y1="446" x2="552" y2="446" stroke="#1e1b2e" stroke-width="2"/>`,
    `<line x1="268" y1="142" x2="268" y2="446" stroke="#1e1b2e" stroke-width="2"/>`,
    `<text x="410" y="472" text-anchor="middle" font-size="13" font-weight="700" fill="#1e1b2e">${esc(xLabel)}</text>`,
    `<text x="252" y="294" text-anchor="middle" font-size="12.5" font-weight="700" fill="#1e1b2e" transform="rotate(-90 252 294)">${esc(yLabel)}</text>`,
    `</g>`,
    `<g id="base-curve" data-role="static" data-legend="${esc(baseLabel)}">`,
    `<path d="${basePath}" fill="none" stroke="#15803d" stroke-width="3" stroke-linecap="round"/>`,
    `</g>`,
    `<g id="shift-curve" data-role="moving" data-legend="${esc(shiftLabel)}" data-motion="pulse" transform="translate(${dx} ${dy})">`,
    `<path d="${basePath}" fill="none" stroke="#c92a2a" stroke-width="3" stroke-dasharray="7 4" stroke-linecap="round"/>`,
    `</g>`,
    `<line x1="${baseDot.x}" y1="${baseDot.y}" x2="${shiftDot.x}" y2="${shiftDot.y}" stroke="#d97706" stroke-width="2.2" marker-end="url(#ms-arrow-amber)" data-motion="flow"/>`,
  ];

  const callouts = [
    { id: 'base-curve', side: 'left', label: baseLabel, tx: baseDot.x, ty: baseDot.y, tone: 'normal' },
    { id: 'shift-curve', side: 'right', label: shiftLabel, tx: shiftDot.x, ty: shiftDot.y, tone: 'pathology' },
  ];

  return svgShell({
    title: spec.title || 'Physiology & Pharmacology Curve',
    subtitle: spec.subtitle || 'Baseline vs Shifted Relationship',
    takeaway: spec.takeaway || 'Compare the shift direction against the baseline curve to predict the clinical change.',
    stage: stageParts.join('\n'),
    callouts,
  });
}

/**
 * Compiles a ```medscene JSON spec (or object) into a self-contained SVG string.
 * Returns '' if the spec is malformed or uses an unsupported template.
 */
export function renderMedScene(input) {
  let spec = input;
  if (typeof input === 'string') {
    try {
      spec = JSON.parse(input.trim());
    } catch {
      return '';
    }
  }
  if (!spec || typeof spec !== 'object') return '';
  const type = String(spec.template || spec.type || '').trim().toLowerCase();
  if (type === 'synapse') return renderSynapseScene(spec);
  if (type === 'membrane') return renderMembraneScene(spec);
  if (type === 'vessel') return renderVesselScene(spec);
  if (type === 'pathway') return renderPathwayScene(spec);
  if (type === 'curve') return renderCurveScene(spec);
  return '';
}
