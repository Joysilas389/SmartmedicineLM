/*
 * Exam mode logic (no DOM): build a timed block from a tutor session's questions, shuffle,
 * score, and summarise. Questions use the recall-question shape:
 *   { stem, options: [{ id, text, correct, why, flip }], answer: { id, text, why }, topic?, src? }
 */

export const SECONDS_PER_QUESTION = 90;

/** A seeded shuffle (Fisher–Yates with a small LCG), so a block can be rebuilt the same way. */
export function shuffle(list, seed = Date.now()) {
  const a = [...list];
  let x = seed % 2147483647 || 1;
  const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Shuffles a question's options and relabels them A, B, C… so the learner cannot answer by
 * remembering the letter; the explanations move with their options.
 */
export function relabel(q, seed) {
  const opts = shuffle(q.options, seed).map((o, i) => ({ ...o, id: 'ABCDEFGH'[i] }));
  const right = opts.find((o) => o.correct);
  return { ...q, options: opts, answer: { ...q.answer, id: right.id, text: right.text } };
}

/** The block: up to `count` questions in random order, options shuffled, with its time limit. */
export function buildBlock(questions, { count = 40, seed = Date.now() } = {}) {
  const picked = shuffle(questions, seed).slice(0, Math.max(1, count));
  const items = picked.map((q, i) => relabel(q, seed + i * 7919));
  return { items, answers: {}, firstAnswers: {}, crossed: {}, flags: {}, startedAt: Date.now(), seconds: items.length * SECONDS_PER_QUESTION };
}

/** Score and per-question results. */
export function scoreBlock(block) {
  const rows = block.items.map((q, i) => {
    const picked = block.answers[i] || null;
    const first = block.firstAnswers?.[i] || picked;
    const right = q.options.find((o) => o.correct);
    return { i, picked, first, right: right.id, correct: picked === right.id, flagged: Boolean(block.flags[i]), topic: q.topic || '' };
  });
  const correct = rows.filter((r) => r.correct).length;
  const answered = rows.filter((r) => r.picked).length;
  return { rows, correct, answered, total: rows.length, percent: rows.length ? Math.round((correct / rows.length) * 100) : 0 };
}

/** Tracks answer changes (Right→Wrong, Wrong→Right, Wrong→Wrong) like UWorld/NBME performance analytics. */
export function answerChanges(block) {
  let rightToWrong = 0;
  let wrongToRight = 0;
  let wrongToWrong = 0;
  const firsts = block?.firstAnswers || {};
  const finals = block?.answers || {};
  for (let i = 0; i < (block?.items?.length || 0); i++) {
    const first = firsts[i];
    const fin = finals[i];
    if (!first || !fin || first === fin) continue;
    const right = block.items[i].options.find((o) => o.correct)?.id;
    if (first === right && fin !== right) rightToWrong++;
    else if (first !== right && fin === right) wrongToRight++;
    else wrongToWrong++;
  }
  return { rightToWrong, wrongToRight, wrongToWrong, totalChanged: rightToWrong + wrongToRight + wrongToWrong };
}

/** High-yield normal lab reference values for timed Exam Mode (NBME / USMLE / CRE). */
export const LAB_VALUES = [
  { group: 'BMP & Electrolytes', name: 'Sodium (Na⁺)', range: '136–145 mEq/L (mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Potassium (K⁺)', range: '3.5–5.0 mEq/L (mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Chloride (Cl⁻)', range: '95–105 mEq/L (mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Bicarbonate (HCO₃⁻)', range: '22–28 mEq/L (mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'BUN / Urea', range: '7–18 mg/dL (2.5–6.4 mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Creatinine (Cr)', range: '0.6–1.2 mg/dL (53–106 µmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Glucose (fasting)', range: '70–100 mg/dL (3.9–5.6 mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Calcium (Ca²⁺, total)', range: '8.4–10.2 mg/dL (2.1–2.55 mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Magnesium (Mg²⁺)', range: '1.5–2.0 mEq/L (0.75–1.0 mmol/L)' },
  { group: 'BMP & Electrolytes', name: 'Phosphate (PO₄³⁻)', range: '3.0–4.5 mg/dL (0.97–1.45 mmol/L)' },
  { group: 'CBC & Coags', name: 'Hemoglobin (Hb)', range: 'M: 13.5–17.5 · F: 12.0–16.0 g/dL' },
  { group: 'CBC & Coags', name: 'Hematocrit (Hct)', range: 'M: 41–53% · F: 36–46%' },
  { group: 'CBC & Coags', name: 'MCV', range: '80–100 fL' },
  { group: 'CBC & Coags', name: 'WBC (Leukocytes)', range: '4,500–11,000 /mm³' },
  { group: 'CBC & Coags', name: 'Platelets', range: '150,000–400,000 /mm³' },
  { group: 'CBC & Coags', name: 'PT / INR', range: '11–15 s · INR 0.8–1.2' },
  { group: 'CBC & Coags', name: 'aPTT', range: '25–40 s' },
  { group: 'ABG', name: 'Arterial pH', range: '7.35–7.45' },
  { group: 'ABG', name: 'PaCO₂', range: '33–45 mm Hg' },
  { group: 'ABG', name: 'PaO₂', range: '75–105 mm Hg' },
  { group: 'LFTs & Pancreas', name: 'AST / ALT', range: '8–40 U/L' },
  { group: 'LFTs & Pancreas', name: 'Alkaline phosphatase', range: '25–100 U/L' },
  { group: 'LFTs & Pancreas', name: 'Bilirubin (total / direct)', range: '0.1–1.0 / 0.0–0.3 mg/dL' },
  { group: 'LFTs & Pancreas', name: 'Albumin', range: '3.5–5.5 g/dL' },
  { group: 'LFTs & Pancreas', name: 'Amylase / Lipase', range: '25–125 / 13–60 U/L' },
  { group: 'Endocrine & Cardiac', name: 'TSH', range: '0.5–5.0 µU/mL' },
  { group: 'Endocrine & Cardiac', name: 'HbA1c', range: '< 5.7% (DM ≥ 6.5%)' },
  { group: 'Endocrine & Cardiac', name: 'Troponin I', range: '< 0.04 ng/mL' },
  { group: 'Endocrine & Cardiac', name: 'BNP', range: '< 100 pg/mL' },
  { group: 'CSF', name: 'Opening pressure', range: '70–180 mm H₂O' },
  { group: 'CSF', name: 'CSF Glucose', range: '40–70 mg/dL (≥ 60% serum)' },
  { group: 'CSF', name: 'CSF Protein', range: '15–45 mg/dL' },
  { group: 'CSF', name: 'CSF Cell count', range: '0–5 lymphocytes /mm³' },
];

/** Topics missed, most-missed first. */
export function weakTopics(result) {
  const miss = new Map();
  for (const r of result.rows) if (!r.correct && r.topic) miss.set(r.topic, (miss.get(r.topic) || 0) + 1);
  return [...miss].sort((a, b) => b[1] - a[1]).map(([t, n]) => ({ topic: t, missed: n }));
}

/** "1:05:00" or "4:30" */
export function clock(sec) {
  const s = Math.max(0, Math.round(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`;
}

/** Validates an AI-written new question → recall-question shape, or null. */
export function readNewQuestion(obj, topic = '') {
  if (!obj || typeof obj.stem !== 'string' || obj.stem.split(/\s+/).length < 25 || !Array.isArray(obj.options)) return null;
  const opts = obj.options.slice(0, 8).map((o, i) => ({ id: 'ABCDEFGH'[i], text: String(o?.text || '').slice(0, 200), correct: Boolean(o?.correct), why: String(o?.why || '').slice(0, 400), flip: String(o?.flip || '').slice(0, 200) }));
  if (opts.length < 4 || opts.filter((o) => o.correct).length !== 1 || opts.some((o) => !o.text)) return null;
  const right = opts.find((o) => o.correct);
  return { stem: obj.stem.trim(), options: opts, answer: { id: right.id, text: right.text, why: right.why }, topic, fresh: true };
}

/** A question as plain text for the independent answer check (options labelled). */
export function asCheckText(q) {
  return `${q.stem}\n${q.options.map((o) => `${o.id}. ${o.text}`).join('\n')}`;
}
