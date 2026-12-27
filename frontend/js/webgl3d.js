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
  if (cw <= 0.05) return { sx: -999, sy: -999, visible: false };
  return { sx: (cx / cw * 0.5 + 0.5) * w, sy: (-cy / cw * 0.5 + 0.5) * h, visible: true };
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
            <span class="s3d-hint">Drag to spin · Pinch/scroll to zoom</span>
          </div>
          <div class="s3d-viewport">
            <canvas class="s3d-gl" data-s3d-gl></canvas>
            <canvas class="s3d-hud" data-s3d-hud></canvas>
          </div>
          <div class="s3d-controls">
            <div class="s3d-ctrl-row">
              <button type="button" class="s3d-btn-primary" data-s3d-play>Pause</button>
              <button type="button" class="s3d-btn" data-s3d-reset>Reset 3D View</button>
              <span class="s3d-zoom-grp" role="group" aria-label="Zoom 3D view">
                <button type="button" class="s3d-icon-btn" data-s3d-zoom-in title="Zoom in" aria-label="Zoom in"><i class="bi bi-plus-lg"></i></button>
                <button type="button" class="s3d-icon-btn" data-s3d-zoom-out title="Zoom out" aria-label="Zoom out"><i class="bi bi-dash-lg"></i></button>
              </span>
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

        <div class="s3d-side">
          ${hasCurve ? `
          <div class="s3d-trace-box">
            <div class="s3d-trace-head">
              <span>${escapeHtml(spec.curve.label)}</span>
              <strong data-s3d-curve-val></strong>
            </div>
            <canvas class="s3d-trace" data-s3d-trace></canvas>
          </div>` : ''}
          <div class="s3d-states-box">
            <div class="s3d-states-title">3D Key &amp; Live States <small>(tap to highlight)</small></div>
            <div class="s3d-states-list" data-s3d-states></div>
          </div>
        </div>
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

  // ---- WebGL setup (with NaN-safe normals, link verification, and context-lost fallback) ----
  let gl = glCanvas.getContext('webgl', { antialias: true, alpha: false });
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
        vec3 safeScale = max(abs(uScale), vec3(0.001));
        vNorm = normalize(aNorm / safeScale);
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
    const linked = typeof gl.getProgramParameter === 'function'
      ? gl.getProgramParameter(prog, gl.LINK_STATUS) !== false
      : true;
    if (!linked) {
      // Fallback cleanly to Canvas-2D projected renderer rather than showing a black box
      gl = null;
    } else {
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

  // ---- Camera & interaction state (drag + two-finger pinch-to-zoom + wheel) ----
  let camYaw = -0.34, camPitch = 0.24, camDist = 6.2;
  let velYaw = 0, velPitch = 0;
  let dragging = false, lastX = 0, lastY = 0;
  const activePointers = new Map();
  let lastPinchDist = 0;

  const pinchDist = () => {
    if (activePointers.size < 2) return 0;
    const pts = [...activePointers.values()];
    return Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
  };
  const onDown = (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    velYaw = 0;
    velPitch = 0;
    if (activePointers.size === 1) {
      dragging = true;
      lastX = e.clientX;
      lastY = e.clientY;
    } else if (activePointers.size === 2) {
      dragging = false;
      lastPinchDist = pinchDist();
    }
    glCanvas.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e) => {
    if (!activePointers.has(e.pointerId)) return;
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (activePointers.size >= 2) {
      const d = pinchDist();
      if (lastPinchDist > 0 && d > 0) {
        camDist = Math.max(3.4, Math.min(10.5, camDist - (d - lastPinchDist) * 0.02));
      }
      lastPinchDist = d;
      return;
    }
    if (!dragging) return;
    const dx = e.clientX - lastX, dy = e.clientY - lastY;
    velYaw = dx * 0.014;
    velPitch = dy * 0.011;
    camYaw += velYaw;
    camPitch = Math.max(-1.1, Math.min(1.1, camPitch + velPitch));
    lastX = e.clientX;
    lastY = e.clientY;
  };
  const onUp = (e) => {
    activePointers.delete(e.pointerId);
    if (activePointers.size < 2) lastPinchDist = 0;
    if (activePointers.size === 1) {
      const [rem] = activePointers.values();
      dragging = true;
      lastX = rem.x;
      lastY = rem.y;
    } else {
      dragging = false;
    }
  };
  const onWheel = (e) => {
    e.preventDefault();
    camDist = Math.max(3.4, Math.min(10.5, camDist + e.deltaY * 0.004));
  };
  const onContextLost = (e) => {
    e.preventDefault?.();
    gl = null;
    boundMesh = null;
  };

  glCanvas.addEventListener('pointerdown', onDown);
  glCanvas.addEventListener('pointermove', onMove);
  glCanvas.addEventListener('pointerup', onUp);
  glCanvas.addEventListener('pointercancel', onUp);
  glCanvas.addEventListener('wheel', onWheel, { passive: false });
  glCanvas.addEventListener('webglcontextlost', onContextLost);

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
  let focusedIdx = -1;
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
        .map((s, si) => {
          const inact = inactivated[s.id] > 0.5;
          const act = open[s.id] > 0.5;
          const stateText = inact ? 'BLOCKED' : act ? 'ACTIVE' : 'RESTING';
          const cls = inact ? 'is-blocked' : act ? 'is-active' : '';
          const focused = focusedIdx === si ? ' is-focused' : '';
          return `<button type="button" class="s3d-state-row${focused}" data-s3d-focus="${si}"><span class="s3d-pin-num" style="background:${escapeHtml(s.color)}">${si + 1}</span><span class="s3d-state-name">${escapeHtml(s.label)}</span><strong class="${cls}">${stateText}</strong></button>`;
        })
        .join('');
      if (nextStatesHtml !== lastStatesHtml) {
        lastStatesHtml = nextStatesHtml;
        els.states.innerHTML = nextStatesHtml;
      }
    }
  }

  // ---- Wire UI buttons ----
  els.states?.addEventListener('click', (e) => {
    const b = e.target.closest('[data-s3d-focus]');
    if (!b) return;
    const idx = Number(b.dataset.s3dFocus);
    focusedIdx = focusedIdx === idx ? -1 : idx;
    lastStatesHtml = '';
    syncUI();
  });
  els.play.addEventListener('click', () => {
    playing = !playing;
    els.play.textContent = playing ? 'Pause' : 'Play';
  });
  els.reset.addEventListener('click', () => {
    camYaw = -0.34; camPitch = 0.24; camDist = 6.2; velYaw = 0; velPitch = 0; focusedIdx = -1;
    lastStatesHtml = '';
    syncUI();
  });
  root.querySelector('[data-s3d-zoom-in]')?.addEventListener('click', () => {
    camDist = Math.max(3.4, camDist - 0.8);
  });
  root.querySelector('[data-s3d-zoom-out]')?.addEventListener('click', () => {
    camDist = Math.min(10.5, camDist + 0.8);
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
  const setFullscreen = (on) => {
    root.classList.toggle('is-fullscreen', on);
    document.body?.classList?.toggle('s3d-fs-open', on);
    lastTraceT = -1;
    renderFrame(0);
    drawTrace();
  };
  root.querySelector('[data-s3d-fs]')?.addEventListener('click', () => {
    setFullscreen(!root.classList.contains('is-fullscreen'));
  });
  const onKeyDown = (e) => {
    if (e.key === 'Escape' && root.classList.contains('is-fullscreen')) {
      setFullscreen(false);
    }
  };
  const onResize = () => {
    if (destroyed || !visible) return;
    lastTraceT = -1;
    renderFrame(0);
    drawTrace();
  };
  document.addEventListener('keydown', onKeyDown);
  window.addEventListener?.('resize', onResize);
  root.querySelector('[data-s3d-regen]')?.addEventListener('click', () => opts.onRegenerate?.());
  root.querySelector('[data-s3d-close]')?.addEventListener('click', () => opts.onClose?.());

  // ---- Distinct 3D Biomedical Structure Renderers ----
  function drawStructure(s, si, openAmt, inactAmt, nowSec) {
    const isFocused = focusedIdx === si;
    const boost = isFocused ? 0.22 + 0.12 * Math.sin(nowSec * 4) : 0;
    const rgb = [
      Math.min(1, s.rgb[0] + boost),
      Math.min(1, s.rgb[1] + boost),
      Math.min(1, s.rgb[2] + boost),
    ];

    if (s.kind === 'channel' || s.kind === 'pump' || s.kind === 'gate') {
      const staves = s.kind === 'channel' ? 12 : 8;
      const rad = 0.20 + openAmt * 0.14;
      const pulse = s.kind === 'pump' ? 0.045 * Math.sin(nowSec * 2.4) : 0;
      for (let i = 0; i < staves; i++) {
        const a = (i / staves) * Math.PI * 2;
        drawObj(cylBuf, s.x + Math.cos(a) * (rad + pulse), s.y, s.z + Math.sin(a) * (rad + pulse), 0.068, 1.02, 0.068, rgb);
      }
      // Subtle top & bottom pore rim collar for clear 3D hollow lumen readability
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        drawObj(sphereBuf, s.x + Math.cos(a) * (rad + 0.04), s.y + 0.48, s.z + Math.sin(a) * (rad + 0.04), 0.062, 0.062, 0.062, rgb);
        drawObj(sphereBuf, s.x + Math.cos(a) * (rad + 0.04), s.y - 0.48, s.z + Math.sin(a) * (rad + 0.04), 0.062, 0.062, 0.062, rgb);
      }
    } else if (s.kind === 'antibody') {
      // True 3D Y-shaped IgG: Fc stem + two angled Fab arms + golden CDR antigen-binding tips
      const dir = s.y >= 0 ? -1 : 1;
      const spread = 0.22 + openAmt * 0.10;
      drawObj(cylBuf, s.x, s.y - dir * 0.12, s.z, 0.075, 0.42, 0.075, rgb);
      for (const side of [-1, 1]) {
        drawObj(sphereBuf, s.x + side * spread * 0.55, s.y + dir * 0.16, s.z, 0.09, 0.11, 0.09, rgb);
        drawObj(sphereBuf, s.x + side * spread, s.y + dir * 0.34, s.z, 0.10, 0.10, 0.10, rgb);
        drawObj(sphereBuf, s.x + side * (spread + 0.04), s.y + dir * 0.43, s.z, 0.065, 0.065, 0.065, [0.96, 0.78, 0.18]);
      }
    } else if (s.kind === 'receptor') {
      // Transmembrane stalk + flared extracellular docking cup + intracellular signaling tail
      const dir = s.y >= 0 ? -1 : 1;
      const spread = 0.16 + openAmt * 0.11;
      drawObj(cylBuf, s.x, s.y, s.z, 0.08, 0.46, 0.08, rgb);
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        drawObj(sphereBuf, s.x + Math.cos(a) * spread, s.y + dir * 0.24, s.z + Math.sin(a) * spread, 0.075, 0.075, 0.075, rgb);
      }
      drawObj(sphereBuf, s.x, s.y - dir * 0.28, s.z, 0.11, 0.09, 0.11, rgb);
    } else if (s.kind === 'enzyme') {
      // Sculpted bi-lobed catalytic domain with glowing active-site cleft
      const sc = 0.23 + openAmt * 0.06;
      drawObj(sphereBuf, s.x - sc * 0.55, s.y + 0.06, s.z, sc * 0.85, sc * 0.78, sc * 0.82, rgb);
      drawObj(sphereBuf, s.x + sc * 0.55, s.y - 0.05, s.z + 0.05, sc * 0.78, sc * 0.82, sc * 0.78, rgb);
      drawObj(sphereBuf, s.x, s.y + 0.22, s.z + 0.12, 0.085, 0.085, 0.085, [0.98, 0.82, 0.25]);
    } else if (s.kind === 'cell') {
      // 3D cell body with dark inner nucleus & surface receptor buds
      const sc = 0.30 + openAmt * 0.05;
      drawObj(sphereBuf, s.x, s.y, s.z, sc, sc * 0.88, sc, rgb);
      drawObj(sphereBuf, s.x, s.y + 0.04, s.z + sc * 0.55, sc * 0.48, sc * 0.45, sc * 0.48, [rgb[0] * 0.45, rgb[1] * 0.45, Math.min(1, rgb[2] * 0.65 + 0.2)]);
    } else if (s.kind === 'plaque') {
      // Asymmetric subintimal lipid-core dome + pale fibrous cap
      const sc = 0.32 + openAmt * 0.08;
      drawObj(sphereBuf, s.x, s.y, s.z, sc * 1.35, sc * 0.58, sc * 0.9, rgb);
      drawObj(sphereBuf, s.x, s.y + sc * 0.34, s.z, sc * 1.15, sc * 0.24, sc * 0.82, [0.88, 0.86, 0.82]);
    } else if (s.kind === 'helix') {
      for (let i = 0; i < 14; i++) {
        const u = (i / 13 - 0.5) * 2.1;
        const ang = u * 3.0 + nowSec * (0.4 + openAmt * 0.8);
        const r = 0.26;
        drawObj(sphereBuf, s.x + Math.cos(ang) * r, s.y + u * 0.65, s.z + Math.sin(ang) * r, 0.075, 0.075, 0.075, rgb);
        drawObj(sphereBuf, s.x - Math.cos(ang) * r, s.y + u * 0.65, s.z - Math.sin(ang) * r, 0.075, 0.075, 0.075, [0.06, 0.72, 0.86]);
        drawObj(cylBuf, s.x, s.y + u * 0.65, s.z, 0.028, 0.028, 0.44, [0.85, 0.85, 0.90]);
      }
    } else {
      // blocker: faceted crystalline cluster
      const sc = 0.22 + openAmt * 0.06;
      drawObj(sphereBuf, s.x, s.y, s.z, sc, sc, sc, rgb);
      drawObj(sphereBuf, s.x + 0.16, s.y + 0.12, s.z + 0.08, sc * 0.62, sc * 0.62, sc * 0.62, rgb);
      drawObj(sphereBuf, s.x - 0.14, s.y - 0.10, s.z - 0.06, sc * 0.58, sc * 0.58, sc * 0.58, rgb);
    }

    // Focus highlight ring when user taps a structure in the Key
    if (isFocused) {
      const haloR = 0.44 + 0.04 * Math.sin(nowSec * 5);
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + nowSec;
        drawObj(sphereBuf, s.x + Math.cos(a) * haloR, s.y, s.z + Math.sin(a) * haloR, 0.04, 0.04, 0.04, [1.0, 0.96, 0.55]);
      }
    }

    // Ball-and-chain inactivation h-gate ONLY on ion channels that have one; otherwise a clean 3D red inhibition ring when blocked
    const red = [0.94, 0.24, 0.28];
    if (s.hasInactivationGate && s.kind === 'channel') {
      const swing = (1 - inactAmt) * 1.15;
      const bx = s.x + Math.sin(swing) * 0.40;
      const by = s.y - 0.56 - (1 - Math.cos(swing)) * 0.20;
      drawObj(sphereBuf, bx, by, s.z + 0.08, 0.135, 0.135, 0.135, red);
      drawObj(cylBuf, (s.x + 0.26 + bx) * 0.5, (s.y - 0.50 + by) * 0.5, s.z + 0.04, 0.032, 0.30, 0.032, red);
    } else if (inactAmt > 0.15) {
      const collarR = 0.36;
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2;
        drawObj(sphereBuf, s.x + Math.cos(a) * collarR, s.y, s.z + Math.sin(a) * collarR, 0.055 * inactAmt, 0.055 * inactAmt, 0.055 * inactAmt, red);
      }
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
    const h = Math.max(260, Math.floor(rect.height));
    if (glCanvas.width !== w * dpr || glCanvas.height !== h * dpr) {
      glCanvas.width = w * dpr;
      glCanvas.height = h * dpr;
      hudCanvas.width = w * dpr;
      hudCanvas.height = h * dpr;
    }

    const dark = isDarkTheme();
    const clearRgb = dark ? [0.06, 0.08, 0.14] : [0.95, 0.97, 1.0];
    const { phase, open, inactivated } = phaseBlend(t);
    const nowSec = performance.now() * 0.002;
    // Auto-fit camera distance on narrow portrait phones so outer structures NEVER crop off-screen
    const aspect = w / h;
    const effectiveDist = camDist * (aspect < 1.25 ? Math.min(1.55, 1.25 / Math.max(0.72, aspect)) : 1);
    const vp = mat4Mul(mat4Perspective(0.75, aspect, 0.1, 45), mat4View(camYaw, camPitch, effectiveDist));

    if (gl) {
      gl.viewport(0, 0, w * dpr, h * dpr);
      gl.clearColor(clearRgb[0], clearRgb[1], clearRgb[2], 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.uniformMatrix4fv(uLoc.uVP, false, vp);

      // 1. Distinct 3D Layout Scaffolds
      const lh = dark ? [0.42, 0.50, 0.64] : [0.55, 0.62, 0.72];
      const lt = dark ? [0.28, 0.34, 0.46] : [0.72, 0.77, 0.84];
      if (spec.layout === 'membrane') {
        for (const l of lipids) {
          const wv = Math.sin(nowSec + l.phase) * 0.025;
          drawObj(sphereBuf, l.x, 0.34 + wv, l.z, 0.068, 0.068, 0.068, lh);
          drawObj(sphereBuf, l.x, -0.34 + wv, l.z, 0.068, 0.068, 0.068, lh);
          drawObj(cylBuf, l.x, wv, l.z, 0.022, 0.62, 0.022, lt);
        }
      } else if (spec.layout === 'synapse') {
        for (const l of lipids) {
          const wv = Math.sin(nowSec + l.phase) * 0.02;
          const curveY = l.yOff > 0 ? l.yOff + l.x * l.x * 0.04 : l.yOff - l.x * l.x * 0.03;
          drawObj(sphereBuf, l.x, curveY + 0.14 + wv, l.z, 0.062, 0.062, 0.062, l.yOff > 0 ? [0.36, 0.56, 0.76] : [0.54, 0.44, 0.78]);
          drawObj(sphereBuf, l.x, curveY - 0.14 + wv, l.z, 0.062, 0.062, 0.062, l.yOff > 0 ? [0.36, 0.56, 0.76] : [0.54, 0.44, 0.78]);
          drawObj(cylBuf, l.x, curveY + wv, l.z, 0.02, 0.24, 0.02, lt);
        }
      } else if (spec.layout === 'vessel') {
        for (let gx = -2.6; gx <= 2.61; gx += 0.48) {
          for (let i = 0; i < 12; i++) {
            const a = (i / 12) * Math.PI * 2;
            drawObj(sphereBuf, gx, Math.cos(a) * 1.18, Math.sin(a) * 1.05, 0.072, 0.072, 0.072, [0.76, 0.30, 0.35]);
          }
        }
      } else if (spec.layout === 'organelle') {
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          drawObj(sphereBuf, Math.cos(a) * 2.45, Math.sin(a) * 1.25, -0.45, 0.08, 0.08, 0.08, lh);
          drawObj(sphereBuf, Math.cos(a) * 1.95, Math.sin(a) * 0.92, -0.35, 0.055, 0.055, 0.055, lt);
        }
      } else if (spec.layout === 'molecular') {
        // Subtle 3D reference stage ring underneath floating molecular complexes
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * Math.PI * 2;
          drawObj(sphereBuf, Math.cos(a) * 2.25, -1.25, Math.sin(a) * 0.95, 0.045, 0.025, 0.045, lt);
        }
      }

      // 2. Biomedical 3D structures
      spec.structures.forEach((s, si) => drawStructure(s, si, open[s.id], inactivated[s.id], nowSec));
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
        } else if (fl.dir === 'dock') {
          // Converge smoothly from exterior onto the target binding pocket
          const approach = Math.min(1, pt.p * 1.35);
          const ang = pt.idx * 1.7 + nowSec * 0.6;
          const r = (1 - approach) * 1.25 + 0.14;
          pt.x = target.x + Math.cos(ang) * r;
          pt.y = target.y + (1 - approach) * 0.85 + Math.sin(pt.p * Math.PI * 2) * 0.06;
          pt.z = target.z + Math.sin(ang) * r * 0.7;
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
        // Flattened biconcave disc shape for RBCs in vessel layout
        const isRbc = spec.layout === 'vessel' && /rbc|blood/i.test(pt.spec.label);
        drawObj(sphereBuf, pt.x, pt.y, pt.z, sz * (isRbc ? 1.35 : 1), sz * (isRbc ? 0.55 : 1), sz * (isRbc ? 1.35 : 1), pt.spec.rgb);
      }
    }

    // 4. Crisp 2D HUD overlay (zero-overlap numbered pins on narrow screens, de-overlapped callouts on desktop)
    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, w, h);
    if (!gl) {
      hctx.fillStyle = dark ? '#0f172a' : '#f1f5f9';
      hctx.fillRect(0, 0, w, h);
      hctx.strokeStyle = dark ? '#475569' : '#94a3b8';
      hctx.lineWidth = 3;
      const drawBand = (yOff) => {
        const mL = projectTo2D(-2.5, yOff, 0, vp, w, h);
        const mR = projectTo2D(2.5, yOff, 0, vp, w, h);
        if (!mL.visible || !mR.visible) return;
        hctx.beginPath();
        hctx.moveTo(mL.sx, mL.sy);
        hctx.lineTo(mR.sx, mR.sy);
        hctx.stroke();
      };
      if (spec.layout === 'synapse') {
        drawBand(0.85);
        drawBand(-0.85);
      } else if (spec.layout === 'vessel') {
        hctx.strokeStyle = '#c2414c';
        drawBand(1.1);
        drawBand(-1.1);
      } else if (spec.layout === 'organelle') {
        const c = projectTo2D(0, 0, 0, vp, w, h);
        if (c.visible) {
          hctx.beginPath();
          hctx.ellipse?.(c.sx, c.sy, w * 0.36, h * 0.28, 0, 0, Math.PI * 2);
          hctx.stroke();
        }
      } else if (spec.layout === 'membrane') {
        drawBand(0.18);
        drawBand(-0.18);
      }
      for (const s of spec.structures) {
        const pt = projectTo2D(s.x, s.y, s.z, vp, w, h);
        if (!pt.visible) continue;
        const r = 13 + open[s.id] * 7;
        hctx.fillStyle = s.color;
        if (s.kind === 'channel' || s.kind === 'pump' || s.kind === 'gate') {
          hctx.fillRect(pt.sx - r * 0.75, pt.sy - r * 1.1, r * 1.5, r * 2.2);
          hctx.fillStyle = dark ? '#0f172a' : '#f1f5f9';
          hctx.fillRect(pt.sx - r * (0.2 + open[s.id] * 0.25), pt.sy - r * 1.15, r * (0.4 + open[s.id] * 0.5), r * 2.3);
        } else if (s.kind === 'antibody') {
          hctx.strokeStyle = s.color;
          hctx.lineWidth = 4;
          hctx.beginPath();
          hctx.moveTo(pt.sx, pt.sy + r);
          hctx.lineTo(pt.sx, pt.sy);
          hctx.lineTo(pt.sx - r * 0.85, pt.sy - r * 0.9);
          hctx.moveTo(pt.sx, pt.sy);
          hctx.lineTo(pt.sx + r * 0.85, pt.sy - r * 0.9);
          hctx.stroke();
        } else if (s.kind === 'plaque') {
          hctx.beginPath();
          hctx.ellipse?.(pt.sx, pt.sy, r * 1.4, r * 0.75, 0, 0, Math.PI * 2);
          hctx.fill();
        } else {
          hctx.beginPath();
          hctx.arc(pt.sx, pt.sy, r, 0, Math.PI * 2);
          hctx.fill();
        }
      }
      for (const pt of particlePool) {
        const p2 = projectTo2D(pt.x, pt.y, pt.z, vp, w, h);
        if (!p2.visible) continue;
        hctx.fillStyle = pt.spec.color;
        hctx.beginPath();
        hctx.arc(p2.sx, p2.sy, 5, 0, Math.PI * 2);
        hctx.fill();
      }
    }

    // Compartment banners (top & bottom, safely clipped inside canvas)
    hctx.font = '600 11px system-ui, -apple-system, sans-serif';
    hctx.fillStyle = dark ? '#94a3b8' : '#475569';
    hctx.textAlign = 'left';
    hctx.fillText(spec.compartments.top, 10, 18, w - 20);
    hctx.fillText(spec.compartments.bottom, 10, h - 8, w - 20);

    // Zero-overlap callout solver (only for structures in front of camera)
    const compactPins = w < 540;
    const callouts = spec.structures.map((s, si) => {
      const anchor = projectTo2D(s.x, s.y, s.z, vp, w, h);
      if (!anchor.visible) return null;
      const targetY = s.y >= 0 ? s.y + 0.88 : s.y - 0.84;
      const tip = projectTo2D(s.x, targetY, s.z, vp, w, h);
      const label = compactPins ? String(si + 1) : `${si + 1}. ${s.label}`;
      hctx.font = compactPins ? '700 12px system-ui, sans-serif' : '600 11.5px system-ui, sans-serif';
      const boxW = compactPins ? 24 : Math.min(w * 0.44, hctx.measureText(label).width + 14);
      const boxH = compactPins ? 24 : 20;
      const tx = tip.visible ? tip.sx : anchor.sx;
      const ty = tip.visible ? tip.sy : anchor.sy - 24;
      return {
        si, s, label, anchor, boxW, boxH,
        x: Math.max(8 + boxW / 2, Math.min(w - 8 - boxW / 2, tx)),
        y: Math.max(30 + boxH / 2, Math.min(h - 28 - boxH / 2, ty)),
      };
    }).filter(Boolean);

    // Iterative collision-avoidance pass so NO two pins or labels ever overlap!
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < callouts.length; i++) {
        for (let j = i + 1; j < callouts.length; j++) {
          const a = callouts[i], b = callouts[j];
          const minDx = (a.boxW + b.boxW) * 0.5 + 6;
          const minDy = (a.boxH + b.boxH) * 0.5 + 4;
          const dx = b.x - a.x, dy = b.y - a.y;
          if (Math.abs(dx) < minDx && Math.abs(dy) < minDy) {
            if (compactPins) {
              const push = (minDx - Math.abs(dx)) * 0.52 * (dx >= 0 ? 1 : -1);
              a.x = Math.max(18, Math.min(w - 18, a.x - push));
              b.x = Math.max(18, Math.min(w - 18, b.x + push));
            } else {
              const pushY = (minDy - Math.abs(dy)) * 0.55;
              a.y = Math.max(34, Math.min(h - 32, a.y - pushY));
              b.y = Math.max(34, Math.min(h - 32, b.y + pushY));
            }
          }
        }
      }
    }

    for (const c of callouts) {
      const isFocused = focusedIdx === c.si;
      // Thin leader line connecting callout pin to exact 3D structure center
      hctx.strokeStyle = isFocused ? '#facc15' : (dark ? 'rgba(226,232,240,0.45)' : 'rgba(15,23,42,0.35)');
      hctx.lineWidth = isFocused ? 2 : 1.1;
      hctx.beginPath();
      hctx.moveTo(c.anchor.sx, c.anchor.sy);
      hctx.lineTo(c.x, c.y);
      hctx.stroke();

      if (compactPins) {
        hctx.fillStyle = c.s.color;
        hctx.beginPath();
        hctx.arc(c.x, c.y, isFocused ? 13 : 11, 0, Math.PI * 2);
        hctx.fill();
        hctx.strokeStyle = isFocused ? '#facc15' : (dark ? '#0f172a' : '#ffffff');
        hctx.lineWidth = 2;
        hctx.stroke();
        hctx.fillStyle = '#ffffff';
        hctx.font = '700 12px system-ui, sans-serif';
        hctx.textAlign = 'center';
        hctx.fillText(c.label, c.x, c.y + 4);
      } else {
        hctx.fillStyle = dark ? 'rgba(15,23,42,0.88)' : 'rgba(255,255,255,0.92)';
        hctx.strokeStyle = isFocused ? '#facc15' : c.s.color;
        hctx.lineWidth = isFocused ? 2 : 1.25;
        hctx.beginPath();
        hctx.roundRect?.(c.x - c.boxW / 2, c.y - c.boxH / 2, c.boxW, c.boxH, 6);
        if (!hctx.roundRect) hctx.rect(c.x - c.boxW / 2, c.y - c.boxH / 2, c.boxW, c.boxH);
        hctx.fill();
        hctx.stroke();
        hctx.fillStyle = dark ? '#f8fafc' : '#0f172a';
        hctx.font = '600 11.5px system-ui, sans-serif';
        hctx.textAlign = 'center';
        hctx.fillText(c.label, c.x, c.y + 4, c.boxW - 8);
      }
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

    tctx.font = '10px ui-monospace, monospace';
    // Dynamically fit left margin to the widest reference label so words like "Threshold" NEVER clip!
    let maxRefW = 28;
    for (const r of spec.curve.refs || []) {
      maxRefW = Math.max(maxRefW, tctx.measureText(String(r.label || '')).width);
    }
    const padL = Math.min(Math.floor(w * 0.34), Math.ceil(maxRefW) + 12);
    const padR = 10, padT = 12, padB = 18;
    const plotW = w - padL - padR, plotH = h - padT - padB;
    const { min, max } = spec.curve;
    const yOf = (v) => padT + ((max - v) / (max - min)) * plotH;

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
      tctx.fillText(r.label, padL - 5, y + 3.5, padL - 8);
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
      document.body?.classList?.remove('s3d-fs-open');
      document.removeEventListener('visibilitychange', onVis);
      document.removeEventListener('keydown', onKeyDown);
      window.removeEventListener?.('resize', onResize);
      glCanvas.removeEventListener('pointerdown', onDown);
      glCanvas.removeEventListener('pointermove', onMove);
      glCanvas.removeEventListener('pointerup', onUp);
      glCanvas.removeEventListener('pointercancel', onUp);
      glCanvas.removeEventListener('wheel', onWheel);
      glCanvas.removeEventListener('webglcontextlost', onContextLost);
      gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
    },
  };
}
