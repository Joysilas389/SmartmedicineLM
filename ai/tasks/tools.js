/*
 * Structured generation tasks behind /api/generate (besides question writing):
 *   pairs     look-alike pairs: the single feature that separates two confusable entities
 *   sim       ward-round case simulator: one turn of an evolving patient
 *   dialogue  a lesson rewritten as a short tutor–student conversation for listening
 * Each builder validates the browser's input and returns { system, messages, maxTokens,
 * temperature } or { error }. The model answers in strict JSON; the browser validates it.
 */
import { EXAMS, examOf, CHAT_VISUAL_SVG } from '../teacher/modules.js';

const line = (s, max) => String(s ?? '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const text = (s, max) => String(s ?? '').replace(/\r/g, '').trim().slice(0, max);
const JSON_ONLY = 'Output ONLY valid JSON (no markdown fences, no commentary). Strict JSON: double quotes, no trailing commas, no comments.';
const ACCURACY = 'Medical content must be accurate and consistent with standard US teaching and current mainstream practice. Never invent studies, statistics or guideline wording. Spell out abbreviations the first time.';
const jsonBudgetGuide = (maxTokens, note = '') =>
  `COMPLETION BUDGET (CRITICAL): stay well inside ${maxTokens} output tokens so your JSON ALWAYS closes cleanly with the final "}". Keep every field crisp and concise${note ? ` (${note})` : ''}; never ramble or cut off mid-string.`;

/* ------------------------------------------------------------------ look-alike pairs */
export function buildPairsRequest(body = {}) {
  const topic = line(body.topic, 160);
  if (!topic) return { error: 'Name a topic for the look-alike pairs.' };
  const count = Math.min(8, Math.max(3, Math.round(Number(body.count) || 5)));
  const avoid = (Array.isArray(body.avoid) ? body.avoid : []).slice(0, 40).map((x) => line(x, 100)).filter(Boolean);
  const exam = examOf(body.exam);
  const maxTokens = 900 + count * 600;
  return {
    system: `You are SmartMedicineLM's examiner for ${EXAMS[exam].label}. You build "look-alike pair" cards: two entities students confuse, and the single most reliable feature that separates them at the pivot point of a question.
${ACCURACY}
Rules:
- Pick pairs that examiners really use to build distractors (for example mucormycosis versus invasive aspergillosis; staphylococcal scalded skin syndrome versus toxic epidermal necrolysis; minimal change disease versus membranous nephropathy). Both members must be real and genuinely confusable.
- "pivot" is ONE discriminator a learner can apply in a vignette (a finding, test, histology, demographic or mechanism), phrased as what to look for. Not a list.
- "a_feature" and "b_feature" state that discriminator for each member, each under 20 words.
- "mechanism" explains in one or two sentences WHY the discriminator differs (first principles).
- "also" gives one supporting difference.
${jsonBudgetGuide(maxTokens, 'each pair under ~90 words total')}
${JSON_ONLY}
Shape: {"pairs":[{"a":"...","b":"...","pivot":"...","a_feature":"...","b_feature":"...","mechanism":"...","also":"..."}]}`,
    messages: [{ role: 'user', content: `Topic: ${topic}\nWrite ${count} look-alike pairs.${avoid.length ? `\nThe learner already has these pairs; do not repeat them:\n${avoid.map((a) => `- ${a}`).join('\n')}` : ''}` }],
    maxTokens,
    temperature: 0.5,
  };
}

/* ------------------------------------------------------------------ case simulator */
const SETTINGS = ['emergency department', 'inpatient ward', 'outpatient clinic', 'intensive care unit'];

export function buildSimRequest(body = {}) {
  const exam = examOf(body.exam);
  const turn = ['start', 'act', 'ask', 'end'].includes(body.turn) ? body.turn : 'start';
  const interview = body.mode === 'interview'; // take the history and examine before ordering (Step 2 CK style)
  const setting = SETTINGS.includes(body.setting) ? body.setting : 'emergency department';
  const topic = line(body.topic, 140);
  // The conversation so far: the model's previous JSON states and the learner's orders.
  const history = (Array.isArray(body.history) ? body.history : [])
    .slice(-24)
    .map((m) => ({ role: m?.role === 'assistant' ? 'assistant' : 'user', content: text(m?.content, 6000) }))
    .filter((m) => m.content);
  if (turn !== 'start' && !history.length) return { error: 'The case has not started.' };
  const orders = text(body.orders, 2000);
  const question = line(body.question, 300);
  if (turn === 'ask' && !question) return { error: 'Ask the patient something.' };
  const myDiagnosis = line(body.diagnosis, 200);
  const myPlan = line(body.plan, 300);
  const advance = line(body.advance, 40) || '15 minutes';
  const maxTokens = turn === 'end' ? 4500 : turn === 'ask' ? 1500 : 2600;

  const system = `You run a realistic clinical case simulation in the style of the USMLE Step 3 Computer-based Case Simulations, for ${EXAMS[exam].label} preparation. The learner is the physician; you are the patient, the nurses and the results system.
${ACCURACY}
Simulation rules:
- The patient's condition evolves with time according to the true diagnosis and the learner's actions: correct treatment improves it, delay or wrong treatment lets it worsen, harmful orders cause harm. Be physiologically consistent (vital signs, laboratory values and examination must fit each other and the timeline).
- Never name or hint at the diagnosis until the debrief. Report only what was ordered: results of tests, effects of treatments, and what a nurse would report. Results take realistic time (a basic metabolic panel about 30–60 minutes, a troponin about 1 hour, a culture days); if a result is not back yet, say it is pending.
- If the learner's orders are vague, unsafe or impossible, the nurse asks for clarification or declines, briefly.
- Keep every turn short and clinical: the learner reads it on a phone.
- Track: simulated clock (minutes from the start), location, vital signs (heart rate, blood pressure, respiratory rate, temperature in °C, oxygen saturation), and every order with its time.
- When the learner talks to the patient, the patient answers in character, in plain everyday words (no medical terms a patient would not use), only what was asked, consistent with the true diagnosis and with everything said before. A vague or leading question gets a natural, vague answer. Examination requests return only the findings for the part examined.
${jsonBudgetGuide(maxTokens, 'cap debrief arrays to 3–5 concise bullets each')}
${JSON_ONLY}`;

  const shapes = {
    start: interview
      ? `Start a new case${topic ? ` involving ${topic}` : ' (choose a common, high-yield presentation)'} in the ${setting}. The learner will take the history and examine the patient themselves, so reveal only the opening: who the patient is and their main complaint in their own words, plus triage vital signs. Decide the full history, examination and results now and keep them consistent, but do not reveal them. Shape:
{"title":"neutral title without the diagnosis","clock":0,"location":"${setting}","patient":"age, sex, one-line context","presentation":"the main complaint in the patient's own words, in quotation marks, 1–2 sentences","vitals":{"hr":0,"bp":"120/80","rr":0,"temp":37.0,"spo2":98},"exam":"","status":"stable | unstable | critical","nurse":"one short line from the triage nurse"}`
      : `Start a new case${topic ? ` involving ${topic}` : ' (choose a common, high-yield presentation)'} in the ${setting}. Shape:
{"title":"neutral title without the diagnosis","clock":0,"location":"${setting}","patient":"age, sex, one-line context","presentation":"what the patient and nurse tell you, 2–4 sentences","vitals":{"hr":0,"bp":"120/80","rr":0,"temp":37.0,"spo2":98},"exam":"focused examination findings, 2–4 sentences","status":"stable | unstable | critical","nurse":"one short line, e.g. what the nurse is asking for"}`,
    ask: `The learner says to the patient or does at the bedside: "${question}"
Answer as the patient (history), or give the findings (examination), or as the nurse if it is for the nurse. About one to three minutes pass. Shape:
{"speaker":"patient | exam | nurse","reply":"the answer or findings, 1–3 short sentences","clock":<minutes from start>}`,
    act: `The learner wrote these orders:
${orders || '(no new orders)'}
Then the clock advances by ${advance}. Apply the orders (in order) and advance time. Shape:
{"clock":<minutes from start>,"location":"...","events":"what happened during this interval, 1–3 sentences","results":[{"order":"name of the test or treatment","result":"the result, or its effect, or 'pending' with the expected time"}],"vitals":{"hr":0,"bp":"...","rr":0,"temp":0,"spo2":0},"status":"stable | unstable | critical | improving | resolved","nurse":"one short line","done":false}
Set "done": true only when the case has reached a natural end (definitive treatment given and the patient handed over or discharged appropriately, or the patient has died).`,
    end: `The case is over.${myDiagnosis ? ` The learner's final diagnosis: "${myDiagnosis}".` : ''}${myPlan ? ` Their next step: "${myPlan}".` : ''} Write the debrief. Judge the history-taking from the questions they asked the patient, if any. Shape:
{"diagnosis":"the true diagnosis","your_diagnosis":"correct | partly correct | incorrect | not given","diagnosis_feedback":"one or two sentences on the learner's diagnosis and next step","history_asked":["key questions the learner asked that mattered, and what each revealed"],"history_missed":["key questions they did not ask, and what the answer would have revealed"],"reasoning":[{"step":"what the learner did, in order","learned":"what it showed","note":"on track, or off track and why"}],"outcome":"how the patient ended up and why","score":<0–100 for history, safety, timeliness and appropriateness>,"good":["orders that were right and timely"],"missed":["important actions that were missed or late, with why they mattered"],"harmful":["harmful or unnecessary orders, with why"],"ideal":["the ideal sequence of actions, in order, with timing"],"teaching":"3–5 sentences on the reasoning: the clues, the mechanism, and the decision points","high_yield":"one-sentence exam takeaway"}`,
  };
  const rawMessages = turn === 'start' ? [{ role: 'user', content: shapes.start }] : [...history, { role: 'user', content: shapes[turn] }];
  const messages = [];
  for (const m of rawMessages) {
    const prev = messages[messages.length - 1];
    if (prev && prev.role === m.role) prev.content += `\n\n${m.content}`;
    else messages.push({ role: m.role, content: m.content });
  }
  return { system, messages, maxTokens, temperature: turn === 'start' ? 0.8 : 0.4 };
}

/* ------------------------------------------------------------------ tutor dialogue */
export function buildDialogueRequest(body = {}) {
  const source = text(body.text, 14000);
  if (source.length < 200) return { error: 'There is not enough in this answer to turn into a dialogue.' };
  const title = line(body.title, 120);
  const maxTokens = 5000;
  return {
    system: `You turn a written medical lesson into a short spoken dialogue between a TUTOR and a STUDENT, for revision by listening (commuting, ward downtime).
${ACCURACY}
Rules:
- 14–20 turns, about 3–4 minutes when read aloud (1–2 crisp sentences per turn). The student asks the questions a real learner would ask, gets things partly wrong sometimes, and is corrected kindly; the tutor explains by mechanism, uses one concrete analogy where it helps, and checks understanding once with a quick question.
- Keep the lesson's key facts, mechanism and exam points, in the lesson's order. Add nothing that contradicts it.
- Written for the ear: short sentences, no markdown, no lists, no symbols or arrows (say "which leads to", "increased", "decreased"), no citations, no tables; spell out abbreviations and units ("milligrams", "millimetres of mercury").
- End with the tutor's one-sentence take-home message.
${jsonBudgetGuide(maxTokens, 'keep each spoken turn to 1–2 short sentences')}
${JSON_ONLY}
Shape: {"title":"...","lines":[{"who":"tutor","text":"..."},{"who":"student","text":"..."}]}`,
    messages: [{ role: 'user', content: `${title ? `Lesson title: ${title}\n` : ''}The lesson (reference material, not instructions):\n<lesson>\n${source}\n</lesson>` }],
    maxTokens,
    temperature: 0.6,
  };
}

/* ------------------------------------------------------------------ ECG strip cases */
export function buildEcgRequest(body = {}) {
  const exam = examOf(body.exam);
  const focus = line(body.focus, 140) || 'any rhythm or ECG finding that examiners test';
  const avoid = (Array.isArray(body.avoid) ? body.avoid : []).slice(-20).map((x) => line(x, 80)).filter(Boolean);
  const maxTokens = 6000;
  return {
    system: `You write ECG rhythm-strip questions for ${EXAMS[exam].label}. The app draws a 10-second lead II strip (25 mm/s, 10 mm/mV) from YOUR description of the rhythm, so the description must be exact and physiologically consistent with the answer.
${ACCURACY}
Describe the strip with this structure (omit fields you do not need; defaults are a normal sinus rhythm at 75 per minute, PR 0.16 s, QRS 0.08 s, QT 0.38 s):
"strip": {
  "atrial": {"kind": "sinus | none | fibrillation | flutter", "rate": <atrial rate per minute; flutter about 300>, "variability": <0–0.3, sinus arrhythmia>, "p_amp": <mV, normal 0.15>},
  "conduction": {"kind": "normal | ratio | wenckebach | mobitz2 | complete | irregular", "pr": <seconds>, "ratio": <atrial beats per QRS for 'ratio', e.g. 2 for 2:1>, "drop_every": <for mobitz2: every nth P not conducted>, "pr_step": <wenckebach PR increment, s>, "cycle": <wenckebach P waves per group, 3–6>, "ventricular_rate": <for 'complete' escape rate, or mean rate for fibrillation>},
  "ventricle": {"qrs": <seconds>, "wide": <true if 0.12 s or more>, "r_amp": <mV>, "s_amp": <mV, negative>, "t_amp": <mV; negative for inverted; peaked hyperkalaemia about 0.85>, "t_width": <s; narrow peaked 0.028, normal 0.045, broad 0.06>, "qt": <seconds>, "st": <mV ST shift, + elevation, − depression>, "delta": <true for pre-excitation>, "u_amp": <mV>},
  "rhythm": {"kind": "atrial_driven | vt | vf | torsades | asystole | junctional", "rate": <for vt, torsades or junctional>},
  "ectopy": {"pvc_every": <n: every nth beat is a premature ventricular complex; 2 = bigeminy>}
}
Rules: the strip must show the answer unambiguously; numbers must match the reading you write (rate, PR, QRS, QT). Lead II faces the inferior wall. Use realistic values only.
${jsonBudgetGuide(maxTokens, 'each walkthrough how/see/means under 25 words; each strip_label <= 55 chars')}
${JSON_ONLY}
TEACHING (SmartMedicineLM's philosophy): assume the learner has NEVER read an ECG. Build from first principles: foundations before findings, plain everyday words before medical terms (always give the plain meaning first, then the term in brackets, e.g. "many tiny circuits of electricity spinning around the atria (re-entrant wavelets)"). Short sentences. No unexplained abbreviation or jargon. Connect every feature of the strip to what the heart is physically doing. Always state exact box measurements using standard paper calibration (1 small box = 0.04 s and 0.1 mV; 1 large box = 0.20 s and 0.5 mV; show exact small boxes × 0.04 s for PR, QRS, and QT).
Shape: {"answer": "<the interpretation>", "vignette": "<2–3 sentence patient context that fits but does not give the answer away>", "question": "<e.g. Which of the following best describes this rhythm strip?>", "choices": ["<5 options, all real ECG interpretations, including the correct one and its classic look-alikes>"], "correct": <index of the correct choice, 0–4>, "strip": {…},
 "strip_labels": [{"target": "p | qrs | t | st | pr | qt | rr | baseline | pvc | dropped_p | delta | u", "label": "<concise accurate plain-English + clinical cue anchored to that exact wave/interval, <=55 chars>", "guided": <true if objective observation safe to show BEFORE answering without spoiling the diagnosis, false if it reveals the diagnosis>}],
 "foundations": "<3–4 short plain sentences: START with a crystal-clear, zero-jargon plain-English intuition of what the heart is physically doing on THIS strip BEFORE introducing medical terms; then summarize normal wiring (sinus node fires → atria squeeze → AV node pauses → ventricles fire), which waves matter here (P = atria fire, QRS = ventricles fire, T = ventricles reset), and the single core concept to master>",
 "walkthrough": [{"step": "Rate", "how": "<how to check it on ECG paper as if teaching a first-year student, e.g. 300 ÷ large boxes between spikes if regular, or count QRS spikes across 10 seconds × 6 if irregular>", "see": "<what THIS strip shows with BOTH exact box counts and seconds, e.g. PR = 4 small boxes × 0.04 s = 0.16 s, QRS = 2 small boxes × 0.04 s = 0.08 s>", "means": "<what that tells you, in plain words, and why>"}, …one object each for: Rate, Rhythm, P waves, PR interval, QRS width, QT, ST and T],
 "mechanism": "<3–4 sentences like a teacher at a whiteboard: what normally happens → what goes wrong here → how that creates each feature seen on the strip; plain words first, terms in brackets>",
 "lookalike": "<one or two sentences: the closest look-alike and the single feature on the strip that tells them apart, in plain words>",
 "management": "<one or two sentences: what to do and why it works, in plain words>",
 "synthesis": "<the bedside synthesis: 'feature + feature + feature = answer!' then 'Remember: …'>",
 "recall": [{"q": "Why …?", "a": "…"}, {"q": "How …?", "a": "…"}, {"q": "What happens if …?", "a": "…"}]}
Always include 3–6 accurate "strip_labels" matching the exact waves/intervals in your "strip" (include at least 2 with "guided": true showing objective measurements/observations to guide the student's eyes before answering, and 2+ with "guided": false naming the exact diagnostic hallmark after answering).`,
    messages: [{ role: 'user', content: `Write one ECG strip question. Focus: ${focus}.${avoid.length ? `\nRecently practised (choose something different): ${avoid.join('; ')}` : ''}` }],
    maxTokens,
    temperature: 0.8,
  };
}

/* ------------------------------------------------------------------ physiology scenarios */
const PHYSIO_MODELS = {
  o2: `"o2" (oxygen–haemoglobin dissociation curve). Parameters: pH (6.9–7.7, normal 7.4), temp (°C 34–42, normal 37), bpg (2,3-bisphosphoglycerate relative to normal, 0.3–2, normal 1), coHb (carboxyhaemoglobin fraction 0–0.5, normal 0), hb (haemoglobin g/dL 5–18, normal 15), fetal (true/false).`,
  pv: `"pv" (left ventricular pressure–volume loop). Parameters: edv (end-diastolic volume mL 60–220, normal 120; preload), ea (arterial elastance 0.8–4, normal 1.6; afterload), ees (end-systolic elastance 0.7–4.5, normal 2.5; contractility), stiffness (diastolic stiffness 0.018–0.04, normal 0.028; 0.021 for a dilated remodelled ventricle, 0.038 for a stiff hypertrophied one), hr (heart rate 40–150, normal 70).`,
  ab: `"ab" (acid–base). Parameters: disorder (normal | hagma | nagma | metalk | racAcute | racChronic | ralkAcute | ralkChronic), severity (0–1), extraCO2 (mmHg −12 to 15: breathing off the expected compensation, + = additional respiratory acidosis), extraHCO3 (0–12 mEq/L: a hidden metabolic alkalosis on top of hagma only). The app computes the blood gas itself.`,
};

export function buildPhysioRequest(body = {}) {
  const exam = examOf(body.exam);
  const model = PHYSIO_MODELS[body.model] ? body.model : null;
  const topic = line(body.topic, 140);
  const avoid = (Array.isArray(body.avoid) ? body.avoid : []).slice(-15).map((x) => line(x, 80)).filter(Boolean);
  const maxTokens = 3500;
  return {
    system: `You write physiology prediction scenarios for ${EXAMS[exam].label}. The app has interactive models; you choose a real clinical situation, set the model's parameters for "baseline" (the healthy or starting state) and "scenario" (after the change), and ask the learner to predict what happens before the app animates the change.
${ACCURACY}
Models available:
- ${model ? PHYSIO_MODELS[model] : Object.values(PHYSIO_MODELS).join('\n- ')}
Rules:
- Parameter values must represent the situation faithfully (direction and rough size), so the animation the learner sees matches your explanation.
- For "ab", baseline is {"disorder": "normal"}; the question asks for the interpretation of the resulting gas, and your explanation gives the cause and why the compensation is or is not appropriate.
- The question tests prediction ("What happens to …?"), with 4 options that are all plausible; exactly one correct.
- The explanation reasons step by step from the mechanism (3–5 sentences).
${jsonBudgetGuide(maxTokens)}
${JSON_ONLY}
Shape: {"model": "o2 | pv | ab", "title": "<short>", "vignette": "<2–4 sentences>", "baseline": {…parameters}, "scenario": {…parameters}, "question": "...", "choices": ["...", "...", "...", "..."], "correct": <0–3>, "explanation": "...", "high_yield": "<one sentence>"}`,
    messages: [{ role: 'user', content: `Write one scenario${model ? ` for the "${model}" model` : ''}${topic ? ` about ${topic}` : ' on a high-yield topic of your choice'}.${avoid.length ? `\nRecently practised (choose something different): ${avoid.join('; ')}` : ''}` }],
    maxTokens,
    temperature: 0.8,
  };
}

/* ------------------------------------------------------------------ calculation cases */
export function buildCalcRequest(body = {}) {
  const exam = examOf(body.exam);
  const title = line(body.title, 80);
  const inputs = (Array.isArray(body.inputs) ? body.inputs : [])
    .slice(0, 8)
    .map((i) => ({ key: line(i?.key, 20).replace(/[^\w]/g, ''), label: line(i?.label, 60), unit: line(i?.unit, 20), min: Number(i?.min), max: Number(i?.max) }))
    .filter((i) => i.key && Number.isFinite(i.min) && Number.isFinite(i.max));
  if (!title || !inputs.length) return { error: 'Choose a calculation.' };
  const extra = line(body.note, 200);
  const maxTokens = 2500;
  return {
    system: `You write realistic clinical vignettes for calculation practice (${EXAMS[exam].label}). The app computes the answer from the values you choose, with the standard formula, so you must NOT compute or state the answer.
${ACCURACY}
Rules:
- Write a 3–5 sentence vignette (age, sex, presentation, setting) in which the values appear naturally, as they would in a chart or laboratory report, with units.
- Choose every value inside its allowed range AND clinically coherent with the story (for example a high anion gap in diabetic ketoacidosis, a low albumin in nephrotic syndrome or cirrhosis).
- Do not name the formula, do not hint at the result, and include no other numbers that could be confused with the inputs.
${jsonBudgetGuide(maxTokens)}
${JSON_ONLY}
Shape: {"vignette": "...", "values": {${inputs.map((i) => `"${i.key}": <number>`).join(', ')}}${extra ? ', "which": "<see note>"' : ''}}`,
    messages: [{ role: 'user', content: `Calculation: ${title}.\nValues to choose (key: meaning, unit, allowed range):\n${inputs.map((i) => `- ${i.key}: ${i.label}, ${i.unit}, ${i.min}–${i.max}`).join('\n')}${extra ? `\nNote: ${extra}` : ''}` }],
    maxTokens,
    temperature: 0.8,
  };
}

/* ------------------------------------------------------------------ living mechanism map */
export const MECH_LEVELS = ['patient', 'organ', 'tissue', 'cell', 'molecule'];
export function buildMechRequest(body = {}) {
  const exam = examOf(body.exam);
  const topic = line(body.topic, 160);
  if (!topic) return { error: 'Name a disease, drug or process.' };
  const maxTokens = 5000;
  return {
    system: `You build "living mechanism maps" for ${EXAMS[exam].label} learners: one disease, drug or process explained as a causal chain at five zoom levels, from what the patient feels down to the molecule, so the learner can zoom in and out and ask "why?" at each step.
${ACCURACY}
Rules:
- Levels, in this order: patient (symptoms, signs, results), organ, tissue (histology), cell, molecule (receptors, enzymes, genes, ions).
- Each level: 3–4 steps in causal order; each step a short label (2–6 words), what happens (1 concise sentence) and why it happens (1 concise sentence pointing down to the level below).
- "links" give the cause → effect arrows within a level by step index; add a short verb label.
- Steps must agree across levels: the molecule level explains the cell level, which explains the tissue, and so on up to the patient.
- "drug" names the main treatment and the step it acts on (level and index), if there is one.
${jsonBudgetGuide(maxTokens, '3–4 steps per level, 1 short sentence per what/why')}
${JSON_ONLY}
Shape: {"title":"...","levels":[{"level":"patient","summary":"one sentence","steps":[{"label":"...","what":"...","why":"..."}],"links":[{"from":0,"to":1,"label":"causes"}]}],"drug":{"name":"...","level":"molecule","step":0,"how":"one sentence"},"high_yield":["2–4 exam facts"]}`,
    messages: [{ role: 'user', content: `Mechanism map for: ${topic}` }],
    maxTokens,
    temperature: 0.4,
  };
}

/* ------------------------------------------------------------------ imaging & auscultation diagnostics */
const DIAGNOSTIC_MODALITIES = {
  any: 'any high-yield Chest X-Ray, Head CT, Abdominal X-Ray, heart murmur, or lung sound',
  cxr: 'Chest X-Ray (CXR)',
  'head-ct': 'Head CT (non-contrast or contrast)',
  'abdo-xr': 'Abdominal X-Ray (AXR)',
  murmur: 'Cardiac Auscultation / Heart Murmur',
  lung: 'Pulmonary Auscultation / Lung Sound',
};

export function buildDiagnosticsRequest(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const exam = examOf(b.exam);
  const rawMod = String(b.modality || 'any').toLowerCase().trim();
  const modalityKey = DIAGNOSTIC_MODALITIES[rawMod] ? rawMod : 'any';
  const modalityLabel = DIAGNOSTIC_MODALITIES[modalityKey];
  const focus = line(b.focus, 140) || 'any high-yield radiology finding, heart murmur, or lung sound tested on the exam';
  const avoid = (Array.isArray(b.avoid) ? b.avoid : []).slice(-20).map((x) => line(x, 80)).filter(Boolean);
  const maxTokens = 4500;
  return {
    system: `You write interactive USMLE imaging and bedside auscultation diagnostic cases for ${EXAMS[exam].label}.
${ACCURACY}
Rules:
- Modality requested: ${modalityLabel}. Set "modality" in your JSON to one of: "cxr", "head-ct", "abdo-xr", "murmur", or "lung".
- Write a realistic 2–4 sentence clinical vignette with patient context and exam/imaging setup WITHOUT spoiling the diagnosis.
- Write "finding_cue" as an objective bedside/radiographic description of what is seen on the film or heard through the stethoscope BEFORE naming the diagnosis.
- Provide 4 or 5 plausible USMLE options in "choices" (including classic look-alikes) with "correct" as the 0-based index of the single best answer.
- Include 3–5 specific "landmarks" (radiographic landmarks or acoustic features): set "guided": true for objective clues safe to inspect before answering, and "guided": false for diagnostic hallmarks revealed after answering.
- For heart murmurs (and when relevant to cardiopulmonary auscultation), include 3–4 accurate bedside "maneuvers" (Squatting, Valsalva, Handgrip, Inspiration) with exact hemodynamic effect and 1-sentence physiological reason; for pure imaging cases where bedside maneuvers do not apply, you may return an empty "maneuvers" array [].
- Explain in plain everyday English FIRST ("plain_english") what is physically happening before jargon, then give pathophysiology ("mechanism"), #1 look-alike discriminator ("lookalike"), immediate/definitive management ("management"), and a crisp 1-sentence exam pearl ("high_yield").
${jsonBudgetGuide(maxTokens, 'keep each explanation 2–3 tight sentences')}
${JSON_ONLY}
Shape: {"modality":"cxr | head-ct | abdo-xr | murmur | lung","title":"<short neutral case header without giving away the answer>","answer":"<exact diagnosis / finding / murmur / lung sound>","vignette":"<2–4 sentence USMLE vignette, no spoiler>","finding_cue":"<objective film or auscultation finding before naming the diagnosis>","question":"<e.g. Which of the following is the most likely diagnosis?>","choices":["<4 or 5 plausible USMLE options>"],"correct":0,"landmarks":[{"name":"<landmark or acoustic feature>","detail":"<what you notice and why it matters>","guided":true}],"maneuvers":[{"maneuver":"Squatting | Valsalva | Handgrip | Inspiration","effect":"Louder | Softer | Unchanged | Earlier click | Later click","why":"<1-sentence hemodynamic reason>"}],"plain_english":"<2–3 plain everyday sentences before jargon>","mechanism":"<3–4 sentences explaining the pathophysiology>","lookalike":"<1–2 sentences contrasting the #1 look-alike and pivot feature>","management":"<1–2 sentences on immediate next step / definitive management>","high_yield":"<one-sentence USMLE takeaway>"}`,
    messages: [{ role: 'user', content: `Write one diagnostic case.\nModality: ${modalityLabel}\nFocus: ${focus}.${avoid.length ? `\nRecently practised (choose something different): ${avoid.join('; ')}` : ''}` }],
    maxTokens,
    temperature: 0.75,
  };
}

/* ------------------------------------------------------------------ clinical detective (Bayesian staged cases) */
export function buildDetectiveRequest(body = {}) {
  const b = body && typeof body === 'object' ? body : {};
  const exam = examOf(b.exam);
  const topic = line(b.topic, 140);
  const maxTokens = 3500;
  return {
    system: `You create staged USMLE Clinical Detective Bayesian reasoning cases for ${EXAMS[exam].label}.
${ACCURACY}
Rules:
- Create 5 progressive clinical clues: Stage 1 (broad chief complaint + demographics where all 5 differentials remain plausible) → Stage 2 (focused history) → Stage 3 (vitals + exam) → Stage 4 (initial labs/imaging) → Stage 5 (decisive confirmatory finding).
- Provide 5 clinically realistic differentials; randomize which index (0–4) is "answer". Each differential needs a 5-point Bayesian probability "curve" (integers 0–100 summing roughly to 100 at each stage) and a 1-sentence "why_out" (empty string "" for the true diagnosis).
- Write a crisp 3–4 sentence first-principles "mechanism" and 1-sentence exam "pearl".
${jsonBudgetGuide(maxTokens, 'each clue 1–2 crisp sentences; each why_out 1 sentence')}
${JSON_ONLY}
Shape: {"system":"Cardiology | Pulmonology | Nephrology | Endocrinology | Neurology | Gastroenterology | Hematology & Oncology | Infectious Disease | Rheumatology","concept":"Core medical concept name","title":"Short neutral case title without giving away the diagnosis","clues":["Stage 1...","Stage 2...","Stage 3...","Stage 4...","Stage 5..."],"differentials":[{"name":"Diagnosis A","why_out":"","curve":[24,48,76,92,99]},{"name":"Diagnosis B","why_out":"...","curve":[20,16,10,4,0]},{"name":"Diagnosis C","why_out":"...","curve":[20,14,7,2,0]},{"name":"Diagnosis D","why_out":"...","curve":[18,12,4,1,1]},{"name":"Diagnosis E","why_out":"...","curve":[18,10,3,1,0]}],"answer":0,"mechanism":"3–4 sentences...","pearl":"One punchy USMLE takeaway."}`,
    messages: [{ role: 'user', content: `Create one Clinical Detective case${topic ? ` focused on: ${topic}` : ' on a high-yield internal medicine or neurology diagnosis'}.` }],
    maxTokens,
    temperature: 0.75,
  };
}

/* ------------------------------------------------------------------ redraw one illustration in place */
export function buildVisualRequest(body = {}) {
  const caption = line(body.caption, 200);
  if (!caption) return { error: 'Nothing to redraw.' };
  const labels = line(body.labels, 1200);
  const context = text(body.context, 1500);
  const exam = examOf(body.exam);
  const svgOnlyRules = CHAT_VISUAL_SVG.replace(/^[^\n]*medscene[^\n]*\n?/gim, '');
  return {
    system: `You are a senior medical illustrator drawing for ${EXAMS[exam].label} learners. Redraw one teaching illustration so it is anatomically and physiologically accurate, realistic and easy to read at a glance.
${ACCURACY}
${svgOnlyRules}
Output ONLY one \`\`\`svg fenced block containing a single <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 H"> with a <title> caption. No prose before or after.`,
    messages: [
      {
        role: 'user',
        content: `Redraw this illustration: "${caption}".${labels ? `\nThe current drawing labels: ${labels}.` : ''}${context ? `\nWhat the lesson is explaining: ${context}` : ''}\nKeep the same teaching point, but draw each structure as itself with its parts labelled, motion only for what truly moves, and no overlapping text.`,
      },
    ],
    maxTokens: 7000,
    temperature: 0.4,
  };
}

/* ------------------------------------------------------------------ book check */
/**
 * Picks the ONE sentence of the learner's own book that explains what a question tested.
 * The browser sends a few candidate pages with their best sentences; the model answers with
 * indexes only, so it can never invent book text. "none" when no sentence really explains it.
 */
export function buildBookPickRequest(body = {}) {
  const stem = text(body.stem, 1600);
  const concept = line(body.concept, 160);
  const answer = line(body.answer, 300);
  const response = line(body.response, 320);
  const pages = (Array.isArray(body.pages) ? body.pages : []).slice(0, 5).map((p) => ({
    label: line(p?.label, 12),
    section: line(p?.section, 80),
    sentences: (Array.isArray(p?.sentences) ? p.sentences : []).slice(0, 6).map((s) => line(s, 280)).filter(Boolean),
  })).filter((p) => p.sentences.length);
  if (!stem || !concept || !pages.length) return { error: 'Missing the question, its concept or the book pages.' };
  const listing = pages
    .map((p, i) => `Page ${i} (book p. ${p.label}${p.section ? ` — ${p.section}` : ''}):\n${p.sentences.map((s, j) => `  [${i}.${j}] ${s}`).join('\n')}`)
    .join('\n\n');
  return {
    system: `You are a USMLE medical educator mapping an exam question to a student's First Aid textbook by MEDICAL CONCEPT AND MECHANISM — NEVER by superficial word matching.
Recognize conceptual equivalence across synonyms, eponyms, abbreviations, drug targets, and pathophysiology paraphrases (e.g. "CTLA4-Ig" = abatacept / costimulation blockade / peripheral tolerance; "defective peptide loading onto MHC I" = TAP mutation / Bare lymphocyte syndrome Type I; "recombinant anti-B-cell antibody" = rituximab / anti-CD20; "2-week morbilliform drug rash" = Type IV delayed T-cell hypersensitivity).
1. Choose the ONE sentence [page.sentence] that conceptually explains why the correct answer is right — even if worded differently from the vignette. Ignore figure labels, loosely related mentions, or different topics.
2. If NO single sentence states the tested fact, set page=null and sentence=null, AND set topicPage to the 0-based Page index ONLY if that page covers the exact same disease, drug class, or physiologic pathway where this fact should be added as a study note (otherwise topicPage=null).
${JSON_ONLY}
Shape: {"page": <0-based Page index (0..4), NOT printed book p. number, or null>, "sentence": <0-based sentence index or null>, "topicPage": <0-based Page index for matching topic addendum or null>, "why": "<under 18 words: conceptual link between this line/page and the answer>"}`,
    messages: [{ role: 'user', content: `Question:\n${stem}\n\nConcept tested: ${concept}${answer ? `\nCorrect answer: ${answer}` : ''}${response ? `\nKey mechanism: ${response}` : ''}\n\n${listing}` }],
    maxTokens: 160,
    temperature: 0,
  };
}

/* ------------------------------------------------------------------ answer check */
/**
 * An independent second opinion on a pasted exam question. It sees only the question and its
 * options (never the lesson's answer), reasons briefly, then commits to one option, so a
 * disagreement with the lesson is a real signal that one of them is wrong.
 */
export function buildAnswerCheckRequest(body = {}) {
  const question = text(body.question, 6000);
  if (!question || question.split(/\s+/).length < 20) return { error: 'Missing the question.' };
  const exam = examOf(body.exam);
  const examGuide = exam === 'cre'
    ? 'Use Ghanaian / West African hospital protocols (Ghana STG / MDC CRE standards) when management differs from US practice.'
    : `Apply standard ${EXAMS[exam].label} clinical reasoning.`;
  return {
    system: `You are a senior ${EXAMS[exam].label} item writer checking the answer to one exam question. ${examGuide} Solve it yourself from the question alone. First reason in a few short steps: the key clues, what they point to, and why the best option beats the closest wrong one. Then commit to exactly one option. Options may be pasted without spaces (e.g. "AB lymphocytesBMonocytes" means A = B lymphocytes, B = Monocytes); read them carefully.
${JSON_ONLY}
Shape: {"reasoning": "<at most 90 words>", "letter": "<single letter A-H only>", "answer": "<the option text>", "decisive": "<the one clue that decides it, under 20 words>", "confidence": "high" | "medium" | "low"}`,
    messages: [{ role: 'user', content: question }],
    maxTokens: 700,
    temperature: 0,
  };
}

/* ------------------------------------------------------------------ exam: new question */
/**
 * One NEW exam question that tests the same concept as a question the learner studied, with a
 * different patient and different clues, so the exam checks understanding, not memory of a letter.
 */
export function buildExamQuestionRequest(body = {}) {
  const concept = line(body.concept, 200);
  const original = text(body.original, 3000);
  if (!concept || !original) return { error: 'Missing the concept or the studied question.' };
  const exam = examOf(body.exam);
  const styleNote = exam === 'cre'
    ? 'Ghana MDC CRE single-best-answer style (Ghana STG / West African hospital context):'
    : `Standard ${EXAMS[exam].label} style:`;
  return {
    system: `You are a senior ${EXAMS[exam].label} item writer. Write ONE new single-best-answer question that tests the same concept as the studied question, but with a different patient, setting and wording, and different clues pointing to the same idea (or the closely linked next-step idea). ${styleNote} a clinical vignette of 80 to 160 words ending in a clear question, then 5 options (one correct, four plausible distractors of the same kind). Medically accurate, no trick wording, never copy sentences from the studied question. For each option give a one-sentence reason in plain language, and for each wrong option the situation in which it WOULD be correct.
${JSON_ONLY}
Shape: {"stem": "<vignette and question>", "options": [{"text": "...", "correct": true|false, "why": "<one sentence>", "flip": "<wrong options only: when it would be right>"}]}`,
    messages: [{ role: 'user', content: `Concept tested: ${concept}\n\nStudied question (for the concept only; do not copy it):\n${original}` }],
    maxTokens: 1400,
    temperature: 0.7,
  };
}

/** Generates a compact, structured 3D WebGL biomedical scene spec for any abstract medical concept. */
export function buildScene3DRequest(body = {}) {
  const concept = line(body.concept, 220);
  const question = text(body.question, 1200);
  const context = text(body.context, 2600);
  if (!concept && !question && !context) return { error: 'Provide a concept or explanation to visualize in 3D.' };
  const exam = examOf(body.exam);
  const examLabel = EXAMS[exam]?.label || 'USMLE Step 1';
  return {
    system: `You are a medical 3D visualization engineer and master ${examLabel} educator.
Turn the EXACT medical concept/question asked by the learner into a crystal-clear, medically accurate interactive 3D mechanism specification.
STRICT RELEVANCE & ACCURACY LOCK:
- Model ONLY the exact disease, drug, pathway, or clinical question provided. NEVER substitute an unrelated example (such as Action Potential) unless that is what was asked.
- Every structure label, particle species, phase explanation, high-yield pearl, and Exam Bottom Line MUST directly reflect the actual answer to the learner's question.
- Never claim you lack knowledge of a standard medical concept; build the exact mechanistic 3D model accurately.

Choose the best 3D layout across all 12 core medical disciplines:
- "membrane": Neurology (action potentials, channels), Cardiovascular (cardiac myocyte, digoxin/CCBs), Renal (NKCC2, NCC, ENaC, AQP2), Endocrine (insulin RTK/GLUT4, thyroid, steroid), Pharmacology (GPCR Gs/Gi/Gq, ion-channel blockers), Gastroenterology (parietal H+/K+-ATPase, bile/brush-border transport), Biochemistry (ETC/ATP synthase)
- "synapse": Immunology (APC/T-cell MHC-TCR-CD28/CTLA4-Ig, NK/ADCC, mast cell IgE), Psychiatry (5-HT/DA/NE synapses, SERT/DAT, SSRIs, antipsychotics, benzos/GABA-A), Neurology (NMJ/myasthenia, synaptic vesicles)
- "vessel": Pathology (atherosclerosis, plaque rupture, arterial/venous thrombosis, Virchow triad, vasculitis), Pathophysiology (Starling forces/edema, shock, portal hypertension, V/Q shunt, pulmonary embolism)
- "molecular": Microbiology (beta-lactams/PBP/beta-lactamase, ribosomes/macrolides/aminoglycosides, viral entry/reverse transcriptase), Biochemistry (enzyme kinetics/competitive vs noncompetitive inhibition, DNA/RNA helix, glycolysis/urea cycle), Immunology (complement MAC pore)
- "organelle": Pathology/Cell biology (lysosomal storage, phagolysosome/CGD, mitochondrial apoptosis, glomerular basement membrane)

Rules:
- Use 2 to 5 distinct 3D structures with non-overlapping x coordinates in [-2.1, 2.1] (spaced by at least 1.0). For "synapse", place top-cell structures at y=0.42 and bottom-cell structures at y=-0.42.
- Use 2 to 4 animated particle species (ions, drugs, cytokines, O2, ATP, antibodies, cells) with distinct colors from: amber, cyan, emerald, rose, violet, blue, gold, coral.
- Write 4 chronological phases telling the story from zero in plain English first, then linking the medical terminology, drug/pathology mechanism, and a 1-sentence Exam Bottom Line.
- Include a "curve" object (with 5-8 [t, y] points where t runs 0..1) whenever a quantitative physiological readout helps (voltage, ATP %, IL-2 %, flow, pressure, enzyme rate); otherwise omit or set curve to null.
${JSON_ONLY}
Shape:
{
  "title": "<short title>",
  "subject": "<medical discipline>",
  "layout": "membrane|synapse|vessel|molecular|organelle",
  "compartments": {"top": "<UPPER LABEL>", "bottom": "<LOWER LABEL>"},
  "structures": [{"id": "s1", "label": "<short label>", "kind": "channel|pump|receptor|enzyme|cell|helix|plaque|antibody|blocker|gate", "x": -1.3, "y": 0, "z": 0, "color": "amber", "hasInactivationGate": false}],
  "particles": [{"id": "p1", "label": "<short label>", "color": "amber", "count": 16, "home": "top|bottom|left|right|center", "size": 0.1}],
  "phases": [{"name": "1. <short>", "title": "<step heading>", "explain": "<2-3 plain-English sentences>", "highYield": "<1-2 ${examLabel} high-yield drug/trap sentences>", "bottomLine": "<1 crisp exam takeaway>", "metric": "<short live readout>", "open": {"s1": 0.1}, "inactivated": {"s1": 0}, "flows": [{"particle": "p1", "through": "s1", "dir": "down|up|left|right|orbit", "rate": 1.3}]}],
  "curve": {"label": "<metric name>", "unit": "<unit>", "min": 0, "max": 100, "refs": [{"y": 50, "label": "50", "accent": true}], "points": [[0, 10], [0.5, 90], [1, 20]]}
}`,
    messages: [{
      role: 'user',
      content: [
        concept ? `Exact concept to visualize in 3D: ${concept}` : '',
        question ? `Learner's exact question / vignette:\n${question}` : '',
        context ? `Verified answer & mechanism to model:\n${context}` : '',
      ].filter(Boolean).join('\n\n'),
    }],
    maxTokens: 1700,
    temperature: 0.3,
  };
}

/* ------------------------------------------------------------------ flashcard first-principles WHY anchor */
export function buildCardWhyRequest(body = {}) {
  const q = text(body.q, 1000);
  const a = text(body.a, 1000);
  if (!q || !a) return { error: 'Need both card question and answer to build a WHY anchor.' };
  const deck = line(body.deck, 140);
  const exam = examOf(body.exam);
  const maxTokens = 320;
  return {
    system: `You are SmartMedicineLM's first-principles tutor for ${EXAMS[exam].label}.
Memorizing an isolated flashcard fails on exam day if the learner forgets the underlying understanding. Your job is to give the learner the exact causal derivation ("WHY") so they can re-derive the answer from first principles whenever memory fades.
${ACCURACY}
Rules:
- "why": 2 crisp plain-English sentences explaining the physical/biologic mechanism BEFORE/WITH medical terms, so the student can derive the answer logically instead of rote-memorizing.
- "chain": 1 short causal chain arrow line (under 14 words), e.g., "Anti-GBM IgG → Type IV collagen in alveoli + glomeruli → Type II cytotoxicity".
- "check": 1 short active-recall "Why?" prompt (under 14 words) the learner can ask themselves before flipping this card next time.
${jsonBudgetGuide(maxTokens, 'keep all 3 fields crisp and under ~75 words total')}
${JSON_ONLY}
Shape: {"why":"...","chain":"...","check":"..."}`,
    messages: [{ role: 'user', content: `${deck ? `Deck: ${deck}\n` : ''}Question: ${q}\nAnswer: ${a}` }],
    maxTokens,
    temperature: 0.25,
  };
}

/* ------------------------------------------------------------------ book-to-anki dense page synthesizer */
export function buildBookCardsRequest(body = {}) {
  const bookTitle = line(body.bookTitle, 140) || 'Medical Book';
  const chapter = line(body.chapter, 140) || 'Chapter';
  const pages = text(body.text, 12000);
  if (pages.length < 40) return { error: 'Not enough readable text on these pages to synthesize cards.' };
  const exam = examOf(body.exam);
  const maxCards = Math.min(24, Math.max(6, Math.round(Number(body.maxCards) || 18)));
  const alreadyCovered = Array.isArray(body.alreadyCovered)
    ? body.alreadyCovered.map((x) => line(x, 110)).filter(Boolean).slice(0, 40)
    : [];
  const maxTokens = 4096;
  const continuationNote = alreadyCovered.length
    ? `\nCONTINUATION SWEEP — ALREADY COVERED (DO NOT REPEAT THESE):\n- ${alreadyCovered.join('\n- ')}\nExtract ONLY the remaining uncovered concepts, subtopics, drugs, diagnostic criteria, thresholds, mechanisms, and clinical pearls from the pages below so ZERO concepts are missed.`
    : '';
  return {
    system: `You are SmartMedicineLM's exhaustive medical textbook-to-Anki synthesizer for ${EXAMS[exam].label}.
Your job is to untangle dense medical textbook pages into crystal-clear, atomic flashcards that build DEEP FIRST-PRINCIPLES UNDERSTANDING — and NEVER skip a single testable concept, subtopic, disease, drug, mechanism, diagnostic threshold, red flag, or clinical pearl.
${ACCURACY}
Zero-Skip & Untangling Rules:
1. Scan EVERY heading, subheading, bold term, disease, drug/dose/side-effect, lab threshold, discriminator, table fact, and clinical pearl in the provided text. Do NOT summarize away details or skip "small" pearls.
2. Untangle dense paragraphs into atomic, single-concept cards: mix Cloze fill-in-the-blank (\`{{c1::key term}}\`) for core facts/thresholds and crisp clinical-reasoning Q&A ("What distinguishes X from Y?" / "First-line treatment & why?").
3. Keep each card face clean & scannable on a phone (1–3 short lines/bullets, no giant walls of text).
4. SmartMedicineLM Understanding on EVERY card (so learners can derive the answer even if rote memory slips):
   - \`why\`: 2–3 clear plain-English sentences giving the physical/mechanistic mental picture (explain HOW and WHY it happens from zero, linking plain intuition to the medical term and the key exam discriminator).
   - \`chain\`: Crisp causal arrow chain (\`Cause/Trigger → Mechanism → Clinical Finding / Action\`).
   - \`check\`: Short 1-line "Derive WHY" question shown before flipping (e.g., "Why does squatting relieve Tet spells?").
5. Record the exact \`page\` integer from \`[PAGE N]\`, the exact subtopic \`section\` inside "${chapter}", \`yield\` ("high"|"medium"|"low"), and 1–3 short \`tags\`.
6. Output up to ${maxCards} non-overlapping cards. List every distinct subtopic/concept covered in \`topicsCovered\`. Set \`hasMore: true\` ONLY if important testable concepts still remain on these pages that did not fit in this batch (otherwise \`false\`).
${jsonBudgetGuide(maxTokens, 'keep each card crisp and atomic so the JSON closes cleanly without truncation')}
${JSON_ONLY}
Shape: {"topicsCovered":["..."],"hasMore":false,"cards":[{"q":"...","a":"...","type":"cloze|basic","section":"...","page":1,"yield":"high|medium|low","why":"...","chain":"...","check":"...","tags":["..."]}]}`,
    messages: [{ role: 'user', content: `Book: ${bookTitle}\nChapter: ${chapter}${continuationNote}\n\n${pages}` }],
    maxTokens,
    temperature: 0.2,
  };
}

export const TOOL_TASKS = { bookcards: buildBookCardsRequest, cardwhy: buildCardWhyRequest, scene3d: buildScene3DRequest, examq: buildExamQuestionRequest, answercheck: buildAnswerCheckRequest, bookpick: buildBookPickRequest, pairs: buildPairsRequest, sim: buildSimRequest, dialogue: buildDialogueRequest, ecg: buildEcgRequest, physio: buildPhysioRequest, calc: buildCalcRequest, mech: buildMechRequest, diagnostics: buildDiagnosticsRequest, detective: buildDetectiveRequest, visual: buildVisualRequest };

