/*
 * GPU-accelerated WebGL 3D Medical Visualization Engine for SmartMedicineLM.
 * Renders any normalized `scene3d` JSON specification across 5 biomedical 3D layouts
 * (membrane, synapse, vessel, molecular, organelle) and 10 structure kinds with
 * hardware DEPTH_TEST, Phong lighting, smooth drag inertia, zoom, synced 2D curve,
 * and SmartMedicineLM phase-by-phase Plain-English + High-Yield teaching cards.
 */
import { escapeHtml } from './ui.js';
import { normalizeScene3D, evaluateCurve } from './scene3d-spec.js';

function mat4Perspective(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad * 0.5);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function mat4Mul(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      o[c * 4 + r] =
        a[r] * b[c * 4] +
        a[4 + r] * b[c * 4 + 1] +
        a[8 + r] * b[c * 4 + 2] +
        a[12 + r] * b[c * 4 + 3];
    }
  }
  return o;
}

function mat4View(yaw, pitch, dist) {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const rotY = new Float32Array([cy, 0, -sy, 0, 0, 1, 0, 0, sy, 0, cy, 0, 0, 0, 0, 1]);
  const rotX = new Float32Array([1, 0, 0, 0, 0, cp, sp, 0, 0, -sp, cp, 0, 0, 0, 0, 1]);
  const trans = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -dist, 1]);
  return mat4Mul(trans, mat4Mul(rotX, rotY));
}

function projectTo2D(x, y, z, vp, w, h) {
  const cx = vp[0] * x + vp[4] * y + vp[8] * z + vp[12];
  const cy = vp[1] * x + vp[5] * y + vp[9] * z + vp[13];
  const cw = vp[3] * x + vp[7] * y + vp[11] * z + vp[15];
  if (Math.abs(cw) < 1e-4) return { sx: -999, sy: -999 };
  return { sx: (cx / cw * 0.5 + 0.5) * w, sy: (-cy / cw * 0.5 + 0.5) * h };
}

function makeMesh(gl, pos, norm, idx) {
  const pb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, pb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pos), gl.STATIC_DRAW);
  const nb = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, nb);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(norm), gl.STATIC_DRAW);
  const ib = gl.createBuffer();
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(idx), gl.STATIC_DRAW);
  return { pb, nb, ib, count: idx.length };
}

function buildSphere(gl, lat = 10, lon = 14) {
  const pos = [], norm = [], idx = [];
  for (let i = 0; i <= lat; i++) {
    const th = (i * Math.PI) / lat, st = Math.sin(th), ct = Math.cos(th);
    for (let j = 0; j <= lon; j++) {
      const ph = (j * 2 * Math.PI) / lon;
      const x = Math.cos(ph) * st, y = ct, z = Math.sin(ph) * st;
      pos.push(x, y, z);
      norm.push(x, y, z);
    }
  }
  for (let i = 0; i < lat; i++) {
    for (let j = 0; j < lon; j++) {
      const a = i * (lon + 1) + j, b = a + lon + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  return makeMesh(gl, pos, norm, idx);
}

function buildCylinder(gl, segs = 12) {
  const pos = [], norm = [], idx = [];
  for (let i = 0; i <= segs; i++) {
    const a = (i / segs) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
    pos.push(ca, -0.5, sa, ca, 0.5, sa);
    norm.push(ca, 0, sa, ca, 0, sa);
  }
  for (let i = 0; i < segs; i++) {
    const k = i * 2;
    idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
  }
  return makeMesh(gl, pos, norm, idx);
}

function isDarkTheme() {
  return document.documentElement.getAttribute('data-bs-theme') === 'dark';
}

/**
 * Mounts an interactive GPU WebGL 3D visualization into `container`.
 * @param {HTMLElement} container
 * @param {object} rawSpec
 * @param {object} opts { onRegenerate?, onClose?, compact? }
 * @returns {{ destroy: () => void, spec: object }}
 */
export function mountScene3D(container, rawSpec, opts = {}) {
  const spec = normalizeScene3D(rawSpec);
  if (!container || !spec) return { destroy() {}, spec: null };

  const hasCurve = Boolean(spec.curve?.points?.length);
  const legendHtml = spec.particles
    .map((p) => `<span class="s3d-leg-item"><span class="s3d-dot" style="background:${escapeHtml(p.color)}"></span>${escapeHtml(p.label)}</span>`)
    .join('');

  container.innerHTML = `
    <div class="s3d-card" data-no-highlight>
      <div class="s3d-head">
        <div class="s3d-head-main">
          <span class="s3d-eyebrow"><i class="bi bi-box"></i> 3D GPU Visual · ${escapeHtml(spec.subject)}</span>
          <h4 class="s3d-title">${escapeHtml(spec.title)}</h4>
        </div>
        <div class="s3d-head-right">
          <span class="s3d-metric" data-s3d-metric></span>
          <span class="s3d-phase-badge" data-s3d-badge></span>
          ${opts.onRegenerate ? '<button type="button" class="s3d-icon-btn" data-s3d-regen title="Regenerate 3D scene" aria-label="Regenerate 3D scene"><i class="bi bi-arrow-clockwise"></i></button>' : ''}
          <button type="button" class="s3d-icon-btn" data-s3d-fs title="Toggle full screen" aria-label="Toggle full screen"><i class="bi bi-arrows-fullscreen"></i></button>
          ${opts.onClose ? '<button type="button" class="s3d-icon-btn" data-s3d-close title="Hide 3D view" aria-label="Hide 3D view"><i class="bi bi-x-lg"></i></button>' : ''}
        </div>
      </div>

      <div class="s3d-grid ${hasCurve ? 'has-curve' : ''}">
        <div class="s3d-stage-wrap">
          <div class="s3d-legend">
            <div class="s3d-leg-list">${legendHtml}</div>
            <span class="s3d-hint">Drag to spin · Scroll to zoom</span>
          </div>
          <div class="s3d-viewport">
            <canvas class="s3d-gl" data-s3d-gl></canvas>
            <canvas class="s3d-hud" data-s3d-hud></canvas>
          </div>
          <div class="s3d-controls">
            <div class="s3d-ctrl-row">
              <button type="button" class="s3d-btn-primary" data-s3d-play>Pause</button>
              <button type="button" class="s3d-btn" data-s3d-reset>Reset 3D View</button>
              <label class="s3d-speed">Speed
                <select data-s3d-speed aria-label="Animation speed">
                  <option value="0.4">0.4×</option>
                  <option value="1" selected>1×</option>
                  <option value="1.8">1.8×</option>
                </select>
              </label>
            </div>
            <div class="s3d-scrub-row">
              <span class="s3d-time" data-s3d-time>Step 1/${spec.phases.length}</span>
              <input type="range" min="0" max="1000" value="0" class="s3d-scrubber" data-s3d-scrubber aria-label="Timeline scrubber">
            </div>
          </div>
        </div>

        ${hasCurve ? `
        <div class="s3d-side">
          <div class="s3d-trace-box">
            <div class="s3d-trace-head">
              <span>${escapeHtml(spec.curve.label)}</span>
              <strong data-s3d-curve-val></strong>
            </div>
            <canvas class="s3d-trace" data-s3d-trace></canvas>
          </div>
          <div class="s3d-states-box">
            <div class="s3d-states-title">Live Structure States</div>
            <div class="s3d-states-list" data-s3d-states></div>
          </div>
        </div>` : ''}
      </div>

      <div class="s3d-phases" role="tablist" aria-label="Mechanism phases" data-s3d-phases>
        ${spec.phases.map((ph, i) => `<button type="button" class="s3d-phase-btn" data-s3d-phase="${i}">${escapeHtml(ph.name)}</button>`).join('')}
      </div>

      <div class="s3d-teach-grid">
        <div class="s3d-teach-card">
          <div class="s3d-teach-eyebrow">Plain-English Mental Picture</div>
          <div class="s3d-teach-title" data-s3d-title></div>
          <p class="s3d-teach-body" data-s3d-explain></p>
        </div>
        <div class="s3d-teach-card s3d-hy-card">
          <div class="s3d-teach-eyebrow s3d-hy-eyebrow">Exam High-Yield &amp; Clinical Tie-In</div>
          <p class="s3d-teach-body" data-s3d-hy></p>
          <div class="s3d-bottom-line" data-s3d-bottom></div>
        </div>
      </div>
    </div>`;

  const root = container.querySelector('.s3d-card');
  const glCanvas = root.querySelector('[data-s3d-gl]');
  const hudCanvas = root.querySelector('[data-s3d-hud]');
  const hctx = hudCanvas.getContext('2d');
  const traceCanvas = root.querySelector('[data-s3d-trace]');
  const tctx = traceCanvas ? traceCanvas.getContext('2d') : null;

  const els = {
    metric: root.querySelector('[data-s3d-metric]'),
    badge: root.querySelector('[data-s3d-badge]'),
    play: root.querySelector('[data-s3d-play]'),
    reset: root.querySelector('[data-s3d-reset]'),
    speed: root.querySelector('[data-s3d-speed]'),
    scrubber: root.querySelector('[data-s3d-scrubber]'),
    time: root.querySelector('[data-s3d-time]'),
    curveVal: root.querySelector('[data-s3d-curve-val]'),
    states: root.querySelector('[data-s3d-states]'),
    title: root.querySelector('[data-s3d-title]'),
    explain: root.querySelector('[data-s3d-explain]'),
    hy: root.querySelector('[data-s3d-hy]'),
    bottom: root.querySelector('[data-s3d-bottom]'),
    phases: root.querySelector('[data-s3d-phases]'),
  };

  // ---- WebGL setup ----
  const gl = glCanvas.getContext('webgl', { antialias: true, alpha: false });
  let prog = null, sphereBuf = null, cylBuf = null, uLoc = null, boundMesh = null;

  if (gl) {
    const vs = `
      attribute vec3 aPos, aNorm;
      uniform mat4 uVP;
      uniform vec3 uPos, uScale;
      varying vec3 vNorm;
      void main() {
        vec3 p = aPos * uScale + uPos;
        gl_Position = uVP * vec4(p, 1.0);
        vNorm = normalize(aNorm / uScale);
      }`;
    const fs = `
      precision mediump float;
      uniform vec3 uColor;
      varying vec3 vNorm;
      void main() {
        vec3 n = normalize(vNorm);
        vec3 l1 = normalize(vec3(0.5, 0.85, 0.7));
        vec3 l2 = normalize(vec3(-0.6, -0.4, 0.5));
        float diff = max(dot(n, l1), 0.0) * 0.72 + max(dot(n, l2), 0.0) * 0.22;
        float spec = pow(max(dot(reflect(-l1, n), vec3(0.0, 0.0, 1.0)), 0.0), 22.0) * 0.34;
        gl_FragColor = vec4(uColor * (0.34 + diff) + vec3(spec), 1.0);
      }`;
    const compile = (type, src) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      return s;
    };
    prog = gl.createProgram();
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, vs));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    gl.useProgram(prog);
    gl.enable(gl.DEPTH_TEST);
    sphereBuf = buildSphere(gl, 10, 14);
    cylBuf = buildCylinder(gl, 12);
    uLoc = {
      aPos: gl.getAttribLocation(prog, 'aPos'),
      aNorm: gl.getAttribLocation(prog, 'aNorm'),
      uVP: gl.getUniformLocation(prog, 'uVP'),
      uPos: gl.getUniformLocation(prog, 'uPos'),
      uScale: gl.getUniformLocation(prog, 'uScale'),
      uColor: gl.getUniformLocation(prog, 'uColor'),
    };
  }

  function bindMesh(m) {
    if (boundMesh === m) return;
    boundMesh = m;
    gl.bindBuffer(gl.ARRAY_BUFFER, m.pb);
    gl.enableVertexAttribArray(uLoc.aPos);
    gl.vertexAttribPointer(uLoc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nb);
    gl.enableVertexAttribArray(uLoc.aNorm);
    gl.vertexAttribPointer(uLoc.aNorm, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib);
  }

  function drawObj(mesh, x, y, z, sx, sy, sz, rgb) {
    bindMesh(mesh);
    gl.uniform3f(uLoc.uPos, x, y, z);
    gl.uniform3f(uLoc.uScale, sx, sy, sz);
    gl.uniform3f(uLoc.uColor, rgb[0], rgb[1], rgb[2]);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
  }

  // ---- Pre-build background lipid / vessel / organelle scaffolds ----
  const lipids = [];
  if (spec.layout === 'membrane') {
    for (let gx = -2.7; gx <= 2.71; gx += 0.32) {
      for (let gz = -0.95; gz <= 0.96; gz += 0.34) {
        const hit = spec.structures.some((s) => Math.hypot(gx - s.x, gz - s.z) < 0.46);
        if (!hit) lipids.push({ x: gx, z: gz, yOff: 0, phase: gx * 1.4 + gz * 1.8 });
      }
    }
  } else if (spec.layout === 'synapse') {
    for (const yOff of [0.85, -0.85]) {
      for (let gx = -2.5; gx <= 2.51; gx += 0.36) {
        for (let gz = -0.8; gz <= 0.81; gz += 0.38) {
          lipids.push({ x: gx, z: gz, yOff, phase: gx * 1.3 + gz * 1.7 + yOff });
        }
      }
    }
  }

  // ---- Initialize 3D particle pools ----
  const structById = new Map(spec.structures.map((s) => [s.id, s]));
  const particlePool = [];
  for (const sp of spec.particles) {
    for (let i = 0; i < sp.count; i++) {
      const base =
        sp.home === 'top' ? { x: -2.4 + Math.random() * 4.8, y: 0.78 + Math.random() * 0.85 }
        : sp.home === 'bottom' ? { x: -2.4 + Math.random() * 4.8, y: -0.78 - Math.random() * 0.85 }
        : sp.home === 'left' ? { x: -2.5 + Math.random() * 0.9, y: -0.8 + Math.random() * 1.6 }
        : sp.home === 'right' ? { x: 1.6 + Math.random() * 0.9, y: -0.8 + Math.random() * 1.6 }
        : { x: -1.4 + Math.random() * 2.8, y: -0.5 + Math.random() * 1.0 };
      particlePool.push({
        spec: sp,
        idx: i,
        x: base.x,
        y: base.y,
        z: -0.75 + Math.random() * 1.5,
        p: Math.random(),
      });
    }
  }

  // ---- Camera & interaction state ----
  let camYaw = -0.34, camPitch = 0.24, camDist = 6.2;
  let velYaw = 0, velPitch = 0;
  let dragging = false, lastX = 0, lastY = 0;

  const onDown = (e) => {
    dragging = true;
    velYaw = 0;
    velPitch = 0;
    lastX = e.clientX;
    lastY = e.clientY;
    glCanvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    velYaw = dx * 0.014;
    velPitch = dy * 0.011;
    camYaw += velYaw;
    camPitch = Math.max(-1.1, Math.min(1.1, camPitch + velPitch));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = () => { dragging = false; };
  const onWheel = (e) => {
    e.preventDefault();
    camDist = Math.max(3.6, Math.min(10.5, camDist + e.deltaY * 0.004));
  };

  glCanvas.addEventListener('pointerdown', onDown);
  glCanvas.addEventListener('pointermove', onMove);
  glCanvas.addEventListener('pointerup', onUp);
  glCanvas.addEventListener('pointercancel', onUp);
  glCanvas.addEventListener('wheel', onWheel, { passive: false });

  // ---- Playback state ----
  let t = 0.02, playing = true, speed = 1, lastTs = performance.now(), visible = true, destroyed = false, rafId = 0;

  function phaseBlend(u) {
    const n = spec.phases.length;
    const scaled = Math.max(0, Math.min(n - 0.0001, u * n));
    const idx = Math.floor(scaled);
    const nextIdx = Math.min(n - 1, idx + 1);
    const frac = scaled - idx;
    const smooth = frac > 0.72 ? (frac - 0.72) / 0.28 : 0;
    const pA = spec.phases[idx];
    const pB = spec.phases[nextIdx];
    const open = {};
    const inactivated = {};
    for (const s of spec.structures) {
      open[s.id] = pA.open[s.id] * (1 - smooth) + pB.open[s.id] * smooth;
      inactivated[s.id] = pA.inactivated[s.id] * (1 - smooth) + pB.inactivated[s.id] * smooth;
    }
    return { idx, phase: pA, open, inactivated };
  }

  let lastPhaseIdx = -1;
  let lastStatesHtml = '';
  let lastTraceT = -1;
  function syncUI() {
    const { idx, phase, open, inactivated } = phaseBlend(t);
    els.time.textContent = `Step ${idx + 1}/${spec.phases.length}`;
    if (els.curveVal && spec.curve) {
      const val = evaluateCurve(spec.curve, t);
      els.curveVal.textContent = `${val > 0 && spec.curve.min < 0 ? '+' : ''}${Math.round(val)} ${spec.curve.unit}`;
    }
    if (idx !== lastPhaseIdx) {
      lastPhaseIdx = idx;
      els.badge.textContent = phase.name;
      els.metric.textContent = phase.metric || '';
      els.metric.hidden = !phase.metric;
      els.title.textContent = phase.title;
      els.explain.textContent = phase.explain;
      els.hy.textContent = phase.highYield || 'Focus on the mechanistic link between structure state and particle flux.';
      els.bottom.textContent = phase.bottomLine ? `Exam Bottom Line: ${phase.bottomLine}` : '';
      els.bottom.hidden = !phase.bottomLine;
      els.phases.querySelectorAll('.s3d-phase-btn').forEach((b, i) => b.classList.toggle('active', i === idx));
    }
    if (els.states) {
      const nextStatesHtml = spec.structures
        .map((s) => {
          const inact = inactivated[s.id] > 0.5;
          const act = open[s.id] > 0.5;
          const stateText = inact ? 'BLOCKED / INACTIVE' : act ? 'ACTIVE / OPEN' : 'RESTING / CLOSED';
          const cls = inact ? 'is-blocked' : act ? 'is-active' : '';
          return `<div class="s3d-state-row"><span>${escapeHtml(s.label)}</span><strong class="${cls}">${stateText}</strong></div>`;
        })
        .join('');
      if (nextStatesHtml !== lastStatesHtml) {
        lastStatesHtml = nextStatesHtml;
        els.states.innerHTML = nextStatesHtml;
      }
    }
  }

  // ---- Wire UI buttons ----
  els.play.addEventListener('click', () => {
    playing = !playing;
    els.play.textContent = playing ? 'Pause' : 'Play';
  });
  els.reset.addEventListener('click', () => {
    camYaw = -0.34; camPitch = 0.24; camDist = 6.2; velYaw = 0; velPitch = 0;
  });
  els.speed.addEventListener('change', () => { speed = Number(els.speed.value) || 1; });
  els.scrubber.addEventListener('input', () => {
    t = Number(els.scrubber.value) / 1000;
    playing = false;
    els.play.textContent = 'Play';
    syncUI();
  });
  els.phases.addEventListener('click', (e) => {
    const b = e.target.closest('[data-s3d-phase]');
    if (!b) return;
    const i = Number(b.dataset.s3dPhase);
    t = (i + 0.15) / spec.phases.length;
    els.scrubber.value = Math.round(t * 1000);
    syncUI();
  });
  root.querySelector('[data-s3d-fs]')?.addEventListener('click', () => {
    root.classList.toggle('is-fullscreen');
  });
  root.querySelector('[data-s3d-regen]')?.addEventListener('click', () => opts.onRegenerate?.());
  root.querySelector('[data-s3d-close]')?.addEventListener('click', () => opts.onClose?.());

  // ---- Structure geometry renderers ----
  function drawStructure(s, openAmt, inactAmt, nowSec) {
    const rgb = s.rgb;
    if (s.kind === 'channel' || s.kind === 'pump' || s.kind === 'gate') {
      const staves = 8;
      const rad = 0.20 + openAmt * 0.14;
      const pulse = s.kind === 'pump' ? 0.04 * Math.sin(nowSec * 2.2) : 0;
      for (let i = 0; i < staves; i++) {
        const a = (i / staves) * Math.PI * 2;
        drawObj(cylBuf, s.x + Math.cos(a) * (rad + pulse), s.y, s.z + Math.sin(a) * (rad + pulse), 0.08, 1.0, 0.08, rgb);
      }
    } else if (s.kind === 'receptor' || s.kind === 'antibody') {
      const dir = s.y >= 0 ? -1 : 1;
      const spread = 0.14 + openAmt * 0.10;
      drawObj(cylBuf, s.x, s.y, s.z, 0.08, 0.42, 0.08, rgb);
      drawObj(sphereBuf, s.x - spread, s.y + dir * 0.24, s.z, 0.11, 0.11, 0.11, rgb);
      drawObj(sphereBuf, s.x + spread, s.y + dir * 0.24, s.z, 0.11, 0.11, 0.11, rgb);
    } else if (s.kind === 'helix') {
      for (let i = 0; i < 12; i++) {
        const u = (i / 11 - 0.5) * 2.2;
        const ang = u * 2.8 + nowSec * (0.4 + openAmt * 0.8);
        const r = 0.28;
        drawObj(sphereBuf, s.x + Math.cos(ang) * r, s.y + u * 0.7, s.z + Math.sin(ang) * r, 0.08, 0.08, 0.08, rgb);
        drawObj(sphereBuf, s.x - Math.cos(ang) * r, s.y + u * 0.7, s.z - Math.sin(ang) * r, 0.08, 0.08, 0.08, [0.06, 0.72, 0.86]);
        drawObj(cylBuf, s.x, s.y + u * 0.7, s.z, 0.03, 0.03, 0.45, [0.85, 0.85, 0.90]);
      }
    } else {
      // enzyme / cell / plaque / blocker
      const sc = 0.26 + openAmt * 0.07;
      drawObj(sphereBuf, s.x, s.y, s.z, sc, sc * 0.85, sc, rgb);
      drawObj(sphereBuf, s.x + sc * 0.65, s.y + 0.08, s.z + 0.06, sc * 0.55, sc * 0.55, sc * 0.55, rgb);
    }

    // Animated red inactivation h-gate / drug blocker plug
    if (s.hasInactivationGate || inactAmt > 0.05) {
      const swing = (1 - inactAmt) * 1.15;
      const bx = s.x + Math.sin(swing) * 0.40;
      const by = s.y - 0.56 - (1 - Math.cos(swing)) * 0.20;
      const red = [0.94, 0.24, 0.28];
      drawObj(sphereBuf, bx, by, s.z + 0.08, 0.14, 0.14, 0.14, red);
      drawObj(cylBuf, (s.x + 0.26 + bx) * 0.5, (s.y - 0.50 + by) * 0.5, s.z + 0.04, 0.032, 0.30, 0.032, red);
    }
  }

  function renderFrame(dt) {
    if (!dragging) {
      camYaw += velYaw;
      camPitch = Math.max(-1.1, Math.min(1.1, camPitch + velPitch));
      velYaw *= 0.91;
      velPitch *= 0.91;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = glCanvas.getBoundingClientRect();
    const w = Math.max(260, Math.floor(rect.width));
    const h = Math.max(240, Math.floor(rect.height));
    if (glCanvas.width !== w * dpr || glCanvas.height !== h * dpr) {
      glCanvas.width = w * dpr;
      glCanvas.height = h * dpr;
      hudCanvas.width = w * dpr;
      hudCanvas.height = h * dpr;
    }

    const dark = isDarkTheme();
    const clearRgb = dark ? [0.07, 0.09, 0.15] : [0.95, 0.97, 1.0];
    const { phase, open, inactivated } = phaseBlend(t);
    const nowSec = performance.now() * 0.002;
    const vp = mat4Mul(mat4Perspective(0.75, w / h, 0.1, 40), mat4View(camYaw, camPitch, camDist));

    if (gl) {
      gl.viewport(0, 0, w * dpr, h * dpr);
      gl.clearColor(clearRgb[0], clearRgb[1], clearRgb[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(uLoc.uVP, false, vp);

      // 1. Layout background scaffold
      const lh = dark ? [0.42, 0.50, 0.64] : [0.55, 0.62, 0.72];
      const lt = dark ? [0.28, 0.34, 0.46] : [0.72, 0.77, 0.84];
      if (spec.layout === 'membrane' || spec.layout === 'synapse') {
        const halfH = spec.layout === 'synapse' ? 0.18 : 0.34;
        for (const l of lipids) {
          const wv = Math.sin(nowSec + l.phase) * 0.025;
          drawObj(sphereBuf, l.x, l.yOff + halfH + wv, l.z, 0.07, 0.07, 0.07, lh);
          drawObj(sphereBuf, l.x, l.yOff - halfH + wv, l.z, 0.07, 0.07, 0.07, lh);
          drawObj(cylBuf, l.x, l.yOff + wv, l.z, 0.024, halfH * 1.85, 0.024, lt);
        }
      } else if (spec.layout === 'vessel') {
        for (let gx = -2.6; gx <= 2.61; gx += 0.52) {
          for (let i = 0; i < 10; i++) {
            const a = (i / 10) * Math.PI * 2;
            drawObj(sphereBuf, gx, Math.cos(a) * 1.15, Math.sin(a) * 1.05, 0.075, 0.075, 0.075, [0.76, 0.34, 0.38]);
          }
        }
      } else if (spec.layout === 'organelle') {
        for (let i = 0; i < 20; i++) {
          const a = (i / 20) * Math.PI * 2;
          drawObj(sphereBuf, Math.cos(a) * 2.35, Math.sin(a) * 1.15, -0.5, 0.08, 0.08, 0.08, lh);
        }
      }

      // 2. Biomedical 3D structures
      for (const s of spec.structures) {
        drawStructure(s, open[s.id], inactivated[s.id], nowSec);
      }
    }

    // 3. Update 3D particle kinematics (shared by WebGL and Canvas-2D fallback)
    const flowByParticle = new Map();
    for (const fl of phase.flows) flowByParticle.set(fl.particle, fl);

    for (const pt of particlePool) {
      const fl = flowByParticle.get(pt.spec.id);
      const target = fl ? structById.get(fl.through) : null;
      if (fl && target && fl.rate > 0.05 && pt.idx % 2 === 0) {
        pt.p = (pt.p + dt * 0.95 * speed * fl.rate) % 1;
        if (fl.dir === 'down') {
          pt.x = target.x + Math.sin(pt.p * 7 + pt.idx) * 0.07;
          pt.z = target.z + Math.cos(pt.p * 7 + pt.idx) * 0.07;
          pt.y = 1.55 - pt.p * 3.1;
        } else if (fl.dir === 'up') {
          pt.x = target.x + Math.sin(pt.p * 7 + pt.idx) * 0.07;
          pt.z = target.z + Math.cos(pt.p * 7 + pt.idx) * 0.07;
          pt.y = -1.55 + pt.p * 3.1;
        } else if (fl.dir === 'right') {
          pt.x = -2.4 + pt.p * (target.x + 2.45);
          pt.y = target.y + Math.sin(pt.p * 6 + pt.idx) * 0.14;
          pt.z = target.z + Math.cos(pt.p * 6 + pt.idx) * 0.14;
        } else if (fl.dir === 'left') {
          pt.x = 2.4 - pt.p * (2.45 - target.x);
          pt.y = target.y + Math.sin(pt.p * 6 + pt.idx) * 0.14;
          pt.z = target.z + Math.cos(pt.p * 6 + pt.idx) * 0.14;
        } else {
          const ang = pt.p * Math.PI * 2 + pt.idx;
          pt.x = target.x + Math.cos(ang) * 0.42;
          pt.y = target.y + Math.sin(ang) * 0.28;
          pt.z = target.z + Math.sin(ang) * 0.36;
        }
      } else {
        const restY = pt.spec.home === 'top' ? 1.2 : pt.spec.home === 'bottom' ? -1.2 : 0;
        pt.y += (restY + Math.sin(nowSec + pt.idx) * 0.30 - pt.y) * Math.min(1, dt * 2.5);
        pt.x += Math.cos(nowSec * 0.65 + pt.idx) * dt * 0.22;
        if (pt.x < -2.6) pt.x = 2.6;
        if (pt.x > 2.6) pt.x = -2.6;
      }
      if (gl) {
        const sz = pt.spec.size;
        drawObj(sphereBuf, pt.x, pt.y, pt.z, sz, sz, sz, pt.spec.rgb);
      }
    }

    // 4. Crisp 2D HUD overlay labels (and full 3D-projected fallback if WebGL is unavailable)
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, w, h);
    if (!gl) {
      hctx.fillStyle = dark ? '#111827' : '#f1f5f9';
      hctx.fillRect(0, 0, w, h);
      // Fallback membrane/vessel bar + 3D-projected structures & particles
      hctx.strokeStyle = dark ? '#334155' : '#cbd5e1';
      hctx.lineWidth = 3;
      const mL = projectTo2D(-2.5, 0, 0, vp, w, h);
      const mR = projectTo2D(2.5, 0, 0, vp, w, h);
      hctx.beginPath();
      hctx.moveTo(mL.sx, mL.sy);
      hctx.lineTo(mR.sx, mR.sy);
      hctx.stroke();
      for (const s of spec.structures) {
        const pt = projectTo2D(s.x, s.y, s.z, vp, w, h);
        hctx.fillStyle = s.color;
        hctx.beginPath();
        hctx.arc(pt.sx, pt.sy, 14 + open[s.id] * 8, 0, Math.PI * 2);
        hctx.fill();
        if (inactivated[s.id] > 0.5) {
          hctx.fillStyle = '#ef4444';
          hctx.beginPath();
          hctx.arc(pt.sx, pt.sy + 14, 7, 0, Math.PI * 2);
          hctx.fill();
        }
      }
      for (const pt of particlePool) {
        const p2 = projectTo2D(pt.x, pt.y, pt.z, vp, w, h);
        hctx.fillStyle = pt.spec.color;
        hctx.beginPath();
        hctx.arc(p2.sx, p2.sy, 5, 0, Math.PI * 2);
        hctx.fill();
      }
    }
    hctx.font = '600 11px system-ui, -apple-system, sans-serif';
    hctx.fillStyle = dark ? '#94a3b8' : '#475569';
    hctx.textAlign = 'left';
    hctx.fillText(spec.compartments.top, 10, 18);
    hctx.fillText(spec.compartments.bottom, 10, h - 8);

    hctx.textAlign = 'center';
    hctx.font = '600 12px system-ui, -apple-system, sans-serif';
    for (const s of spec.structures) {
      const ly = s.y >= 0 ? s.y + 0.78 : s.y - 0.74;
      const pt = projectTo2D(s.x, ly, s.z, vp, w, h);
      const tw = hctx.measureText(s.label).width + 10;
      hctx.fillStyle = dark ? 'rgba(15,23,42,0.72)' : 'rgba(255,255,255,0.82)';
      hctx.fillRect(pt.sx - tw / 2, pt.sy - 11, tw, 16);
      hctx.fillStyle = dark ? '#f8fafc' : '#0f172a';
      hctx.fillText(s.label, pt.sx, pt.sy + 1);
    }
  }

  function drawTrace() {
    if (!tctx || !spec.curve) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = traceCanvas.getBoundingClientRect();
    const w = Math.max(180, Math.floor(rect.width));
    const h = Math.max(140, Math.floor(rect.height));
    if (traceCanvas.width !== w * dpr || traceCanvas.height !== h * dpr) {
      traceCanvas.width = w * dpr;
      traceCanvas.height = h * dpr;
    }
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const dark = isDarkTheme();
    tctx.clearRect(0, 0, w, h);

    const padL = 38, padR = 10, padT = 12, padB = 18;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const { min, max } = spec.curve;
    const yOf = (v) => padT + ((max - v) / (max - min)) * plotH;

    tctx.font = '10px ui-monospace, monospace';
    tctx.textAlign = 'right';
    for (const r of spec.curve.refs || []) {
      const y = yOf(r.y);
      tctx.strokeStyle = r.accent ? '#f59e0b' : (dark ? '#334155' : '#cbd5e1');
      tctx.lineWidth = 1;
      tctx.setLineDash(r.accent ? [4, 3] : []);
      tctx.beginPath();
      tctx.moveTo(padL, y);
      tctx.lineTo(w - padR, y);
      tctx.stroke();
      tctx.fillStyle = r.accent ? '#f59e0b' : (dark ? '#94a3b8' : '#64748b');
      tctx.fillText(r.label, padL - 4, y + 3.5);
    }
    tctx.setLineDash([]);

    tctx.strokeStyle = '#6366f1';
    tctx.lineWidth = 2.4;
    tctx.beginPath();
    for (let i = 0; i <= 100; i++) {
      const u = i / 100;
      const x = padL + u * plotW;
      const y = yOf(evaluateCurve(spec.curve, u));
      if (i === 0) tctx.moveTo(x, y);
      else tctx.lineTo(x, y);
    }
    tctx.stroke();

    const px = padL + t * plotW;
    const py = yOf(evaluateCurve(spec.curve, t));
    tctx.fillStyle = '#ef4444';
    tctx.beginPath();
    tctx.arc(px, py, 5, 0, Math.PI * 2);
    tctx.fill();
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  function startLoop() {
    if (destroyed || rafId || !visible || document.hidden) return;
    lastTs = performance.now();
    rafId = requestAnimationFrame(tick);
  }

  function tick(now) {
    rafId = 0;
    if (destroyed || !visible || document.hidden) return;
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    if (playing) {
      t = (t + dt * 0.085 * speed) % 1;
      els.scrubber.value = Math.round(t * 1000);
      syncUI();
    }
    renderFrame(dt);
    if (t !== lastTraceT) {
      lastTraceT = t;
      drawTrace();
    }
    rafId = requestAnimationFrame(tick);
  }

  // Stop GPU loop completely when scrolled off-screen or tab is hidden (0% idle CPU/battery)
  let io = null;
  if (typeof IntersectionObserver !== 'undefined') {
    io = new IntersectionObserver((entries) => {
      visible = entries.some((e) => e.isIntersecting);
      if (visible) startLoop();
      else stopLoop();
    }, { threshold: 0.05 });
    io.observe(root);
  }
  const onVis = () => {
    if (document.hidden) stopLoop();
    else startLoop();
  };
  document.addEventListener('visibilitychange', onVis);

  // Re-render immediately on dark/light theme switch
  const mo = new MutationObserver(() => {
    if (!destroyed && visible) {
      lastTraceT = -1;
      renderFrame(0);
      drawTrace();
    }
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-bs-theme'] });

  syncUI();
  startLoop();

  return {
    spec,
    destroy() {
      destroyed = true;
      stopLoop();
      io?.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', onVis);
      glCanvas.removeEventListener('pointerdown', onDown);
      glCanvas.removeEventListener('pointermove', onMove);
      glCanvas.removeEventListener('pointerup', onUp);
      glCanvas.removeEventListener('pointercancel', onUp);
      glCanvas.removeEventListener('wheel', onWheel);
      gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
    },
  };
}
