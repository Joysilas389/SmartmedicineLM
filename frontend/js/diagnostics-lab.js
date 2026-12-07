/*
 * Practice → Imaging & Sounds (On-Demand Generative Diagnostics Studio)
 *
 * Pure Node-testable exports:
 *   HEART_MURMURS (8), BEDSIDE_MANEUVERS (4), applyManeuver,
 *   LUNG_SOUNDS (5), RADIOLOGY_PLATES (8),
 *   renderPhonocardiogramSvg, renderBreathWaveSvg, stopDiagnosticsLab
 *
 * Browser features:
 *   - Pure Web Audio API real-time synthesizer for Heart Murmurs (with live
 *     Bedside Maneuver modulation & 0.5× / 1× speed) and Lung Sounds
 *   - Interactive Radiology Landmark Plates (CXR / Head CT / Abdominal X-Ray)
 *     with clickable Pin Test mode
 *   - Live AI Diagnostic Case Generator (/api/generate task='diagnostics')
 *   - Clean Web Audio teardown on sub-tab switch, route change, tab hide, or detach
 */

import { $, $$, escapeHtml, toast, skeleton } from './ui.js';
import { state } from './state.js';
import { generateJson, validateDiagnosticsCase } from './ai-tasks.js';

/* ==========================================================================
   1. Bedside Maneuvers (4 USMLE Classics)
   ========================================================================== */

export const BEDSIDE_MANEUVERS = [
  {
    id: 'squatting',
    label: 'Rapid Squatting / Leg Raise',
    shortLabel: 'Squatting',
    icon: 'bi-arrow-down-circle',
    hemodynamics: '↑ Preload (venous return) + ↑ Afterload (SVR)',
    plainEnglish: 'Squeezing leg veins pushes extra blood into the heart (↑ preload) and kinking leg arteries raises outflow resistance (↑ afterload). Most murmurs get LOUDER — except HOCM and MVP, which get SOFTER because a fuller ventricle pushes the obstructing wall/leaflets apart.',
    gainMultiplier: { up: 1.55, down: 0.48, same: 1.0 },
  },
  {
    id: 'valsalva',
    label: 'Valsalva Strain / Standing',
    shortLabel: 'Valsalva',
    icon: 'bi-wind',
    hemodynamics: '↓ Preload (venous return drops sharply)',
    plainEnglish: 'Bearing down raises chest pressure, pinching the vena cava so LESS blood enters the heart. Almost every murmur gets SOFTER — EXCEPT HOCM (narrower LV makes septal obstruction worse → LOUDER) and MVP (smaller LV makes leaflets buckle EARLIER → louder, earlier click).',
    gainMultiplier: { up: 1.58, down: 0.46, same: 1.0 },
  },
  {
    id: 'handgrip',
    label: 'Sustained Isometric Handgrip',
    shortLabel: 'Handgrip',
    icon: 'bi-hand-index-thumb',
    hemodynamics: '↑↑ Afterload (systemic vascular resistance)',
    plainEnglish: 'Clenching your fist tight squeezes peripheral arteries, making it harder for the left ventricle to pump forward into the aorta. Blood leaks backward/across shunts MORE easily (MR, AR, VSD, PDA → LOUDER), while forward outflow narrows the gradient or widens the LV (AS, HOCM, MVP → SOFTER).',
    gainMultiplier: { up: 1.52, down: 0.5, same: 1.0 },
  },
  {
    id: 'inspiration',
    label: 'Deep Inspiration (Carvallo)',
    shortLabel: 'Inspiration',
    icon: 'bi-lungs',
    hemodynamics: '↑ Right-sided venous return · ↓ Left-sided filling briefly',
    plainEnglish: 'Taking a deep breath creates negative chest pressure that pulls extra blood into the RIGHT heart (making right-sided TR/PS murmurs LOUDER = Carvallo sign) while pooling blood momentarily in expanded pulmonary vessels so left-sided murmurs stay the same or soften slightly.',
    gainMultiplier: { up: 1.48, down: 0.72, same: 0.94 },
  },
];

/* ==========================================================================
   2. Heart Murmurs Catalog (8 USMLE Classics)
   ========================================================================== */

export const HEART_MURMURS = [
  {
    id: 'aortic-stenosis',
    name: 'Aortic Stenosis (AS)',
    shortName: 'Aortic Stenosis',
    phase: 'systolic',
    timing: 'Harsh crescendo–decrescendo (diamond) midsystolic ejection',
    location: 'Right 2nd ICS (Aortic area)',
    radiation: 'Carotid arteries (bilateral)',
    pitch: 'harsh-medium',
    shape: 'diamond',
    bpm: 72,
    synth: {
      bandFreq: 270,
      q: 1.35,
      s1Gain: 0.65,
      s2Gain: 0.42,
      murmurStart: 0.08,
      murmurEnd: 0.36,
      baseGain: 0.42,
    },
    plainEnglish: 'A stiff, calcified aortic valve refuses to swing wide open. As the left ventricle squeezes harder and harder in mid-systole, blood jets through a narrow slit like water through a pinched garden hose — roaring up to a peak, then fading before S2, sending vibrations straight up the carotid arteries.',
    cue: 'Harsh diamond-shaped systolic murmur at Right 2nd ICS radiating to the carotids + pulsus parvus et tardus (weak, delayed carotid pulse) + soft/single S2.',
    trap: 'Do NOT confuse AS with HOCM! Both are crescendo–decrescendo systolic murmurs, but AS gets SOFTER on Valsalva and radiates to the carotids, whereas HOCM gets LOUDER on Valsalva and does NOT radiate to the carotids.',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ preload)', why: 'Greater venous return increases stroke volume ejected across the narrowed aortic orifice.' },
      valsalva: { dir: 'down', label: 'Softer (↓ preload)', why: 'Less blood fills the LV, so less flow jets across the fixed stenotic valve.' },
      handgrip: { dir: 'down', label: 'Softer (↑ afterload)', why: 'Higher aortic pressure reduces the systolic pressure gradient across the aortic valve.' },
      inspiration: { dir: 'same', label: 'Unchanged / slightly softer', why: 'AS is a left-sided murmur; deep inspiration increases right-sided return (Carvallo) rather than left.' },
    },
    askPrompt: 'Teach me Aortic Stenosis vs. HOCM murmurs with an interactive multi-mode SVG diagram (Normal vs AS vs HOCM) showing valve hemodynamics, carotid radiation, and why Valsalva separates them.',
  },
  {
    id: 'mitral-regurgitation',
    name: 'Mitral Regurgitation (MR)',
    shortName: 'Mitral Regurg',
    phase: 'systolic',
    timing: 'High-pitched blowing holosystolic (pansystolic) plateau',
    location: 'Apex (Left 5th ICS, midclavicular line)',
    radiation: 'Left axilla',
    pitch: 'high-blowing',
    shape: 'holosystolic',
    bpm: 76,
    synth: {
      bandFreq: 520,
      q: 1.8,
      s1Gain: 0.45,
      s2Gain: 0.58,
      murmurStart: 0.02,
      murmurEnd: 0.38,
      baseGain: 0.36,
    },
    plainEnglish: 'The one-way mitral door fails to seal during contraction. The instant the left ventricle begins to squeeze (at S1) until it finishes (at S2), high-pressure blood leaks backward into the low-pressure left atrium at a steady blowing pitch — drowning out S1 and radiating toward the left armpit.',
    cue: 'High-pitched blowing holosystolic murmur loudest at the cardiac apex, radiating to the left axilla; often accompanied by an S3 gallop in severe volume overload.',
    trap: 'MR vs. VSD vs. TR: all three are holosystolic! Apex + radiates to axilla + louder on Handgrip = MR. Left lower sternal border + louder on Inspiration = TR. Left lower sternal border + harsh + louder on Handgrip = VSD.',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ preload + ↑ afterload)', why: 'Higher LV volume and higher aortic resistance drive more regurgitant flow backward into the LA.' },
      valsalva: { dir: 'down', label: 'Softer (↓ preload)', why: 'Reduced LV volume decreases total systolic regurgitant flow across the mitral valve.' },
      handgrip: { dir: 'up', label: 'Louder (↑↑ afterload)', why: 'Clenched fist raises systemic aortic resistance, forcing more LV blood backward through the leaky mitral valve.' },
      inspiration: { dir: 'same', label: 'Unchanged / slightly softer', why: 'MR is left-sided; inspiration transiently pools blood in the lungs rather than augmenting left-sided flow.' },
    },
    askPrompt: 'Teach me Mitral Regurgitation hemodynamics and bedside maneuvers (Handgrip vs Valsalva) with an interactive multi-mode SVG diagram showing LV-to-LA regurgitant jet and tall V wave.',
  },
  {
    id: 'mitral-valve-prolapse',
    name: 'Mitral Valve Prolapse (MVP)',
    shortName: 'Mitral Prolapse',
    phase: 'systolic',
    timing: 'Mid-systolic non-ejection click followed by late systolic crescendo murmur',
    location: 'Apex (Left 5th ICS, midclavicular line)',
    radiation: 'Localized to apex',
    pitch: 'high-blowing',
    shape: 'click-late',
    bpm: 74,
    synth: {
      bandFreq: 560,
      q: 1.9,
      s1Gain: 0.62,
      s2Gain: 0.6,
      clickAt: 0.2,
      murmurStart: 0.21,
      murmurEnd: 0.38,
      baseGain: 0.34,
    },
    plainEnglish: 'Think of parachute cords (chordae tendineae) that are slightly too long and stretchy (myxomatous degeneration). Halfway through systole, as the ventricle shrinks, the loose parachute snaps backward into the atrium with a crisp "CLICK", and a late leak hisses until S2. Less blood in the heart (Valsalva) makes the parachute go slack EARLIER!',
    cue: 'Crisp mid-systolic click followed by a late systolic murmur at the apex; classic in Marfan syndrome, Ehlers-Danlos, or young thin adults.',
    trap: 'Students forget the timing shift! Valsalva/Standing moves the MVP click EARLIER (closer to S1) and makes the murmur LONGER/LOUDER; Squatting moves the click LATER (closer to S2) and makes it SOFTER.',
    maneuverEffects: {
      squatting: { dir: 'down', label: 'Softer & LATER click (↑ LV size)', why: 'Larger LV volume stretches chordae taut longer, delaying leaflet prolapse toward S2.' },
      valsalva: { dir: 'up', label: 'Louder & EARLIER click (↓ LV size)', why: 'Smaller LV cavity lets redundant mitral leaflets buckle earlier right after S1, lengthening regurgitation.' },
      handgrip: { dir: 'down', label: 'Later click / softer onset', why: 'Increased afterload slows LV emptying, keeping cavity larger longer (though late regurg intensity can rise if severe).' },
      inspiration: { dir: 'same', label: 'Unchanged', why: 'Left-sided prolapse timing is governed mainly by LV cavity size during Valsalva vs. Squatting.' },
    },
    askPrompt: 'Teach me Mitral Valve Prolapse (MVP) click-murmur mechanics with an interactive multi-mode SVG diagram comparing Baseline, Valsalva (earlier click), and Squatting (later click).',
  },
  {
    id: 'aortic-regurgitation',
    name: 'Aortic Regurgitation (AR)',
    shortName: 'Aortic Regurg',
    phase: 'diastolic',
    timing: 'High-pitched blowing early diastolic decrescendo',
    location: 'Left 3rd ICS (Erb point) — best sitting upright, leaning forward, end-expiration',
    radiation: 'Along left sternal border toward apex',
    pitch: 'high-blowing',
    shape: 'decrescendo-diastolic',
    bpm: 70,
    synth: {
      bandFreq: 620,
      q: 2.1,
      s1Gain: 0.58,
      s2Gain: 0.62,
      murmurStart: 0.4,
      murmurEnd: 0.78,
      baseGain: 0.35,
    },
    plainEnglish: 'Right after the aortic valve closes (S2), leaky cusps let high-pressure aortic blood pour backward into the relaxing left ventricle. Because pressure difference is highest right at S2 and falls as the ventricle fills, the murmur starts loud right after S2 and fades smoothly away (decrescendo), leaving a huge wide pulse pressure.',
    cue: 'High-pitched blowing early diastolic decrescendo murmur at Left 3rd ICS (Erb point), wide pulse pressure (e.g. 160/50), bounding water-hammer (Corrigan) pulses, head bobbing (de Musset).',
    trap: 'Austin Flint murmur! Severe AR jets can strike the anterior mitral leaflet, creating a mid-diastolic rumble that mimics Mitral Stenosis — but AR has NO opening snap and has wide pulse pressure.',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ preload + ↑ afterload)', why: 'Higher aortic diastolic pressure increases backward pressure gradient into the relaxing LV.' },
      valsalva: { dir: 'down', label: 'Softer (↓ preload)', why: 'Lower stroke volume and aortic pressure decrease diastolic regurgitant flow.' },
      handgrip: { dir: 'up', label: 'Louder (↑↑ afterload)', why: 'Higher systemic arterial resistance maintains elevated aortic pressure, forcing more diastolic backflow.' },
      inspiration: { dir: 'same', label: 'Best heard at end-expiration', why: 'Leaning forward and exhaling brings the aortic root closer to the chest wall and reduces lung noise.' },
    },
    askPrompt: 'Teach me Aortic Regurgitation hemodynamics, wide pulse pressure, and Austin Flint murmur with an interactive multi-mode SVG diagram showing diastolic backflow and bedside maneuvers.',
  },
  {
    id: 'mitral-stenosis',
    name: 'Mitral Stenosis (MS)',
    shortName: 'Mitral Stenosis',
    phase: 'diastolic',
    timing: 'Opening snap (OS) followed by low-pitched mid-diastolic rumble',
    location: 'Apex (Left 5th ICS) — best with bell in left lateral decubitus',
    radiation: 'Localized to apex',
    pitch: 'low-rumble',
    shape: 'snap-rumble',
    bpm: 72,
    synth: {
      bandFreq: 115,
      q: 1.4,
      s1Gain: 0.78,
      s2Gain: 0.64,
      clickAt: 0.47,
      murmurStart: 0.49,
      murmurEnd: 0.92,
      baseGain: 0.48,
    },
    plainEnglish: 'After rheumatic fever scars the mitral leaflets together into a tight funnel, the valve pops open abruptly in early diastole with a sharp "SNAP" (opening snap). Blood then grumbles at a low rumbling pitch as it struggles to drain from the stretched left atrium into the left ventricle.',
    cue: 'Loud S1 + crisp Opening Snap after S2 + low-pitched diastolic rumble at the apex (bell, left lateral decubitus). Shorter S2–OS interval = MORE severe stenosis (higher LA pressure).',
    trap: 'Classic exam pearl: A SHORTER gap between S2 and the Opening Snap means HIGHER left atrial pressure (more severe MS), forcing the stiff valve open sooner in diastole!',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ venous return)', why: 'More blood returning to the LA elevates the transmitral diastolic pressure gradient.' },
      valsalva: { dir: 'down', label: 'Softer (↓ venous return)', why: 'Reduced pulmonary venous return lowers flow across the narrowed mitral funnel.' },
      handgrip: { dir: 'same', label: 'Unchanged (mild ↑ if HR rises)', why: 'Afterload does not directly open or narrow the mitral valve; tachycardia shortens diastole and raises LA pressure.' },
      inspiration: { dir: 'same', label: 'Unchanged / softer', why: 'Left-sided diastolic murmur; Tricuspid Stenosis would increase with inspiration instead.' },
    },
    askPrompt: 'Teach me Mitral Stenosis pathophysiology (rheumatic heart disease, loud S1, S2-to-opening-snap interval, LA dilation, dysphagia/hoarseness) with an interactive multi-mode SVG diagram.',
  },
  {
    id: 'hocm',
    name: 'Hypertrophic Obstructive Cardiomyopathy (HOCM)',
    shortName: 'HOCM',
    phase: 'systolic',
    timing: 'Harsh crescendo–decrescendo systolic murmur (dynamic LVOT obstruction)',
    location: 'Left lower sternal border (LLSB)',
    radiation: 'Does NOT radiate to carotids',
    pitch: 'harsh-medium',
    shape: 'diamond',
    bpm: 74,
    synth: {
      bandFreq: 295,
      q: 1.5,
      s1Gain: 0.66,
      s2Gain: 0.56,
      murmurStart: 0.09,
      murmurEnd: 0.36,
      baseGain: 0.38,
    },
    plainEnglish: 'The muscular wall between the ventricles (interventricular septum) is massively thickened. When the heart chamber has LESS blood inside (Valsalva or standing up), that bulky septum and the mitral leaflet press closer together, choking the exit tunnel and making the murmur ROAR louder. Filling the heart (Squatting) pushes the walls apart and QUIETS the murmur!',
    cue: 'Young athlete with exertional syncope + family history of sudden cardiac death; systolic crescendo–decrescendo murmur at LLSB that gets LOUDER with Valsalva/standing and SOFTER with Squatting/Handgrip.',
    trap: 'Never give nitrates, diuretics, or digoxin in HOCM! Anything that shrinks LV volume (↓ preload) or increases squeeze (↑ contractility) worsens LVOT obstruction. Give β-blockers or verapamil instead.',
    maneuverEffects: {
      squatting: { dir: 'down', label: 'SOFTER (↑ preload widens LVOT)', why: 'Extra blood fills and expands the LV cavity, pushing the hypertrophied septum away from the anterior mitral leaflet.' },
      valsalva: { dir: 'up', label: 'LOUDER (↓ preload narrows LVOT)', why: 'Smaller LV cavity brings the thickened septum right against the mitral leaflet, worsening outflow obstruction!' },
      handgrip: { dir: 'down', label: 'SOFTER (↑ afterload keeps LV fuller)', why: 'Higher systemic resistance opposes rapid emptying, maintaining larger LV volume and wider LVOT.' },
      inspiration: { dir: 'same', label: 'Unchanged', why: 'Dynamic LVOT obstruction responds primarily to preload changes (Valsalva vs. Squatting) rather than inspiration.' },
    },
    askPrompt: 'Teach me Hypertrophic Obstructive Cardiomyopathy (HOCM) dynamic LVOT obstruction with an interactive multi-mode SVG diagram comparing Squatting (wide outflow) vs Valsalva (obstructed outflow).',
  },
  {
    id: 'pda',
    name: 'Patent Ductus Arteriosus (PDA)',
    shortName: 'Patent Ductus (PDA)',
    phase: 'continuous',
    timing: 'Continuous "machine-like" murmur peaking at S2',
    location: 'Left infraclavicular area (Left 2nd ICS)',
    radiation: 'Left clavicle / back',
    pitch: 'machinery',
    shape: 'continuous',
    bpm: 84,
    synth: {
      bandFreq: 340,
      q: 1.2,
      s1Gain: 0.52,
      s2Gain: 0.56,
      murmurStart: 0.04,
      murmurEnd: 0.96,
      baseGain: 0.34,
    },
    plainEnglish: 'Before birth, a bypass tunnel (ductus arteriosus) links the aorta and pulmonary artery. If it fails to close after birth, aortic pressure stays HIGHER than pulmonary pressure throughout BOTH systole and diastole — so blood roars continuously across the tunnel nonstop like a washing machine, loudest right around S2.',
    cue: 'Continuous machine-like murmur loudest at Left infraclavicular area (2nd ICS); associated with congenital rubella or prematurity; closes with indomethacin (↓ PGE₂), kept open with PGE₁.',
    trap: 'Late untreated PDA causes Eisenmenger syndrome (RV hypertrophy → shunt reversal R→L) producing DIFFERENTIAL CYANOSIS: pink fingers, blue toes (because the ductus attaches distal to the left subclavian artery)!',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ SVR increases L→R shunt)', why: 'Higher systemic arterial pressure drives more continuous blood flow from aorta to pulmonary artery.' },
      valsalva: { dir: 'down', label: 'Softer (↓ venous return & output)', why: 'Reduced cardiac output lowers flow across the patent ductus.' },
      handgrip: { dir: 'up', label: 'Louder (↑↑ SVR drives L→R shunt)', why: 'Higher systemic vascular resistance widens the aorta-to-pulmonary artery pressure gradient.' },
      inspiration: { dir: 'same', label: 'Unchanged', why: 'Continuous aortic-to-pulmonary pressure gradient persists across both respiratory phases.' },
    },
    askPrompt: 'Teach me Patent Ductus Arteriosus (PDA), prostaglandin PGE2 vs indomethacin closure, and differential cyanosis in Eisenmenger syndrome with an interactive multi-mode SVG diagram.',
  },
  {
    id: 'vsd',
    name: 'Ventricular Septal Defect (VSD)',
    shortName: 'VSD',
    phase: 'systolic',
    timing: 'Harsh holosystolic (pansystolic) murmur',
    location: 'Left lower sternal border (LLSB)',
    radiation: 'Across precordium (often palpable thrill)',
    pitch: 'harsh-medium',
    shape: 'holosystolic',
    bpm: 80,
    synth: {
      bandFreq: 380,
      q: 1.5,
      s1Gain: 0.55,
      s2Gain: 0.58,
      murmurStart: 0.02,
      murmurEnd: 0.38,
      baseGain: 0.4,
    },
    plainEnglish: 'A hole in the dividing wall between the high-pressure left ventricle and low-pressure right ventricle lets blood jet left-to-right during the entire squeeze (S1 to S2). Paradoxically, a SMALLER hole makes a LOUDER, harsher murmur because blood accelerates through a tight nozzle at higher speed!',
    cue: 'Harsh holosystolic murmur at the Left Lower Sternal Border (LLSB) with palpable thrill; classic congenital defect (membranous septum) or 3–5 days post-MI septal rupture.',
    trap: 'Small VSD = LOUDER turbulent murmur (high velocity jet). Large VSD = softer murmur but earlier heart failure and faster progression to Eisenmenger syndrome!',
    maneuverEffects: {
      squatting: { dir: 'up', label: 'Louder (↑ preload + ↑ SVR)', why: 'Higher LV volume and systemic afterload push more blood left-to-right across the septal defect.' },
      valsalva: { dir: 'down', label: 'Softer (↓ preload)', why: 'Lower venous return decreases LV systolic volume and trans-septal shunt volume.' },
      handgrip: { dir: 'up', label: 'Louder (↑↑ afterload)', why: 'Higher aortic outflow resistance diverts a greater fraction of LV blood through the lower-resistance VSD into the RV.' },
      inspiration: { dir: 'same', label: 'Unchanged (unlike TR!)', why: 'Tricuspid Regurgitation is also holosystolic at LLSB, but TR gets LOUDER on inspiration (Carvallo) whereas VSD gets LOUDER on Handgrip.' },
    },
    askPrompt: 'Teach me Ventricular Septal Defect (VSD) vs Tricuspid Regurgitation vs Mitral Regurgitation with an interactive multi-mode SVG diagram showing holosystolic flow and bedside maneuvers.',
  },
];

/** Pure clinical helper: apply a bedside maneuver to a heart murmur. */
export function applyManeuver(murmurId, maneuverId) {
  const murmur = typeof murmurId === 'object' && murmurId ? murmurId : HEART_MURMURS.find((m) => m.id === murmurId) || HEART_MURMURS[0];
  const maneuver = maneuverId && maneuverId !== 'baseline'
    ? BEDSIDE_MANEUVERS.find((m) => m.id === maneuverId) || null
    : null;

  if (!maneuver) {
    return {
      murmur,
      maneuver: null,
      dir: 'same',
      gainScale: 1,
      delayShift: 0,
      label: 'Baseline resting hemodynamics',
      why: 'Resting preload and afterload before any bedside maneuver.',
    };
  }

  const eff = murmur.maneuverEffects?.[maneuver.id] || {
    dir: 'same',
    label: 'Unchanged',
    why: 'Minimal net change in transvalvular flow.',
  };
  const gainScale = maneuver.gainMultiplier?.[eff.dir] ?? 1;

  let delayShift = 0;
  if (murmur.id === 'mitral-valve-prolapse') {
    if (maneuver.id === 'valsalva') delayShift = -0.06;
    else if (maneuver.id === 'squatting') delayShift = 0.06;
    else if (maneuver.id === 'handgrip') delayShift = 0.03;
  } else if (murmur.id === 'hocm') {
    if (maneuver.id === 'valsalva') delayShift = -0.02;
    else if (maneuver.id === 'squatting') delayShift = 0.02;
  }

  return {
    murmur,
    maneuver,
    dir: eff.dir,
    gainScale,
    delayShift,
    label: eff.label,
    why: eff.why,
  };
}

/* ==========================================================================
   3. Lung Sounds Catalog (5 USMLE Classics)
   ========================================================================== */

export const LUNG_SOUNDS = [
  {
    id: 'normal-vesicular',
    name: 'Normal Vesicular Breath Sounds',
    shortName: 'Vesicular (Normal)',
    phase: 'inspiratory',
    quality: 'Soft, low-pitched rustling breeze (I > E)',
    pitchHz: 220,
    cycleSec: 3.4,
    synthKind: 'vesicular',
    plainEnglish: 'Air flows softly through thousands of tiny peripheral airways like wind rustling gently through leaves. You hear it throughout inspiration and only the very start of expiration, with no gap between them.',
    mechanism: 'Turbulent airflow in lobar and segmental bronchi is filtered and attenuated by air-filled alveolar parenchyma before reaching the chest wall.',
    classicCauses: ['Healthy peripheral lung fields (anterior, lateral, posterior bases)'],
    trap: 'If you hear loud, harsh tubular ("bronchial") breath sounds with a pause between inspiration and expiration over the peripheral lung base, think lobar consolidation (pneumonia) conducting central airway sound through fluid-filled alveoli!',
    askPrompt: 'Teach me Normal Vesicular vs Bronchial breath sounds, tactile fremitus, egophony, and percussion across pneumonia, pleural effusion, and pneumothorax with an interactive multi-mode SVG diagram.',
  },
  {
    id: 'wheeze',
    name: 'Expiratory Polyphonic Wheeze',
    shortName: 'Wheeze',
    phase: 'expiratory',
    quality: 'High-pitched musical continuous whistle (prolonged E)',
    pitchHz: 480,
    cycleSec: 3.8,
    synthKind: 'wheeze',
    plainEnglish: 'Narrowed small bronchi vibrate like the reed inside a clarinet as air squeezes out during expiration. Because different airways narrow to slightly different widths, you hear multiple overlapping musical whistles — and expiration takes noticeably longer.',
    mechanism: 'Bronchospasm, mucosal edema, and mucus narrow lower intrathoracic airways; positive pleural pressure during expiration compresses them further, causing airway wall flutter (400–600 Hz).',
    classicCauses: ['Asthma exacerbation', 'COPD (chronic bronchitis / emphysema)', 'Anaphylaxis', 'Heart failure ("cardiac asthma")'],
    trap: 'A localized MONOPHONIC wheeze in an adult smoker or toddler is NOT asthma — think focal endobronchial obstruction (bronchogenic carcinoma or aspirated foreign body)!',
    askPrompt: 'Teach me Asthma bronchoconstriction, airway wall flutter (expiratory wheezing), and albuterol/ipratropium receptor mechanisms with an interactive multi-mode SVG diagram.',
  },
  {
    id: 'fine-crackles',
    name: 'Fine Late-Inspiratory Crackles (Rales)',
    shortName: 'Fine Crackles',
    phase: 'inspiratory',
    quality: 'Brief, discontinuous Velcro-like popping at late inspiration',
    pitchHz: 1450,
    cycleSec: 3.5,
    synthKind: 'crackles',
    plainEnglish: 'Imagine gently pulling apart two strips of Velcro or rubbing a lock of hair next to your ear. Tiny air sacs that collapsed shut from fluid or stiff scar tissue snap open one by one near the end of a deep breath, making crisp high-pitched pops.',
    mechanism: 'Sudden explosive equalization of gas pressure when fluid-filled or fibrotic small peripheral airways snap open during late inspiration.',
    classicCauses: ['Pulmonary edema / CHF (bibasilar)', 'Interstitial pulmonary fibrosis (Velcro crackles)', 'Early pneumonia', 'Atelectasis'],
    trap: 'Do NOT confuse fine crackles with rhonchi! Rhonchi are low-pitched continuous snoring sounds from large-airway secretions that CLEAR with coughing; fine crackles persist after coughing.',
    askPrompt: 'Teach me the alveolar mechanics of Fine Crackles in Pulmonary Edema (CHF) vs Interstitial Fibrosis vs Pneumonia with an interactive multi-mode SVG diagram.',
  },
  {
    id: 'stridor',
    name: 'Inspiratory Stridor',
    shortName: 'Stridor',
    phase: 'inspiratory',
    quality: 'Loud, high-pitched monophonic crowing on inspiration',
    pitchHz: 740,
    cycleSec: 3.2,
    synthKind: 'stridor',
    plainEnglish: 'An alarm-bell airway emergency! When the UPPER airway outside the chest (larynx or upper trachea) is pinched tight, sucking air inward pulls the narrowed walls even closer together, creating a loud high-pitched whistling crow on inspiration.',
    mechanism: 'Extrathoracic upper-airway obstruction experiences negative transmural pressure during inspiration (Venturi/Bernoulli effect), dynamically narrowing the lumen and producing high-velocity monophonic vibration.',
    classicCauses: ['Croup (parainfluenza — barking cough, steeple sign)', 'Epiglottitis (H. influenzae — tripod, drooling)', 'Foreign body aspiration', 'Laryngeal edema / anaphylaxis'],
    trap: 'Wheeze = LOWER intrathoracic airway (worse on EXPIRATION). Stridor = UPPER extrathoracic airway (worse on INSPIRATION). Never agitate or inspect the throat of a drooling tripod child with suspected epiglottitis!',
    askPrompt: 'Teach me Extrathoracic Inspiratory Stridor (Croup vs Epiglottitis) vs Intrathoracic Expiratory Wheeze with an interactive multi-mode SVG diagram showing transmural airway pressure.',
  },
  {
    id: 'pleural-rub',
    name: 'Pleural Friction Rub',
    shortName: 'Pleural Rub',
    phase: 'biphasic',
    quality: 'Low-pitched, rough leathery grating on BOTH inspiration & expiration',
    pitchHz: 165,
    cycleSec: 3.6,
    synthKind: 'rub',
    plainEnglish: 'Normally, two slippery pleural membranes glide silently past each other with a thin film of lubricant. When inflammation coats them with sticky fibrin, they scrape together like two pieces of dry leather rubbing back and forth — loud on BOTH breath in AND breath out, and stops the instant the patient holds their breath!',
    mechanism: 'Fibrinous exudate roughens the visceral and parietal pleurae, creating biphasic low-frequency frictional vibrations localized over the inflamed segment.',
    classicCauses: ['Pleuritis / fibrinous pneumonia', 'Pulmonary embolism with infarction', 'Autoimmune serositis (SLE)', 'Early pleural malignancy'],
    trap: 'Pleural friction rub vs. Pericardial friction rub: ask the patient to HOLD THEIR BREATH! A pleural rub disappears immediately during apnea, while a pericardial rub keeps scratching in rhythm with the heartbeat (3 phases).',
    askPrompt: 'Teach me Pleural Friction Rub vs Pericardial Friction Rub and why holding the breath separates them, with an interactive multi-mode SVG diagram of visceral/parietal pleura and pericardium.',
  },
];

/* ==========================================================================
   4. Animated Acoustic Waveform SVGs (Pure Node-Testable)
   ========================================================================== */

export function renderPhonocardiogramSvg({ murmur, maneuverId = 'baseline', speed = 1, playing = false } = {}) {
  const m = murmur || HEART_MURMURS[0];
  const res = applyManeuver(m.id, maneuverId);
  const scale = res.gainScale;
  const shift = res.delayShift;
  const rawSpd = Number(speed);
  const spd = Number.isFinite(rawSpd) && rawSpd > 0 ? Math.min(4, Math.max(0.25, rawSpd)) : 1;
  const sweepSec = ((60 / (m.bpm || 72)) * 2 / spd).toFixed(2);

  // Build 2 cardiac cycles across x = 44 .. 644 (300px per cycle)
  const cycles = [44, 344];
  const baseY = 104;
  const cw = 300;

  const shapeColor = m.phase === 'diastolic' ? '#38bdf8' : m.phase === 'continuous' ? '#c084fc' : '#f43f5e';
  const shapeFill = m.phase === 'diastolic' ? 'rgba(56,189,248,0.28)' : m.phase === 'continuous' ? 'rgba(192,132,252,0.28)' : 'rgba(244,63,94,0.28)';

  const drawCycle = (x0, idx) => {
    const s1x = x0 + 10;
    const s2x = x0 + cw * 0.4;
    const mStart = Math.max(0.02, Math.min(0.92, (m.synth.murmurStart ?? 0.08) + shift));
    const mEnd = Math.max(mStart + 0.08, Math.min(0.96, (m.synth.murmurEnd ?? 0.36)));
    const xA = x0 + cw * mStart;
    const xB = x0 + cw * mEnd;
    const maxH = Math.min(54, Math.max(12, Math.round(30 * scale)));

    let envPath = '';
    if (m.shape === 'diamond') {
      const xm = (xA + xB) / 2;
      envPath = `M${xA} ${baseY} L${xm} ${baseY - maxH} L${xB} ${baseY} L${xm} ${baseY + maxH} Z`;
    } else if (m.shape === 'holosystolic') {
      const h = Math.round(maxH * 0.78);
      envPath = `M${xA} ${baseY - h} L${xB} ${baseY - h} L${xB} ${baseY + h} L${xA} ${baseY + h} Z`;
    } else if (m.shape === 'click-late') {
      const h = Math.round(maxH * 0.85);
      envPath = `M${xA} ${baseY - 4} L${xB} ${baseY - h} L${xB} ${baseY + h} L${xA} ${baseY + 4} Z`;
    } else if (m.shape === 'decrescendo-diastolic') {
      envPath = `M${xA} ${baseY - maxH} L${xB} ${baseY - 3} L${xB} ${baseY + 3} L${xA} ${baseY + maxH} Z`;
    } else if (m.shape === 'snap-rumble') {
      const h = Math.round(maxH * 0.65);
      const xPre = xB - 18;
      envPath = `M${xA} ${baseY - h} L${xPre} ${baseY - Math.round(h * 0.55)} L${xB} ${baseY - Math.round(h * 0.9)} L${xB} ${baseY + Math.round(h * 0.9)} L${xPre} ${baseY + Math.round(h * 0.55)} L${xA} ${baseY + h} Z`;
    } else {
      // continuous machinery peaking around S2
      envPath = `M${xA} ${baseY - Math.round(maxH * 0.4)} L${s2x} ${baseY - maxH} L${xB} ${baseY - Math.round(maxH * 0.35)} L${xB} ${baseY + Math.round(maxH * 0.35)} L${s2x} ${baseY + maxH} L${xA} ${baseY + Math.round(maxH * 0.4)} Z`;
    }

    // Internal high-frequency acoustic hatch lines inside envelope
    const hatches = [];
    const stepPx = 6;
    for (let hx = xA + 4; hx < xB - 3; hx += stepPx) {
      const t = (hx - xA) / Math.max(1, xB - xA);
      let frac = 0.7;
      if (m.shape === 'diamond') frac = 1 - Math.abs(t - 0.5) * 1.9;
      else if (m.shape === 'decrescendo-diastolic') frac = 1 - t * 0.88;
      else if (m.shape === 'click-late') frac = 0.2 + t * 0.8;
      else if (m.shape === 'continuous') frac = 0.4 + Math.max(0, 1 - Math.abs((hx - s2x) / 90)) * 0.6;
      const hh = Math.max(3, Math.round(maxH * Math.max(0.12, frac)));
      hatches.push(`<line x1="${hx.toFixed(1)}" y1="${baseY - hh}" x2="${hx.toFixed(1)}" y2="${baseY + hh}" stroke="${shapeColor}" stroke-width="1.35" opacity="0.82"/>`);
    }

    // Optional Click (MVP) or Opening Snap (MS)
    let extraSpike = '';
    if (m.synth.clickAt != null) {
      const cx = x0 + cw * Math.max(0.1, Math.min(0.7, m.synth.clickAt + shift));
      const tag = m.id === 'mitral-stenosis' ? 'OS' : 'Click';
      extraSpike = `
        <line x1="${cx.toFixed(1)}" y1="${baseY - 40}" x2="${cx.toFixed(1)}" y2="${baseY + 40}" stroke="#fbbf24" stroke-width="2.4" stroke-linecap="round"/>
        <text x="${cx.toFixed(1)}" y="${baseY - 46}" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fbbf24">${tag}</text>`;
    }

    const s1h = Math.round(44 * (m.synth.s1Gain ?? 0.65));
    const s2h = Math.round(42 * (m.synth.s2Gain ?? 0.6));
    const splitS2 = maneuverId === 'inspiration' ? `<line x1="${s2x + 7}" y1="${baseY - s2h * 0.8}" x2="${s2x + 7}" y2="${baseY + s2h * 0.8}" stroke="#e2e8f0" stroke-width="2" stroke-linecap="round" opacity="0.85"/>` : '';

    return `
      <g>
        <path d="${envPath}" fill="${shapeFill}" stroke="${shapeColor}" stroke-width="1.6"/>
        ${hatches.join('')}
        <!-- S1 -->
        <line x1="${s1x}" y1="${baseY - s1h}" x2="${s1x}" y2="${baseY + s1h}" stroke="#f8fafc" stroke-width="3.4" stroke-linecap="round"/>
        <text x="${s1x}" y="44" text-anchor="middle" font-size="10.5" font-weight="800" fill="#f8fafc">S1</text>
        <!-- S2 -->
        <line x1="${s2x}" y1="${baseY - s2h}" x2="${s2x}" y2="${baseY + s2h}" stroke="#f8fafc" stroke-width="3" stroke-linecap="round"/>
        ${splitS2}
        <text x="${s2x}" y="44" text-anchor="middle" font-size="10.5" font-weight="800" fill="#f8fafc">S2</text>
        ${extraSpike}
        ${idx === 0 ? `
          <text x="${(s1x + s2x) / 2}" y="170" text-anchor="middle" font-size="9.5" font-weight="700" fill="#94a3b8">SYSTOLE</text>
          <text x="${(s2x + x0 + cw) / 2}" y="170" text-anchor="middle" font-size="9.5" font-weight="700" fill="#94a3b8">DIASTOLE</text>
        ` : ''}
      </g>`;
  };

  const badgeFill = res.dir === 'up' ? '#7f1d1d' : res.dir === 'down' ? '#1e3a5f' : '#1e293b';
  const badgeStroke = res.dir === 'up' ? '#f87171' : res.dir === 'down' ? '#38bdf8' : '#475569';
  const badgeText = res.dir === 'up' ? '#fecaca' : res.dir === 'down' ? '#bae6fd' : '#e2e8f0';

  return `<svg viewBox="0 0 680 185" class="dlab-wave-svg${playing ? ' is-playing' : ''}" style="--dlab-speed:${spd};--dlab-sweep:${sweepSec}s" role="img" aria-label="Phonocardiogram waveform for ${escapeHtml(m.name)}">
    <rect x="0" y="0" width="680" height="185" rx="12" fill="#0f172a"/>
    <!-- Subtle oscilloscope grid -->
    <g stroke="#1e293b" stroke-width="1">
      <line x1="20" y1="62" x2="660" y2="62"/>
      <line x1="20" y1="104" x2="660" y2="104" stroke="#334155" stroke-dasharray="4 4"/>
      <line x1="20" y1="146" x2="660" y2="146"/>
    </g>
    <!-- Header strip -->
    <text x="18" y="22" font-size="11" font-weight="800" fill="#f1f5f9">${escapeHtml(m.shortName)} · ${escapeHtml(m.phase.toUpperCase())}</text>
    <rect x="404" y="8" width="260" height="20" rx="10" fill="${badgeFill}" stroke="${badgeStroke}" stroke-width="1"/>
    <text x="534" y="21.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="${badgeText}">${escapeHtml(res.label.slice(0, 40))}</text>
    ${cycles.map((x0, idx) => drawCycle(x0, idx)).join('')}
    ${playing ? `<line x1="44" y1="36" x2="44" y2="162" stroke="#34d399" stroke-width="2.2" class="dlab-sweep-cursor"/>` : ''}
  </svg>`;
}

export function renderBreathWaveSvg({ lung, speed = 1, playing = false } = {}) {
  const l = lung || LUNG_SOUNDS[0];
  const rawSpd = Number(speed);
  const spd = Number.isFinite(rawSpd) && rawSpd > 0 ? Math.min(4, Math.max(0.25, rawSpd)) : 1;
  const sweepSec = ((l.cycleSec || 3.4) / spd).toFixed(2);
  const baseY = 104;

  // Inspiration x=44..340, Expiration x=356..644
  let featureSvg = '';
  if (l.synthKind === 'vesicular') {
    featureSvg = `
      <path d="M44 ${baseY} Q190 54 336 ${baseY} Q190 154 44 ${baseY} Z" fill="rgba(56,189,248,0.22)" stroke="#38bdf8" stroke-width="1.8"/>
      <path d="M356 ${baseY} Q416 82 478 ${baseY} Q416 126 356 ${baseY} Z" fill="rgba(56,189,248,0.12)" stroke="#38bdf8" stroke-width="1.4" stroke-dasharray="4 3"/>`;
  } else if (l.synthKind === 'wheeze') {
    const pts = [];
    for (let x = 356; x <= 638; x += 6) {
      const t = (x - 356) / 282;
      const amp = Math.sin(t * Math.PI) * 38;
      const y = baseY + Math.sin(x * 0.45) * amp;
      pts.push(`${x === 356 ? 'M' : 'L'}${x} ${y.toFixed(1)}`);
    }
    featureSvg = `
      <path d="M44 ${baseY} Q170 72 300 ${baseY} Q170 136 44 ${baseY} Z" fill="rgba(148,163,184,0.16)" stroke="#94a3b8" stroke-width="1.4"/>
      <path d="${pts.join(' ')}" fill="none" stroke="#f59e0b" stroke-width="2.2" stroke-linejoin="round"/>`;
  } else if (l.synthKind === 'crackles') {
    const pops = [228, 244, 258, 272, 286, 300, 314, 328];
    featureSvg = `
      <path d="M44 ${baseY} Q190 66 338 ${baseY} Q190 142 44 ${baseY} Z" fill="rgba(56,189,248,0.18)" stroke="#38bdf8" stroke-width="1.5"/>
      ${pops.map((px, i) => {
        const h = 26 + ((i * 7) % 18);
        return `<line x1="${px}" y1="${baseY - h}" x2="${px}" y2="${baseY + h}" stroke="#f43f5e" stroke-width="2.4" stroke-linecap="round"/>`;
      }).join('')}
      <text x="278" y="48" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fda4af">Late-inspiratory pops</text>`;
  } else if (l.synthKind === 'stridor') {
    const pts = [];
    for (let x = 52; x <= 336; x += 4) {
      const t = (x - 52) / 284;
      const amp = Math.sin(t * Math.PI) * 44;
      const y = baseY + Math.sin(x * 0.8) * amp;
      pts.push(`${x === 52 ? 'M' : 'L'}${x} ${y.toFixed(1)}`);
    }
    featureSvg = `
      <path d="${pts.join(' ')}" fill="none" stroke="#f43f5e" stroke-width="2.2"/>
      <path d="M356 ${baseY} Q450 86 560 ${baseY} Q450 122 356 ${baseY} Z" fill="rgba(148,163,184,0.14)" stroke="#94a3b8" stroke-width="1.3"/>
      <text x="194" y="46" text-anchor="middle" font-size="9.5" font-weight="800" fill="#fda4af">High-pitched inspiratory crow</text>`;
  } else {
    // pleural rub: rough biphasic grating bursts on both I & E
    const inspTicks = [90, 112, 134, 156, 178, 200, 222, 244, 266, 288];
    const expTicks = [390, 412, 434, 456, 478, 500, 522, 544, 566, 588];
    featureSvg = `
      ${inspTicks.map((x, i) => `<line x1="${x}" y1="${baseY - (20 + (i % 3) * 8)}" x2="${x + 5}" y2="${baseY + (20 + (i % 3) * 8)}" stroke="#a78bfa" stroke-width="3" stroke-linecap="round"/>`).join('')}
      ${expTicks.map((x, i) => `<line x1="${x}" y1="${baseY - (18 + (i % 3) * 8)}" x2="${x + 5}" y2="${baseY + (18 + (i % 3) * 8)}" stroke="#a78bfa" stroke-width="3" stroke-linecap="round"/>`).join('')}
      <text x="340" y="48" text-anchor="middle" font-size="9.5" font-weight="800" fill="#ddd6fe">Biphasic leathery grating (stops on breath-hold)</text>`;
  }

  return `<svg viewBox="0 0 680 185" class="dlab-wave-svg${playing ? ' is-playing' : ''}" style="--dlab-speed:${spd};--dlab-sweep:${sweepSec}s" role="img" aria-label="Breath sound acoustic waveform for ${escapeHtml(l.name)}">
    <rect x="0" y="0" width="680" height="185" rx="12" fill="#0f172a"/>
    <g stroke="#1e293b" stroke-width="1">
      <line x1="20" y1="62" x2="660" y2="62"/>
      <line x1="20" y1="104" x2="660" y2="104" stroke="#334155" stroke-dasharray="4 4"/>
      <line x1="20" y1="146" x2="660" y2="146"/>
      <line x1="348" y1="36" x2="348" y2="164" stroke="#334155" stroke-dasharray="3 3"/>
    </g>
    <text x="18" y="22" font-size="11" font-weight="800" fill="#f1f5f9">${escapeHtml(l.shortName)} · ${escapeHtml(l.phase.toUpperCase())}</text>
    <text x="660" y="22" text-anchor="end" font-size="10" font-weight="700" fill="#94a3b8">${escapeHtml(l.quality)}</text>
    ${featureSvg}
    <text x="192" y="172" text-anchor="middle" font-size="9.5" font-weight="700" fill="#94a3b8">INSPIRATION</text>
    <text x="498" y="172" text-anchor="middle" font-size="9.5" font-weight="700" fill="#94a3b8">EXPIRATION</text>
    ${playing ? `<line x1="44" y1="36" x2="44" y2="162" stroke="#34d399" stroke-width="2.2" class="dlab-sweep-cursor"/>` : ''}
  </svg>`;
}

/* ==========================================================================
   5. Radiology Landmark Plates (8 Interactive Plates: CXR, Head CT, Abdo XR)
   ========================================================================== */

function renderRadiologyPinLayer(landmarks, { pinTest = false, revealedSet = new Set(), activePin = null } = {}) {
  const revealed = revealedSet instanceof Set ? revealedSet : new Set(revealedSet || []);
  return landmarks.map((lm) => {
    const isRevealed = !pinTest || revealed.has(lm.n);
    const isActive = Number(activePin) === lm.n;
    const pinFill = isActive ? '#f59e0b' : isRevealed ? '#38bdf8' : '#e11d48';
    const ringStroke = isActive ? '#fef08a' : '#f8fafc';
    const labelText = isRevealed ? lm.label : `Pin #${lm.n} (tap to reveal)`;
    const boxW = Math.min(206, Math.max(108, labelText.length * 6.1 + 18));
    const bx = Math.max(8, Math.min(632 - boxW, lm.lx));
    const by = Math.max(36, Math.min(394, lm.ly));
    const anchorX = bx + boxW / 2;
    const anchorY = by + 11;

    return `
      <g class="dlab-pin-group${isActive ? ' is-active' : ''}${isRevealed ? ' is-revealed' : ' is-masked'}" data-dlab-pin="${lm.n}" role="button" tabindex="0" aria-label="Landmark ${lm.n}: ${escapeHtml(isRevealed ? lm.label : 'Hidden landmark, tap to reveal')}">
        <line x1="${lm.x}" y1="${lm.y}" x2="${anchorX.toFixed(0)}" y2="${anchorY.toFixed(0)}" stroke="${isActive ? '#fbbf24' : '#94a3b8'}" stroke-width="${isActive ? '2' : '1.3'}" stroke-dasharray="${isRevealed ? 'none' : '3 3'}"/>
        <rect x="${bx.toFixed(0)}" y="${by.toFixed(0)}" width="${boxW.toFixed(0)}" height="22" rx="6" fill="${isActive ? '#1e293b' : 'rgba(15,23,42,0.92)'}" stroke="${isActive ? '#fbbf24' : isRevealed ? '#38bdf8' : '#f43f5e'}" stroke-width="${isActive ? '1.8' : '1.2'}"/>
        <text x="${(bx + boxW / 2).toFixed(0)}" y="${(by + 14.5).toFixed(0)}" text-anchor="middle" font-size="9.5" font-weight="800" fill="${isActive ? '#fef08a' : isRevealed ? '#f8fafc' : '#fecdd3'}">${escapeHtml(labelText)}</text>
        <circle cx="${lm.x}" cy="${lm.y}" r="${isActive ? '12.5' : '10.5'}" fill="${pinFill}" stroke="${ringStroke}" stroke-width="2"/>
        <text x="${lm.x}" y="${lm.y + 3.8}" text-anchor="middle" font-size="10" font-weight="900" fill="#0f172a">${lm.n}</text>
      </g>`;
  }).join('');
}

function wrapPlateSvg(plate, bodySvg, opts = {}) {
  const pins = renderRadiologyPinLayer(plate.landmarks, opts);
  return `<svg viewBox="0 0 640 420" class="dlab-rad-svg" role="img" aria-label="${escapeHtml(plate.modality)} plate: ${escapeHtml(plate.title)}">
    <defs>
      <radialGradient id="dlab-film-${plate.id}" cx="50%" cy="48%" r="60%">
        <stop offset="0%" stop-color="#1e293b"/>
        <stop offset="100%" stop-color="#020617"/>
      </radialGradient>
    </defs>
    <rect x="0" y="0" width="640" height="420" rx="14" fill="url(#dlab-film-${plate.id})"/>
    <!-- Film orientation & modality markers -->
    <rect x="12" y="10" width="616" height="24" rx="6" fill="rgba(15,23,42,0.85)" stroke="#334155" stroke-width="1"/>
    <text x="22" y="25.5" font-size="10.5" font-weight="800" fill="#e2e8f0">${escapeHtml(plate.modality.toUpperCase())} · ${escapeHtml(plate.shortTitle)}</text>
    <text x="618" y="25.5" text-anchor="end" font-size="10" font-weight="800" fill="#38bdf8">${plate.modality === 'Head CT' ? 'AXIAL NON-CONTRAST · R ◄ ► L' : 'PA / UPRIGHT · R ◄ ► L'}</text>
    <text x="24" y="64" font-size="15" font-weight="900" fill="#94a3b8" opacity="0.85">R</text>
    <text x="616" y="64" text-anchor="end" font-size="15" font-weight="900" fill="#94a3b8" opacity="0.85">L</text>
    ${bodySvg}
    ${pins}
  </svg>`;
}

function cxrRibCageBase() {
  return `
    <!-- Thoracic cage silhouette & ribs -->
    <path d="M184 62 C118 82 96 184 106 322 C152 308 228 310 278 326 L362 326 C412 310 488 308 534 322 C544 184 522 82 456 62 C412 52 228 52 184 62 Z" fill="#0b1322" stroke="#475569" stroke-width="2"/>
    <!-- Clavicles -->
    <path d="M148 82 Q226 66 292 84" fill="none" stroke="#cbd5e1" stroke-width="4.5" stroke-linecap="round" opacity="0.65"/>
    <path d="M492 82 Q414 66 348 84" fill="none" stroke="#cbd5e1" stroke-width="4.5" stroke-linecap="round" opacity="0.65"/>
    <!-- Subtle posterior ribs -->
    <g stroke="#94a3b8" stroke-width="3" fill="none" opacity="0.22">
      <path d="M126 122 Q210 106 286 124"/><path d="M514 122 Q430 106 354 124"/>
      <path d="M114 166 Q208 152 288 168"/><path d="M526 166 Q432 152 352 168"/>
      <path d="M108 212 Q204 198 286 214"/><path d="M532 212 Q436 198 354 214"/>
      <path d="M108 258 Q202 244 282 260"/><path d="M532 258 Q438 244 358 260"/>
    </g>
    <!-- Spine column -->
    <rect x="306" y="54" width="28" height="278" rx="8" fill="#64748b" opacity="0.34"/>`;
}

function headCtSkullBase() {
  return `
    <!-- Outer cortical skull bone (hyperdense white ring) -->
    <ellipse cx="320" cy="222" rx="154" ry="170" fill="#1e293b" stroke="#f1f5f9" stroke-width="11"/>
    <!-- Brain parenchyma (mid-gray) -->
    <ellipse cx="320" cy="222" rx="142" ry="158" fill="#475569" stroke="#334155" stroke-width="1.5"/>
    <!-- Cortical sulci hints -->
    <g stroke="#334155" stroke-width="2" fill="none" opacity="0.6">
      <path d="M214 134 Q240 144 228 164"/><path d="M426 134 Q400 144 412 164"/>
      <path d="M196 220 Q222 226 208 246"/><path d="M444 220 Q418 226 432 246"/>
      <path d="M226 310 Q248 298 242 324"/><path d="M414 310 Q392 298 398 324"/>
    </g>`;
}

export const RADIOLOGY_PLATES = [
  {
    id: 'cxr-tension-pneumothorax',
    modality: 'CXR',
    title: 'Right Tension Pneumothorax',
    shortTitle: 'Tension Pneumothorax',
    system: 'Pulmonary · Emergency',
    clinicalCue: '24-year-old tall thin male after chest trauma with severe dyspnea, hypotension, JVD, and absent right breath sounds.',
    plainEnglish: 'A one-way tear lets air enter the right pleural space on every breath but never escape. Trapped air turns the right chest jet-black (no lung vessels), crushes the right lung into a small ball at the hilum, flattens the diaphragm, and shoves the heart and trachea toward the left!',
    findingSummary: 'Hyperlucent right hemithorax devoid of peripheral lung markings, sharp white visceral pleural line of collapsed lung, flattened right hemidiaphragm, and leftward mediastinal/tracheal shift.',
    lookalike: 'Simple pneumothorax lacks mediastinal shift and hypotension; massive pleural effusion causes WHITE-OUT (opacification) rather than jet-black hyperlucency.',
    landmarks: [
      { id: 'absent-markings', n: 1, x: 158, y: 156, lx: 18, ly: 86, label: 'Absent lung markings', pearl: 'Jet-black pleural air space with zero branching vascular lines extending to the chest wall.' },
      { id: 'pleural-line', n: 2, x: 248, y: 184, lx: 22, ly: 210, label: 'Visceral pleural edge', pearl: 'Crisp thin white line outlining the collapsed right lung retracted toward the hilum.' },
      { id: 'tracheal-shift', n: 3, x: 344, y: 98, lx: 416, ly: 58, label: 'Contralateral tracheal shift', pearl: 'High right intrathoracic pressure shoves the trachea and mediastinum AWAY from the tension side.' },
      { id: 'mediastinal-shift', n: 4, x: 392, y: 230, lx: 424, ly: 224, label: 'Heart pushed left', pearl: 'Kinking of the vena cava from mediastinal shift causes obstructive shock (↓BP + ↑JVP).' },
      { id: 'flat-diaphragm', n: 5, x: 190, y: 346, lx: 24, ly: 356, label: 'Depressed hemidiaphragm', pearl: 'Positive pleural pressure pushes the right hemidiaphragm flat and inferiorly.' },
    ],
    askPrompt: 'Teach me Tension Pneumothorax pathophysiology, radiographic landmarks, and immediate needle decompression (do NOT wait for CXR!) with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${cxrRibCageBase()}
        <!-- Right hemithorax: jet-black hyperlucent air space -->
        <path d="M184 68 C124 88 104 186 112 344 L294 344 L294 68 Z" fill="#020617" opacity="0.88"/>
        <!-- Collapsed right lung stump at hilum -->
        <path d="M294 146 C260 156 242 184 244 222 C246 254 264 274 294 278 Z" fill="#475569" stroke="#e2e8f0" stroke-width="2.5"/>
        <!-- Left lung (compressed, normal markings) -->
        <g stroke="#94a3b8" stroke-width="1.3" opacity="0.45">
          <path d="M388 164 Q444 134 494 128"/><path d="M394 196 Q456 184 510 194"/>
          <path d="M396 232 Q458 242 508 264"/><path d="M390 264 Q442 284 492 302"/>
        </g>
        <!-- Shifted trachea -->
        <path d="M326 48 Q340 88 354 128" fill="none" stroke="#0f172a" stroke-width="14" stroke-linecap="round"/>
        <path d="M326 48 Q340 88 354 128" fill="none" stroke="#94a3b8" stroke-width="2" stroke-dasharray="4 3"/>
        <!-- Shifted cardiac silhouette (pushed leftward) -->
        <path d="M342 156 C322 192 328 286 356 312 C406 322 454 294 452 244 C448 190 404 150 342 156 Z" fill="#cbd5e1" opacity="0.72"/>
        <!-- Depressed flat right diaphragm vs normal domed left -->
        <path d="M108 346 L296 348" stroke="#cbd5e1" stroke-width="4" stroke-linecap="round"/>
        <path d="M346 322 Q436 296 534 324" fill="none" stroke="#cbd5e1" stroke-width="3.5" stroke-linecap="round"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'cxr-chf-edema',
    modality: 'CXR',
    title: 'Acute Decompensated Heart Failure (Pulmonary Edema)',
    shortTitle: 'CHF Pulmonary Edema',
    system: 'Cardiology · Pulmonary',
    clinicalCue: '68-year-old with orthopnea, PND, pink frothy sputum, S3 gallop, and bibasilar fine crackles.',
    plainEnglish: 'When the failing left heart cannot pump blood forward, pressure backs up into the lung veins. Remember ABCDE: Alveolar "bat-wing" haze, Kerley B lines (fluid in horizontal septa), Cardiomegaly (heart >50% of chest width), upper-lobe vessel Dilatation (cephalization), and Effusions blunting the sharp bottom corners.',
    findingSummary: 'Enlarged cardiac silhouette (CTR > 0.5), bilateral perihilar bat-wing alveolar infiltrates, cephalization of upper-lobe pulmonary vessels, horizontal peripheral Kerley B lines, and blunted costophrenic angles.',
    lookalike: 'ARDS shows bilateral alveolar infiltrates ("white-out") with a NORMAL heart size (PCWP ≤ 18 mmHg) and typically lacks cardiomegaly or large effusions.',
    landmarks: [
      { id: 'cardiomegaly', n: 1, x: 356, y: 266, lx: 416, ly: 350, label: 'Cardiomegaly (CTR > 0.5)', pearl: 'Cardiac width exceeds half the internal thoracic diameter, pointing to cardiogenic (not ARDS) edema.' },
      { id: 'batwing', n: 2, x: 244, y: 192, lx: 18, ly: 120, label: 'Bat-wing perihilar haze', pearl: 'Symmetric fluffy alveolar flooding fanning out from both hila.' },
      { id: 'cephalization', n: 3, x: 404, y: 122, lx: 422, ly: 66, label: 'Upper-lobe cephalization', pearl: 'Prominent dilated upper-lobe pulmonary veins from elevated left atrial pressure.' },
      { id: 'kerley-b', n: 4, x: 132, y: 264, lx: 16, ly: 246, label: 'Kerley B lines', pearl: 'Short horizontal 1–2 cm white lines at the lung periphery caused by edematous interlobular septa.' },
      { id: 'effusion', n: 5, x: 512, y: 314, lx: 426, ly: 294, label: 'Blunted CP angle (effusion)', pearl: 'Pleural fluid meniscus fills and rounds off the normally sharp costophrenic sulcus.' },
    ],
    askPrompt: 'Teach me CHF Pulmonary Edema CXR ABCDE findings (Alveolar edema, Kerley B lines, Cardiomegaly, cephalization, Effusions) vs ARDS with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${cxrRibCageBase()}
        <!-- Upper lobe cephalization (prominent antler vessels) -->
        <g stroke="#cbd5e1" stroke-width="2.6" fill="none" opacity="0.65">
          <path d="M276 164 Q248 124 222 98"/><path d="M262 152 Q218 124 196 108"/>
          <path d="M364 164 Q392 124 418 98"/><path d="M378 152 Q422 124 444 108"/>
        </g>
        <!-- Bilateral perihilar bat-wing alveolar infiltrates -->
        <ellipse cx="242" cy="198" rx="68" ry="52" fill="#e2e8f0" opacity="0.34"/>
        <ellipse cx="398" cy="198" rx="68" ry="52" fill="#e2e8f0" opacity="0.34"/>
        <ellipse cx="256" cy="202" rx="44" ry="34" fill="#f8fafc" opacity="0.32"/>
        <ellipse cx="384" cy="202" rx="44" ry="34" fill="#f8fafc" opacity="0.32"/>
        <!-- Kerley B horizontal lines along right lower periphery -->
        <g stroke="#f1f5f9" stroke-width="2" opacity="0.85">
          <line x1="112" y1="250" x2="142" y2="250"/>
          <line x1="112" y1="264" x2="144" y2="264"/>
          <line x1="114" y1="278" x2="142" y2="278"/>
        </g>
        <!-- Enlarged heart (Cardiomegaly > 50% thorax width) -->
        <path d="M268 152 C226 184 216 276 244 316 C324 334 422 328 456 294 C466 238 430 162 362 150 Z" fill="#cbd5e1" opacity="0.82"/>
        <!-- Blunted costophrenic angles (bilateral pleural effusions) -->
        <path d="M106 292 Q132 312 162 318 L106 326 Z" fill="#cbd5e1" opacity="0.72"/>
        <path d="M534 286 Q504 312 470 318 L534 326 Z" fill="#cbd5e1" opacity="0.72"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'cxr-lobar-pneumonia',
    modality: 'CXR',
    title: 'Right Middle / Lower Lobe Consolidation (Lobar Pneumonia)',
    shortTitle: 'Lobar Pneumonia',
    system: 'Pulmonary · Infectious Disease',
    clinicalCue: '52-year-old with sudden rigor, fever 39.4 °C, rusty sputum, dullness to percussion, and egophony at the right base.',
    plainEnglish: 'Bacteria and neutrophils flood every tiny air sac in one lobe with pus, turning that black sponge solid white on X-ray. Because the bigger branching air tubes stay filled with dark air inside the white sea of pus, those dark branching tubes pop out as "air bronchograms"!',
    findingSummary: 'Dense homogeneous right lower/middle lung opacification with branching dark air bronchograms and loss of the right cardiac/diaphragmatic silhouette border.',
    lookalike: 'Pleural effusion forms a concave meniscus layering laterally and shifts on decubitus film without air bronchograms; atelectasis pulls the trachea TOWARD the white-out.',
    landmarks: [
      { id: 'consolidation', n: 1, x: 186, y: 248, lx: 18, ly: 156, label: 'Dense lobar consolidation', pearl: 'Alveolar exudate replaces air with fluid/pus, creating uniform white radiopacity.' },
      { id: 'air-bronchogram', n: 2, x: 224, y: 226, lx: 18, ly: 288, label: 'Air bronchograms', pearl: 'Dark air-filled bronchi silhouetted against surrounding white fluid-filled alveoli — hallmark of airspace disease!' },
      { id: 'silhouette-sign', n: 3, x: 274, y: 256, lx: 416, ly: 296, label: 'Silhouette sign (R border)', pearl: 'Loss of the crisp right heart border localizes consolidation to the Right Middle Lobe (RML).' },
      { id: 'normal-left', n: 4, x: 454, y: 184, lx: 422, ly: 86, label: 'Clear contralateral lung', pearl: 'Normal aerated left lung stays dark with crisp branching vascular markings for comparison.' },
    ],
    askPrompt: 'Teach me Lobar Pneumonia stages (congestion, red/gray hepatization, resolution), air bronchograms, and the silhouette sign (RML vs RLL vs lingula) with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${cxrRibCageBase()}
        <!-- Clear left lung markings -->
        <g stroke="#94a3b8" stroke-width="1.4" opacity="0.45">
          <path d="M372 162 Q434 128 492 126"/><path d="M378 202 Q448 192 508 204"/>
          <path d="M380 242 Q444 256 498 282"/>
        </g>
        <!-- Dense right middle/lower consolidation abutting right heart border -->
        <path d="M116 206 C172 194 242 196 290 210 L292 314 C230 308 158 308 112 318 Z" fill="#e2e8f0" opacity="0.72"/>
        <!-- Branching dark air bronchograms inside consolidation -->
        <g stroke="#0f172a" stroke-width="3.2" fill="none" stroke-linecap="round" opacity="0.88">
          <path d="M266 210 L226 226 L186 244"/>
          <path d="M226 226 L204 268"/>
          <path d="M236 222 L198 214"/>
        </g>
        <!-- Heart silhouette (right border obscured by RML consolidation) -->
        <path d="M286 154 C264 190 264 276 286 312 C348 326 408 308 416 266 C418 210 374 152 286 154 Z" fill="#cbd5e1" opacity="0.78"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'cxr-pneumoperitoneum',
    modality: 'CXR',
    title: 'Free Air Under the Diaphragm (Pneumoperitoneum)',
    shortTitle: 'Pneumoperitoneum',
    system: 'GI · Surgical Emergency',
    clinicalCue: '61-year-old taking daily NSAIDs with sudden severe epigastric pain and rigid, board-like abdomen.',
    plainEnglish: 'When a peptic ulcer punches completely through the stomach or duodenum, swallowed gas leaks into the belly cavity and floats to the highest point when the patient stands up — forming a razor-sharp black crescent trapped right between the white right diaphragm dome and the solid liver!',
    findingSummary: 'Crescentic subdiaphragmatic radiolucency beneath the right hemidiaphragm separating the diaphragm from the superior hepatic dome.',
    lookalike: 'Normal left-sided gastric air bubble sits BELOW the left hemidiaphragm with a thicker wall; Chilaiditi sign shows haustral markings of interposed colon under the right diaphragm.',
    landmarks: [
      { id: 'free-air', n: 1, x: 196, y: 312, lx: 18, ly: 204, label: 'Free subdiaphragmatic air', pearl: 'Jet-black crescent of free intraperitoneal gas trapped beneath the right hemidiaphragm (perforated viscus).' },
      { id: 'diaphragm-line', n: 2, x: 204, y: 294, lx: 18, ly: 108, label: 'Thin right diaphragm', pearl: 'Crisp thin white arc outlined by black lung above AND black free air below!' },
      { id: 'liver-dome', n: 3, x: 196, y: 348, lx: 22, ly: 368, label: 'Displaced liver dome', pearl: 'Solid homogeneous liver shadow separated downward from the diaphragm.' },
      { id: 'gastric-bubble', n: 4, x: 454, y: 344, lx: 416, ly: 356, label: 'Normal gastric bubble (L)', pearl: 'Expected physiologic air in the stomach fundus on the left — always check the RIGHT side for free air!' },
    ],
    askPrompt: 'Teach me Perforated Peptic Ulcer and Pneumoperitoneum (free air under the right hemidiaphragm vs normal gastric bubble vs Chilaiditi sign) with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${cxrRibCageBase()}
        <!-- Normal aerated lungs -->
        <g stroke="#94a3b8" stroke-width="1.3" opacity="0.38">
          <path d="M268 164 Q206 136 150 132"/><path d="M262 212 Q196 204 136 216"/>
          <path d="M372 164 Q434 136 490 132"/><path d="M378 212 Q444 204 504 216"/>
        </g>
        <!-- Heart silhouette -->
        <path d="M286 156 C262 194 264 268 286 300 C344 316 404 298 412 260 C414 208 372 154 286 156 Z" fill="#cbd5e1" opacity="0.74"/>
        <!-- Thin bright right diaphragm line -->
        <path d="M110 318 Q196 276 286 308" fill="none" stroke="#f8fafc" stroke-width="3.2"/>
        <!-- JET-BLACK CRESCENT OF FREE AIR UNDER RIGHT HEMIDIAPHRAGM -->
        <path d="M126 318 Q196 284 276 310 Q198 312 126 326 Z" fill="#020617" stroke="#fbbf24" stroke-width="1.2" stroke-dasharray="3 2"/>
        <!-- Solid liver dome below free air -->
        <path d="M108 332 Q196 310 288 326 L288 396 L108 396 Z" fill="#64748b" opacity="0.72"/>
        <!-- Left diaphragm + normal gastric bubble -->
        <path d="M352 316 Q436 292 530 320" fill="none" stroke="#cbd5e1" stroke-width="3.2"/>
        <ellipse cx="456" cy="346" rx="34" ry="18" fill="#090f1d" stroke="#64748b" stroke-width="1.5"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'ct-epidural-hematoma',
    modality: 'Head CT',
    title: 'Epidural Hematoma (Middle Meningeal Artery)',
    shortTitle: 'Epidural Hematoma',
    system: 'Neurology · Trauma',
    clinicalCue: '27-year-old struck on the temple (pterion), brief loss of consciousness, "lucid interval," then rapid obtundation and blown right pupil.',
    plainEnglish: 'A fracture at the thin temple bone tears the middle meningeal artery. High-pressure arterial blood strips the tough outer dura away from the skull until it hits the bony suture seams where dura is bolted down — creating a bright white football/lens-shaped (biconvex) bulge that squeezes the brain sideways!',
    findingSummary: 'Acute hyperdense (bright white) biconvex/lentiform extra-axial collection bounded by cranial suture lines with effacement of the ipsilateral ventricle and leftward midline shift.',
    lookalike: 'Subdural hematoma is CRESCENT-shaped (concave inward), crosses suture lines freely, and comes from low-pressure bridging veins.',
    landmarks: [
      { id: 'biconvex', n: 1, x: 202, y: 204, lx: 16, ly: 138, label: 'Biconvex (lens) hyperdensity', pearl: 'High-pressure arterial blood creates a bright white convex bulge pushing inward on the brain.' },
      { id: 'suture-stop', n: 2, x: 222, y: 122, lx: 18, ly: 62, label: 'Respects suture lines', pearl: 'Periosteal dura anchors tightly at cranial sutures, stopping the hematoma from spreading past them.' },
      { id: 'midline-shift', n: 3, x: 344, y: 218, lx: 430, ly: 146, label: 'Contralateral midline shift', pearl: 'Mass effect bows the falx and septum pellucidum away from the bleed — risk of uncal herniation (CN III palsy)!' },
      { id: 'ventricle-comp', n: 4, x: 326, y: 254, lx: 422, ly: 294, label: 'Compressed lateral ventricle', pearl: 'Ipsilateral frontal horn is effaced while the contralateral ventricle dilates.' },
    ],
    askPrompt: 'Teach me Epidural Hematoma (middle meningeal artery, biconvex lens, lucid interval, uncal herniation CN III palsy) vs Subdural Hematoma with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${headCtSkullBase()}
        <!-- Bowed falx / midline shift rightward (patient's left) -->
        <path d="M320 68 Q352 216 320 374" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="5 3"/>
        <!-- Lateral ventricles (right effaced, left shifted/dilated) -->
        <path d="M336 176 C356 176 376 196 368 232 C362 258 344 268 332 256 C338 228 338 202 336 176 Z" fill="#0f172a" stroke="#334155" stroke-width="1.5"/>
        <path d="M316 196 C308 210 310 232 318 242" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round"/>
        <!-- BRIGHT WHITE BICONVEX (LENTIFORM) EPIDURAL HEMATOMA (Right temporal/parietal) -->
        <path d="M224 118 C168 164 168 262 220 296 C254 252 256 168 224 118 Z" fill="#f8fafc" stroke="#e2e8f0" stroke-width="2"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'ct-subdural-hematoma',
    modality: 'Head CT',
    title: 'Acute Subdural Hematoma (Bridging Veins)',
    shortTitle: 'Subdural Hematoma',
    system: 'Neurology · Trauma / Geriatrics',
    clinicalCue: '78-year-old with alcohol use disorder and minor fall 2 days ago presenting with progressive headache, confusion, and left hemiparesis.',
    plainEnglish: 'In elderly patients or alcohol use disorder, brain shrinkage stretches fragile bridging veins crossing the space under the dura. Even a minor bump snaps a vein, and slow venous blood spreads freely along the entire curve of the skull like a banana or crescent moon — crossing right over suture lines!',
    findingSummary: 'Crescentic (concave inner margin) extra-axial hyperdensity hugging the right cerebral convexity, crossing suture lines, causing sulcal effacement and midline shift.',
    lookalike: 'Epidural hematoma is lens/biconvex shaped and stops abruptly at cranial sutures; chronic subdural (>3 weeks) turns DARK (hypodense) on CT.',
    landmarks: [
      { id: 'crescent', n: 1, x: 192, y: 220, lx: 16, ly: 170, label: 'Crescent-shaped (concave)', pearl: 'Venous blood layers smoothly along the subdural space, following the inner curve of the skull.' },
      { id: 'crosses-sutures', n: 2, x: 244, y: 98, lx: 18, ly: 58, label: 'Crosses cranial sutures', pearl: 'Because blood is beneath the dura, sutures cannot stop it — only dural reflections (falx/tentorium) limit it.' },
      { id: 'sulcal-efface', n: 3, x: 242, y: 274, lx: 16, ly: 326, label: 'Sulcal effacement', pearl: 'Adjacent cortical gyri are flattened and pushed inward compared with the open contralateral sulci.' },
      { id: 'shift', n: 4, x: 342, y: 204, lx: 430, ly: 148, label: 'Leftward midline shift', pearl: 'Progressive venous accumulation still raises ICP and shifts the midline structures.' },
    ],
    askPrompt: 'Teach me Subdural Hematoma (bridging veins, crescent crossing sutures, acute bright vs chronic dark CT density) vs Epidural Hematoma with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${headCtSkullBase()}
        <!-- Shifted falx -->
        <path d="M320 68 Q346 218 320 374" fill="none" stroke="#cbd5e1" stroke-width="2" stroke-dasharray="5 3"/>
        <!-- Ventricles shifted left -->
        <path d="M332 178 C354 180 372 200 364 234 C358 258 340 266 330 252 Z" fill="#0f172a"/>
        <path d="M314 198 C308 212 310 232 318 242" fill="none" stroke="#0f172a" stroke-width="4" stroke-linecap="round"/>
        <!-- CRESCENTIC SUBDURAL HEMATOMA hugging entire right convexity (crosses frontal->occipital) -->
        <path d="M276 74 C172 96 154 270 250 358 C230 330 202 276 206 212 C210 148 236 102 276 74 Z" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1.5"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'ct-sah',
    modality: 'Head CT',
    title: 'Subarachnoid Hemorrhage (Ruptured Berry Aneurysm)',
    shortTitle: 'Subarachnoid Hemorrhage',
    system: 'Neurology · Vascular Emergency',
    clinicalCue: '46-year-old with ADPKD and hypertension presenting with sudden "worst thunderclap headache of my life," nuchal rigidity, and photophobia.',
    plainEnglish: 'A weak balloon-like berry aneurysm on the Circle of Willis bursts straight into the CSF pools at the base of the brain. Instead of dark black CSF inside the central star-shaped cisterns and side fissures, bright white blood lights up a glowing white starfish right in the center of the CT!',
    findingSummary: 'Bright hyperdense blood filling the pentagon/star-shaped suprasellar basal cisterns and bilateral Sylvian fissures, with mild temporal horn dilation (early hydrocephalus).',
    lookalike: 'If non-contrast CT is negative (>6h) despite classic thunderclap headache, do a lumbar puncture looking for XANTHOCHROMIA (yellow bilirubin breakdown of RBCs) — never stop after a negative CT!',
    landmarks: [
      { id: 'basal-star', n: 1, x: 320, y: 224, lx: 422, ly: 96, label: 'Hyperdense basal cistern star', pearl: 'Bright white blood fills the normally black suprasellar cistern — classic "star sign" of SAH.' },
      { id: 'sylvian', n: 2, x: 236, y: 214, lx: 16, ly: 146, label: 'Blood in Sylvian fissure', pearl: 'Subarachnoid blood tracks laterally into both Sylvian fissures and interhemispheric fissure.' },
      { id: 'acomm', n: 3, x: 320, y: 170, lx: 18, ly: 64, label: 'Anterior interhemispheric blood', pearl: 'Ruptured Anterior Communicating Artery (AComm) berry aneurysm is the #1 site.' },
      { id: 'hydrocephalus', n: 4, x: 386, y: 266, lx: 416, ly: 314, label: 'Dilated temporal horn', pearl: 'Blood clogs arachnoid granulations → acute communicating hydrocephalus (and watch for vasospasm days 4–10 → nimodipine!).' },
    ],
    askPrompt: 'Teach me Subarachnoid Hemorrhage (berry aneurysm at AComm, basal cistern star on CT, LP xanthochromia, and nimodipine for vasospasm) with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        ${headCtSkullBase()}
        <!-- Normal midline falx -->
        <line x1="320" y1="68" x2="320" y2="176" stroke="#f8fafc" stroke-width="5" stroke-linecap="round"/>
        <!-- Bright white starfish in basal cisterns + bilateral Sylvian fissures -->
        <path d="M320 176 L342 204 L414 210 L352 236 L364 276 L320 248 L276 276 L288 236 L226 210 L298 204 Z" fill="#f8fafc" stroke="#e2e8f0" stroke-width="2" stroke-linejoin="round"/>
        <!-- Early dilated temporal horns -->
        <ellipse cx="258" cy="268" rx="14" ry="8" transform="rotate(-24 258 268)" fill="#0f172a" stroke="#94a3b8" stroke-width="1.2"/>
        <ellipse cx="382" cy="268" rx="14" ry="8" transform="rotate(24 382 268)" fill="#0f172a" stroke="#94a3b8" stroke-width="1.2"/>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
  {
    id: 'axr-sbo-volvulus',
    modality: 'Abdominal X-Ray',
    title: 'Small Bowel Obstruction (SBO · Valvulae Conniventes)',
    shortTitle: 'Small Bowel Obstruction',
    system: 'GI · Surgery',
    clinicalCue: '58-year-old with prior appendectomy presenting with crampy periumbilical pain, bilious vomiting, obstipation, and high-pitched tinkling bowel sounds.',
    plainEnglish: 'A scar band (adhesion) pinches the small intestine shut. Gas and fluid pile up upstream inside central loops swollen >3 cm wide, forming stacked "step-ladder" air-fluid levels with crisp white stripes (valvulae conniventes) crossing ALL THE WAY from wall to wall — while the downstream colon empties out!',
    findingSummary: 'Centrally located dilated small bowel loops (>3 cm), complete transverse plicae circulares (valvulae conniventes), multiple upright step-ladder air-fluid levels, and paucity of distal colonic/rectal gas.',
    lookalike: 'Large Bowel Obstruction / Sigmoid Volvulus sits PERIPHERALLY (>6 cm) with INCOMPLETE haustral folds (and a massive "coffee-bean" loop pointing to the RUQ in sigmoid volvulus).',
    landmarks: [
      { id: 'central-loops', n: 1, x: 318, y: 146, lx: 422, ly: 76, label: 'Central dilated loops (>3 cm)', pearl: 'Small bowel occupies the central abdomen; dilation >3 cm fulfills the 3–6–9 rule (3 cm SB, 6 cm colon, 9 cm cecum).' },
      { id: 'valvulae', n: 2, x: 256, y: 176, lx: 16, ly: 108, label: 'Valvulae conniventes (complete)', pearl: 'Circular folds span the ENTIRE width of the small bowel lumen (unlike colonic haustra, which stop partway).' },
      { id: 'air-fluid', n: 3, x: 368, y: 242, lx: 424, ly: 220, label: 'Step-ladder air-fluid levels', pearl: 'Upright film shows flat horizontal liquid levels topped by black gas pockets stacked at different heights.' },
      { id: 'no-colon-gas', n: 4, x: 162, y: 296, lx: 16, ly: 318, label: 'Paucity of colonic gas', pearl: 'Complete obstruction prevents gas from reaching the distal colon and rectum.' },
      { id: 'pelvis-empty', n: 5, x: 320, y: 360, lx: 420, ly: 356, label: 'Empty rectum / pelvis', pearl: 'Absence of rectal gas supports complete mechanical SBO over adynamic ileus (which dilates both SB and colon uniformly).' },
    ],
    askPrompt: 'Teach me Small Bowel Obstruction (valvulae conniventes, step-ladder air-fluid levels, adhesions #1 cause) vs Large Bowel Obstruction / Sigmoid Volvulus (haustra, coffee-bean sign) with an interactive multi-mode SVG diagram.',
    renderSvg(opts = {}) {
      const body = `
        <!-- Abdominal cavity silhouette + lumbar spine + iliac crests -->
        <rect x="116" y="48" width="408" height="346" rx="34" fill="#0f172a" stroke="#475569" stroke-width="2"/>
        <rect x="304" y="54" width="32" height="270" rx="6" fill="#475569" opacity="0.28"/>
        <path d="M138 332 Q216 378 286 382 M502 332 Q424 378 354 382" fill="none" stroke="#64748b" stroke-width="8" stroke-linecap="round" opacity="0.35"/>
        <!-- Dilated central small bowel loops (black gas + bright horizontal air-fluid levels + complete valvulae) -->
        <!-- Loop 1 (upper central) -->
        <rect x="192" y="102" width="256" height="58" rx="24" fill="#020617" stroke="#cbd5e1" stroke-width="2.6"/>
        <path d="M196 142 H444 V156 Q320 164 196 156 Z" fill="#475569" opacity="0.72"/>
        <g stroke="#94a3b8" stroke-width="1.8" opacity="0.75">
          <line x1="228" y1="104" x2="228" y2="158"/><line x1="262" y1="104" x2="262" y2="158"/>
          <line x1="296" y1="104" x2="296" y2="158"/><line x1="330" y1="104" x2="330" y2="158"/>
          <line x1="364" y1="104" x2="364" y2="158"/><line x1="398" y1="104" x2="398" y2="158"/>
        </g>
        <!-- Loop 2 (mid left) -->
        <rect x="168" y="172" width="232" height="58" rx="24" fill="#020617" stroke="#cbd5e1" stroke-width="2.6"/>
        <path d="M172 210 H396 V226 Q284 234 172 226 Z" fill="#475569" opacity="0.74"/>
        <g stroke="#94a3b8" stroke-width="1.8" opacity="0.75">
          <line x1="204" y1="174" x2="204" y2="228"/><line x1="238" y1="174" x2="238" y2="228"/>
          <line x1="272" y1="174" x2="272" y2="228"/><line x1="306" y1="174" x2="306" y2="228"/>
          <line x1="340" y1="174" x2="340" y2="228"/><line x1="372" y1="174" x2="372" y2="228"/>
        </g>
        <!-- Loop 3 (step-ladder right) -->
        <rect x="242" y="238" width="234" height="58" rx="24" fill="#020617" stroke="#cbd5e1" stroke-width="2.6"/>
        <line x1="246" y1="272" x2="472" y2="272" stroke="#f8fafc" stroke-width="2.2"/>
        <path d="M246 272 H472 V290 Q358 300 246 290 Z" fill="#475569" opacity="0.78"/>
        <g stroke="#94a3b8" stroke-width="1.8" opacity="0.75">
          <line x1="278" y1="240" x2="278" y2="294"/><line x1="312" y1="240" x2="312" y2="294"/>
          <line x1="346" y1="240" x2="346" y2="294"/><line x1="380" y1="240" x2="380" y2="294"/>
          <line x1="414" y1="240" x2="414" y2="294"/><line x1="446" y1="240" x2="446" y2="294"/>
        </g>`;
      return wrapPlateSvg(this, body, opts);
    },
  },
];

/* ==========================================================================
   6. Real-Time Pure Web Audio Synthesizer + Clean Teardown
   ========================================================================== */

let audioCtx = null;
let noiseBuffer = null;
let schedTimer = null;
let rafId = null;
let hashHandler = null;
let visHandler = null;
let activeHost = null;
let audioSession = 0;
const activeNodes = new Set();

const dState = {
  subtab: 'murmurs', // 'murmurs' | 'lungs' | 'radiology' | 'ai-case'
  murmurId: HEART_MURMURS[0].id,
  maneuverId: 'baseline',
  lungId: LUNG_SOUNDS[0].id,
  plateId: RADIOLOGY_PLATES[0].id,
  plateFilter: 'all', // 'all' | 'CXR' | 'Head CT' | 'Abdominal X-Ray'
  pinTest: false,
  revealedPins: new Set(),
  activePin: 1,
  speed: 1, // 0.5 | 1
  playing: false,
  ai: {
    modality: 'any',
    focus: '',
    loading: false,
    item: null,
    answered: null,
    recent: [],
    done: 0,
    right: 0,
  },
};

function canUseWebAudio() {
  return typeof window !== 'undefined' && Boolean(window.AudioContext || window.webkitAudioContext);
}

async function ensureAudioCtx() {
  if (!canUseWebAudio()) return null;
  if (!audioCtx || audioCtx.state === 'closed') {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctor();
    noiseBuffer = null;
  }
  const ctx = audioCtx;
  if (ctx.state === 'suspended') {
    try {
      await ctx.resume();
    } catch {
      return null;
    }
  }
  if (!audioCtx || audioCtx !== ctx || ctx.state === 'closed') return null;
  if (!noiseBuffer) {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    // Deterministic seeded LCG white noise for consistent acoustic timbre
    let seed = 0x1a2b3c4d;
    for (let i = 0; i < len; i++) {
      seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
      ch[i] = (seed / 0xffffffff) * 2 - 1;
    }
    noiseBuffer = buf;
  }
  return ctx;
}

function trackNode(node) {
  activeNodes.add(node);
  node.onended = () => {
    activeNodes.delete(node);
    try {
      node.disconnect();
    } catch { /* already disconnected */ }
  };
  return node;
}

function scheduleThump(ctx, t, freq, dur, gainVal) {
  const osc = trackNode(ctx.createOscillator());
  const g = ctx.createGain();
  osc.type = 'triangle';
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(28, freq * 0.52), t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(Math.max(0.01, gainVal), t + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + dur + 0.02);
}

function scheduleClick(ctx, t, freq = 1200, gainVal = 0.24) {
  const osc = trackNode(ctx.createOscillator());
  const g = ctx.createGain();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(freq, t);
  osc.frequency.exponentialRampToValueAtTime(420, t + 0.015);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.linearRampToValueAtTime(gainVal, t + 0.002);
  g.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);
  osc.connect(g).connect(ctx.destination);
  osc.start(t);
  osc.stop(t + 0.022);
}

function scheduleHeartCycle(ctx, t0, murmur, maneuverId, speed) {
  const period = (60 / (murmur.bpm || 72)) / speed;
  const res = applyManeuver(murmur.id, maneuverId);
  const s = murmur.synth;

  // S1 ("lub")
  scheduleThump(ctx, t0 + 0.01, 64, 0.08, (s.s1Gain ?? 0.65) * 0.55);

  // S2 ("dub") — slight physiological split on inspiration
  const s2t = t0 + period * 0.4;
  scheduleThump(ctx, s2t, 102, 0.06, (s.s2Gain ?? 0.58) * 0.48);
  if (maneuverId === 'inspiration') {
    scheduleThump(ctx, s2t + 0.032 / speed, 96, 0.05, (s.s2Gain ?? 0.58) * 0.36);
  }

  // Optional mid-systolic click (MVP) or opening snap (MS)
  if (s.clickAt != null) {
    const clickFrac = Math.max(0.1, Math.min(0.7, s.clickAt + res.delayShift));
    scheduleClick(ctx, t0 + period * clickFrac, murmur.id === 'mitral-stenosis' ? 1050 : 1320, 0.22);
  }

  // Filtered turbulent murmur envelope
  if (noiseBuffer) {
    const mStart = Math.max(0.02, Math.min(0.92, (s.murmurStart ?? 0.08) + res.delayShift));
    const mEnd = Math.max(mStart + 0.08, Math.min(0.97, s.murmurEnd ?? 0.36));
    const startT = t0 + period * mStart;
    const endT = t0 + period * mEnd;
    const dur = Math.max(0.06, endT - startT);
    const peakGain = Math.min(0.68, Math.max(0.04, (s.baseGain ?? 0.36) * res.gainScale));

    const src = trackNode(ctx.createBufferSource());
    src.buffer = noiseBuffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(s.bandFreq || 320, startT);
    filter.Q.setValueAtTime(s.q || 1.5, startT);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, startT);

    if (murmur.shape === 'diamond') {
      g.gain.linearRampToValueAtTime(peakGain, startT + dur * 0.48);
      g.gain.linearRampToValueAtTime(0.0001, endT);
    } else if (murmur.shape === 'holosystolic') {
      g.gain.linearRampToValueAtTime(peakGain * 0.85, startT + 0.02);
      g.gain.setValueAtTime(peakGain * 0.85, Math.max(startT + 0.03, endT - 0.02));
      g.gain.linearRampToValueAtTime(0.0001, endT);
    } else if (murmur.shape === 'click-late') {
      g.gain.linearRampToValueAtTime(peakGain * 0.35, startT + 0.02);
      g.gain.linearRampToValueAtTime(peakGain, Math.max(startT + 0.04, endT - 0.015));
      g.gain.linearRampToValueAtTime(0.0001, endT);
    } else if (murmur.shape === 'decrescendo-diastolic') {
      g.gain.linearRampToValueAtTime(peakGain, startT + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0008, endT);
    } else if (murmur.shape === 'snap-rumble') {
      g.gain.linearRampToValueAtTime(peakGain * 0.78, startT + 0.03);
      g.gain.linearRampToValueAtTime(peakGain * 0.45, startT + dur * 0.72);
      g.gain.linearRampToValueAtTime(peakGain * 0.88, Math.max(startT + 0.05, endT - 0.02));
      g.gain.linearRampToValueAtTime(0.0001, endT);
    } else {
      // continuous machinery peaking around S2
      const s2Offset = Math.max(startT + 0.04, Math.min(endT - 0.04, s2t));
      g.gain.linearRampToValueAtTime(peakGain * 0.42, startT + 0.03);
      g.gain.linearRampToValueAtTime(peakGain, s2Offset);
      g.gain.linearRampToValueAtTime(peakGain * 0.32, endT);
    }

    src.connect(filter).connect(g).connect(ctx.destination);
    src.start(startT);
    src.stop(endT + 0.03);
  }

  return period;
}

function scheduleBreathCycle(ctx, t0, lung, speed) {
  const period = (lung.cycleSec || 3.4) / speed;
  const inspDur = period * 0.48;
  const expStart = t0 + period * 0.52;
  const expDur = period * 0.44;

  const scheduleAirNoise = (start, dur, freq, q, peak, filterType = 'lowpass') => {
    if (!noiseBuffer) return;
    const src = trackNode(ctx.createBufferSource());
    src.buffer = noiseBuffer;
    src.loop = true;
    const flt = ctx.createBiquadFilter();
    flt.type = filterType;
    flt.frequency.setValueAtTime(freq, start);
    if (filterType === 'bandpass') flt.Q.setValueAtTime(q, start);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(peak, start + dur * 0.4);
    g.gain.linearRampToValueAtTime(0.0001, start + dur);
    src.connect(flt).connect(g).connect(ctx.destination);
    src.start(start);
    src.stop(start + dur + 0.04);
  };

  if (lung.synthKind === 'vesicular') {
    scheduleAirNoise(t0, inspDur, 240, 1, 0.24, 'lowpass');
    scheduleAirNoise(expStart, expDur * 0.45, 200, 1, 0.1, 'lowpass');
  } else if (lung.synthKind === 'wheeze') {
    scheduleAirNoise(t0, inspDur * 0.85, 240, 1, 0.14, 'lowpass');
    scheduleAirNoise(expStart, expDur, 420, 2.2, 0.12, 'bandpass');
    // Polyphonic musical expiratory oscillators
    for (const [hz, amp] of [[430, 0.09], [555, 0.065]]) {
      const osc = trackNode(ctx.createOscillator());
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, expStart);
      osc.frequency.linearRampToValueAtTime(hz * 0.94, expStart + expDur);
      g.gain.setValueAtTime(0.0001, expStart);
      g.gain.linearRampToValueAtTime(amp, expStart + expDur * 0.22);
      g.gain.setValueAtTime(amp * 0.9, expStart + expDur * 0.72);
      g.gain.linearRampToValueAtTime(0.0001, expStart + expDur);
      osc.connect(g).connect(ctx.destination);
      osc.start(expStart);
      osc.stop(expStart + expDur + 0.03);
    }
  } else if (lung.synthKind === 'crackles') {
    scheduleAirNoise(t0, inspDur, 250, 1, 0.18, 'lowpass');
    // 8 deterministic late-inspiratory Velcro pops
    const offsets = [0.56, 0.61, 0.66, 0.72, 0.77, 0.83, 0.88, 0.94];
    for (const frac of offsets) {
      const pt = t0 + inspDur * frac;
      if (!noiseBuffer) continue;
      const src = trackNode(ctx.createBufferSource());
      src.buffer = noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1450, pt);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, pt);
      g.gain.linearRampToValueAtTime(0.32, pt + 0.002);
      g.gain.exponentialRampToValueAtTime(0.0001, pt + 0.013);
      src.connect(hp).connect(g).connect(ctx.destination);
      src.start(pt, (frac * 1.1) % 1.2, 0.018);
    }
  } else if (lung.synthKind === 'stridor') {
    scheduleAirNoise(t0, inspDur, 740, 5.0, 0.24, 'bandpass');
    const osc = trackNode(ctx.createOscillator());
    const g = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(720, t0);
    osc.frequency.linearRampToValueAtTime(760, t0 + inspDur * 0.5);
    osc.frequency.linearRampToValueAtTime(690, t0 + inspDur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(0.14, t0 + inspDur * 0.18);
    g.gain.linearRampToValueAtTime(0.0001, t0 + inspDur);
    osc.connect(g).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + inspDur + 0.03);
    scheduleAirNoise(expStart, expDur * 0.6, 220, 1, 0.08, 'lowpass');
  } else {
    // pleural rub: gritty biphasic scratching pulses
    const scratchPhase = (start, dur) => {
      const steps = 6;
      for (let i = 0; i < steps; i++) {
        const pt = start + (dur / steps) * i;
        scheduleAirNoise(pt, (dur / steps) * 0.72, 170 + (i % 2) * 35, 2.2, 0.3, 'bandpass');
      }
    };
    scratchPhase(t0 + 0.08, inspDur * 0.82);
    scratchPhase(expStart + 0.06, expDur * 0.8);
  }

  return period;
}

function stopAudioOnly() {
  audioSession += 1;
  if (schedTimer) {
    clearTimeout(schedTimer);
    schedTimer = null;
  }
  if (rafId && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafId);
    rafId = null;
  }
  for (const node of Array.from(activeNodes)) {
    try {
      node.stop();
    } catch { /* already stopped */ }
    try {
      node.disconnect();
    } catch { /* already disconnected */ }
  }
  activeNodes.clear();
  dState.playing = false;
}

/** Public teardown called on Practice tab switches, hash navigation, visibility hide, or tests. */
export function stopDiagnosticsLab() {
  stopAudioOnly();
  if (audioCtx) {
    const ctx = audioCtx;
    audioCtx = null;
    noiseBuffer = null;
    try {
      if (ctx.state !== 'closed') ctx.close().catch(() => {});
    } catch { /* ignore */ }
  }
  if (hashHandler && typeof window !== 'undefined') {
    window.removeEventListener('hashchange', hashHandler);
    hashHandler = null;
  }
  if (visHandler && typeof document !== 'undefined') {
    document.removeEventListener('visibilitychange', visHandler);
    visHandler = null;
  }
  activeHost = null;
}

async function startAudioLoop(host) {
  stopAudioOnly();
  const session = ++audioSession;
  if (!canUseWebAudio()) {
    toast('Web Audio is not supported in this browser.', 'warning', 3500);
    return;
  }
  const ctx = await ensureAudioCtx();
  if (session !== audioSession || !activeHost) return;
  if (!ctx) {
    toast('Tap Play again to enable audio playback.', 'warning', 3000);
    return;
  }
  dState.playing = true;
  updateWaveAndPlayUi(host);

  const tick = () => {
    if (session !== audioSession || !dState.playing || !activeHost || (typeof document !== 'undefined' && !document.body.contains(activeHost))) {
      if (session === audioSession) stopDiagnosticsLab();
      return;
    }
    const now = ctx.currentTime + 0.03;
    let periodSec = 0.85;
    if (dState.subtab === 'murmurs') {
      const m = HEART_MURMURS.find((x) => x.id === dState.murmurId) || HEART_MURMURS[0];
      periodSec = scheduleHeartCycle(ctx, now, m, dState.maneuverId, dState.speed);
    } else if (dState.subtab === 'lungs') {
      const l = LUNG_SOUNDS.find((x) => x.id === dState.lungId) || LUNG_SOUNDS[0];
      periodSec = scheduleBreathCycle(ctx, now, l, dState.speed);
    } else {
      stopAudioOnly();
      return;
    }
    schedTimer = setTimeout(tick, Math.max(180, Math.round(periodSec * 1000)));
  };

  tick();
}

function updateWaveAndPlayUi(host) {
  if (!host) return;
  const waveWrap = $('[data-dlab-wave]', host);
  if (waveWrap) {
    if (dState.subtab === 'murmurs') {
      const m = HEART_MURMURS.find((x) => x.id === dState.murmurId) || HEART_MURMURS[0];
      waveWrap.innerHTML = renderPhonocardiogramSvg({ murmur: m, maneuverId: dState.maneuverId, speed: dState.speed, playing: dState.playing });
    } else if (dState.subtab === 'lungs') {
      const l = LUNG_SOUNDS.find((x) => x.id === dState.lungId) || LUNG_SOUNDS[0];
      waveWrap.innerHTML = renderBreathWaveSvg({ lung: l, speed: dState.speed, playing: dState.playing });
    }
  }
  const playBtn = $('[data-dlab-play]', host);
  if (playBtn) {
    playBtn.innerHTML = dState.playing
      ? '<i class="bi bi-stop-fill"></i><span>Stop sound</span>'
      : '<i class="bi bi-volume-up-fill"></i><span>Play live sound</span>';
    playBtn.setAttribute('aria-pressed', String(dState.playing));
    playBtn.classList.toggle('btn-danger', dState.playing);
    playBtn.classList.toggle('btn-primary', !dState.playing);
  }
}

/* ==========================================================================
   7. Lazy Fallbacks for Chat & Evidence Recording
   ========================================================================== */

async function askInChat(promptText, onAskAi) {
  const clean = String(promptText || '').trim();
  if (!clean) return;
  stopDiagnosticsLab();
  if (typeof onAskAi === 'function') {
    onAskAi(clean);
    return;
  }
  const { composeAndSend } = await import('./chat.js');
  composeAndSend(clean);
}

async function emitEvidence(topic, detail, onRecordEvidence) {
  try {
    if (typeof onRecordEvidence === 'function') {
      await onRecordEvidence(topic, detail);
      return;
    }
    const { recordEvidence } = await import('./knowledge-store.js');
    await recordEvidence(topic, detail);
  } catch { /* optional offline evidence */ }
}

/* ==========================================================================
   8. Live AI Diagnostic Case Fetcher
   ========================================================================== */

const AI_MODALITIES = [
  { id: 'any', label: 'Any Modality' },
  { id: 'cxr', label: 'Chest X-Ray' },
  { id: 'head-ct', label: 'Head CT' },
  { id: 'abdo-xr', label: 'Abdominal X-Ray' },
  { id: 'murmur', label: 'Heart Murmur' },
  { id: 'lung', label: 'Lung Sound' },
];

const MODALITY_BADGE = {
  cxr: 'Chest X-Ray (CXR)',
  'head-ct': 'Head CT',
  'abdo-xr': 'Abdominal X-Ray',
  murmur: 'Heart Murmur',
  lung: 'Lung Sound',
};

async function fetchAiDiagnosticCase(host, opts) {
  if (dState.ai.loading) return;
  dState.ai.loading = true;
  dState.ai.answered = null;
  renderDiagnosticsLab(host, opts);

  try {
    const raw = await generateJson(
      'diagnostics',
      {
        modality: dState.ai.modality,
        focus: dState.ai.focus,
        exam: state.settings?.exam || 'step1',
        avoid: dState.ai.recent,
      },
      { accessCode: state.settings?.accessCode },
    );
    const clean = validateDiagnosticsCase(raw);
    if (!clean) throw new Error('The generated diagnostic case was incomplete. Tap again for a fresh case.');
    dState.ai.item = clean;
  } catch (err) {
    toast(err?.message || 'Could not generate a diagnostic case right now.', 'warning', 5000);
  } finally {
    dState.ai.loading = false;
    if (activeHost === host) renderDiagnosticsLab(host, opts);
  }
}

/* ==========================================================================
   9. Studio Sub-Tab Templates
   ========================================================================== */

function renderMurmursPane() {
  const m = HEART_MURMURS.find((x) => x.id === dState.murmurId) || HEART_MURMURS[0];
  const res = applyManeuver(m.id, dState.maneuverId);
  const toneClass = res.dir === 'up' ? 'is-up' : res.dir === 'down' ? 'is-down' : 'is-same';

  return `
    <div class="dlab-selector-grid" role="list" aria-label="Heart murmurs">
      ${HEART_MURMURS.map((item) => `
        <button type="button" class="dlab-item-card${item.id === m.id ? ' active' : ''}" data-dlab-murmur="${escapeHtml(item.id)}" aria-pressed="${item.id === m.id}">
          <span class="dlab-item-head">
            <b>${escapeHtml(item.shortName)}</b>
            <span class="dlab-phase-tag dlab-phase-${escapeHtml(item.phase)}">${escapeHtml(item.phase)}</span>
          </span>
          <small>${escapeHtml(item.location)}</small>
        </button>`).join('')}
    </div>

    <section class="dlab-stage-card">
      <div class="dlab-stage-top">
        <div>
          <h4 class="dlab-stage-title">${escapeHtml(m.name)}</h4>
          <p class="dlab-stage-sub">${escapeHtml(m.timing)} · <strong>${escapeHtml(m.location)}</strong>${m.radiation ? ` · Radiates: ${escapeHtml(m.radiation)}` : ''}</p>
        </div>
        <div class="dlab-audio-bar">
          <div class="dlab-speed-group" role="group" aria-label="Playback speed">
            ${[0.5, 1].map((sp) => `
              <button type="button" class="dlab-speed-btn${dState.speed === sp ? ' active' : ''}" data-dlab-speed="${sp}" aria-pressed="${dState.speed === sp}">${sp === 0.5 ? '0.5× Slow' : '1× Normal'}</button>`).join('')}
          </div>
          <button type="button" class="btn btn-sm ${dState.playing ? 'btn-danger' : 'btn-primary'} dlab-play-btn" data-dlab-play aria-pressed="${dState.playing}">
            <i class="bi ${dState.playing ? 'bi-stop-fill' : 'bi-volume-up-fill'}"></i><span>${dState.playing ? 'Stop sound' : 'Play live sound'}</span>
          </button>
        </div>
      </div>

      <div class="dlab-wave-wrap" data-dlab-wave>
        ${renderPhonocardiogramSvg({ murmur: m, maneuverId: dState.maneuverId, speed: dState.speed, playing: dState.playing })}
      </div>

      <!-- Bedside Maneuver Simulator -->
      <div class="dlab-maneuver-box">
        <div class="dlab-maneuver-head">
          <span><i class="bi bi-sliders2"></i> Bedside Maneuver Simulator (Modulates Live Sound &amp; Waveform!)</span>
        </div>
        <div class="dlab-maneuver-pills" role="group" aria-label="Bedside maneuvers">
          <button type="button" class="dlab-maneuver-btn${dState.maneuverId === 'baseline' ? ' active' : ''}" data-dlab-maneuver="baseline" aria-pressed="${dState.maneuverId === 'baseline'}">
            <i class="bi bi-heart-pulse"></i><span>Baseline</span>
          </button>
          ${BEDSIDE_MANEUVERS.map((mv) => `
            <button type="button" class="dlab-maneuver-btn${dState.maneuverId === mv.id ? ' active' : ''}" data-dlab-maneuver="${escapeHtml(mv.id)}" aria-pressed="${dState.maneuverId === mv.id}">
              <i class="bi ${escapeHtml(mv.icon)}"></i><span>${escapeHtml(mv.shortLabel)}</span>
            </button>`).join('')}
        </div>
        <div class="dlab-maneuver-result ${toneClass}">
          <div class="dlab-maneuver-verdict">
            <strong>${escapeHtml(res.maneuver ? res.maneuver.label : 'Baseline')}</strong>
            <span class="dlab-effect-pill ${toneClass}">${escapeHtml(res.label)}</span>
          </div>
          <p class="dlab-maneuver-why">${escapeHtml(res.why)}${res.maneuver ? ` (${escapeHtml(res.maneuver.hemodynamics)})` : ''}</p>
        </div>
      </div>
    </section>

    <section class="dlab-teach-grid">
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-lightbulb-fill"></i> Plain-English Mental Picture</div>
        <p>${escapeHtml(m.plainEnglish)}</p>
      </article>
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-ear-fill"></i> Bedside Cue &amp; Exam Trap</div>
        <p><strong>Cue:</strong> ${escapeHtml(m.cue)}</p>
        <p class="dlab-trap-note"><strong>Trap:</strong> ${escapeHtml(m.trap)}</p>
      </article>
    </section>

    <div class="dlab-chat-cta">
      <button type="button" class="btn btn-primary btn-sm" data-dlab-ask="${escapeHtml(m.askPrompt)}">
        <i class="bi bi-stars me-1"></i>Generate Live Interactive Visual for ${escapeHtml(m.shortName)} in Chat
      </button>
    </div>`;
}

function renderLungsPane() {
  const l = LUNG_SOUNDS.find((x) => x.id === dState.lungId) || LUNG_SOUNDS[0];

  return `
    <div class="dlab-selector-grid" role="list" aria-label="Lung sounds">
      ${LUNG_SOUNDS.map((item) => `
        <button type="button" class="dlab-item-card${item.id === l.id ? ' active' : ''}" data-dlab-lung="${escapeHtml(item.id)}" aria-pressed="${item.id === l.id}">
          <span class="dlab-item-head">
            <b>${escapeHtml(item.shortName)}</b>
            <span class="dlab-phase-tag dlab-phase-${escapeHtml(item.phase)}">${escapeHtml(item.phase)}</span>
          </span>
          <small>${escapeHtml(item.quality)}</small>
        </button>`).join('')}
    </div>

    <section class="dlab-stage-card">
      <div class="dlab-stage-top">
        <div>
          <h4 class="dlab-stage-title">${escapeHtml(l.name)}</h4>
          <p class="dlab-stage-sub">${escapeHtml(l.quality)} · Dominant phase: <strong>${escapeHtml(l.phase)}</strong></p>
        </div>
        <div class="dlab-audio-bar">
          <div class="dlab-speed-group" role="group" aria-label="Playback speed">
            ${[0.5, 1].map((sp) => `
              <button type="button" class="dlab-speed-btn${dState.speed === sp ? ' active' : ''}" data-dlab-speed="${sp}" aria-pressed="${dState.speed === sp}">${sp === 0.5 ? '0.5× Slow' : '1× Normal'}</button>`).join('')}
          </div>
          <button type="button" class="btn btn-sm ${dState.playing ? 'btn-danger' : 'btn-primary'} dlab-play-btn" data-dlab-play aria-pressed="${dState.playing}">
            <i class="bi ${dState.playing ? 'bi-stop-fill' : 'bi-volume-up-fill'}"></i><span>${dState.playing ? 'Stop sound' : 'Play live sound'}</span>
          </button>
        </div>
      </div>

      <div class="dlab-wave-wrap" data-dlab-wave>
        ${renderBreathWaveSvg({ lung: l, speed: dState.speed, playing: dState.playing })}
      </div>
    </section>

    <section class="dlab-teach-grid">
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-lightbulb-fill"></i> Plain-English &amp; Mechanism</div>
        <p>${escapeHtml(l.plainEnglish)}</p>
        <p class="dlab-mech-note"><strong>Mechanism:</strong> ${escapeHtml(l.mechanism)}</p>
      </article>
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-clipboard2-pulse"></i> Classic Causes &amp; Exam Trap</div>
        <ul class="dlab-causes-list">
          ${l.classicCauses.map((c) => `<li>${escapeHtml(c)}</li>`).join('')}
        </ul>
        <p class="dlab-trap-note"><strong>Trap:</strong> ${escapeHtml(l.trap)}</p>
      </article>
    </section>

    <div class="dlab-chat-cta">
      <button type="button" class="btn btn-primary btn-sm" data-dlab-ask="${escapeHtml(l.askPrompt)}">
        <i class="bi bi-stars me-1"></i>Generate Live Interactive Visual for ${escapeHtml(l.shortName)} in Chat
      </button>
    </div>`;
}

function renderRadiologyPane() {
  const filters = ['all', 'CXR', 'Head CT', 'Abdominal X-Ray'];
  const visiblePlates = dState.plateFilter === 'all'
    ? RADIOLOGY_PLATES
    : RADIOLOGY_PLATES.filter((p) => p.modality === dState.plateFilter);
  const plate = visiblePlates.find((p) => p.id === dState.plateId) || visiblePlates[0] || RADIOLOGY_PLATES[0];
  if (plate.id !== dState.plateId) {
    dState.plateId = plate.id;
    dState.revealedPins = new Set();
    dState.activePin = 1;
  }

  const totalPins = plate.landmarks.length;
  const revealedCount = plate.landmarks.filter((lm) => dState.revealedPins.has(lm.n)).length;
  const activeLm = plate.landmarks.find((lm) => lm.n === dState.activePin) || plate.landmarks[0];
  const activeRevealed = !dState.pinTest || dState.revealedPins.has(activeLm.n);

  return `
    <div class="dlab-filter-row" role="group" aria-label="Filter radiology modality">
      ${filters.map((f) => `
        <button type="button" class="dlab-filter-pill${dState.plateFilter === f ? ' active' : ''}" data-dlab-rfilter="${escapeHtml(f)}" aria-pressed="${dState.plateFilter === f}">
          ${f === 'all' ? `All Plates (${RADIOLOGY_PLATES.length})` : escapeHtml(f)}
        </button>`).join('')}
    </div>

    <div class="dlab-selector-grid" role="list" aria-label="Radiology landmark plates">
      ${visiblePlates.map((p) => `
        <button type="button" class="dlab-item-card${p.id === plate.id ? ' active' : ''}" data-dlab-plate="${escapeHtml(p.id)}" aria-pressed="${p.id === plate.id}">
          <span class="dlab-item-head">
            <b>${escapeHtml(p.shortTitle)}</b>
            <span class="dlab-phase-tag dlab-phase-rad">${escapeHtml(p.modality)}</span>
          </span>
          <small>${escapeHtml(p.system)}</small>
        </button>`).join('')}
    </div>

    <section class="dlab-stage-card">
      <div class="dlab-stage-top">
        <div>
          <h4 class="dlab-stage-title">${escapeHtml(plate.title)}</h4>
          <p class="dlab-stage-sub">${escapeHtml(plate.clinicalCue)}</p>
        </div>
        <div class="dlab-pin-actions">
          <button type="button" class="btn btn-sm ${dState.pinTest ? 'btn-primary' : 'btn-outline-secondary'}" data-dlab-pintest aria-pressed="${dState.pinTest}">
            <i class="bi bi-pin-map-fill"></i><span>${dState.pinTest ? 'Pin Test: ON' : 'Pin Test Mode'}</span>
          </button>
        </div>
      </div>

      ${dState.pinTest ? `
        <div class="dlab-pintest-hud">
          <span class="dlab-pintest-score"><strong>${revealedCount}/${totalPins}</strong> landmarks identified — tap numbered pins on the film to test yourself!</span>
          <div class="dlab-pintest-btns">
            <button type="button" class="btn btn-outline-secondary btn-sm" data-dlab-reveal-all>Reveal all</button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-dlab-hide-all>Hide again</button>
          </div>
        </div>` : ''}

      <div class="dlab-rad-stage" data-dlab-rad-stage>
        ${plate.renderSvg({ pinTest: dState.pinTest, revealedSet: dState.revealedPins, activePin: dState.activePin })}
      </div>

      <!-- Active Pin Pearl Box -->
      <div class="dlab-pearl-box">
        <div class="dlab-pearl-head">
          <span class="dlab-pin-badge">#${activeLm.n}</span>
          <strong>${escapeHtml(activeRevealed ? activeLm.label : 'Hidden Landmark — Tap the pin on the film to reveal')}</strong>
        </div>
        <p>${escapeHtml(activeRevealed ? activeLm.pearl : 'Try naming what this numbered pin points to BEFORE tapping it to reveal the USMLE pearl!')}</p>
        <div class="dlab-pin-pills" role="group" aria-label="Select landmark pin">
          ${plate.landmarks.map((lm) => `
            <button type="button" class="dlab-pin-chip${lm.n === activeLm.n ? ' active' : ''}" data-dlab-pin="${lm.n}">
              #${lm.n}${!dState.pinTest || dState.revealedPins.has(lm.n) ? ` · ${escapeHtml(lm.label)}` : ' · ?'}
            </button>`).join('')}
        </div>
      </div>
    </section>

    <section class="dlab-teach-grid">
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-lightbulb-fill"></i> Plain-English Reading</div>
        <p>${escapeHtml(plate.plainEnglish)}</p>
      </article>
      <article class="dlab-teach-card">
        <div class="dlab-kicker"><i class="bi bi-eye-fill"></i> Summary &amp; Look-Alike</div>
        <p><strong>Key findings:</strong> ${escapeHtml(plate.findingSummary)}</p>
        <p class="dlab-trap-note"><strong>Look-alike:</strong> ${escapeHtml(plate.lookalike)}</p>
      </article>
    </section>

    <div class="dlab-chat-cta">
      <button type="button" class="btn btn-primary btn-sm" data-dlab-ask="${escapeHtml(plate.askPrompt)}">
        <i class="bi bi-stars me-1"></i>Generate Live Interactive Visual for ${escapeHtml(plate.shortTitle)} in Chat
      </button>
    </div>`;
}

function renderAiCasePane() {
  const ai = dState.ai;
  const it = ai.item;
  const answered = ai.answered != null;
  const isCorrect = answered && it && ai.answered === it.correct;
  const letters = ['A', 'B', 'C', 'D', 'E'];

  const visibleLandmarks = it
    ? (answered ? it.landmarks : it.landmarks.filter((l) => l.guided))
    : [];

  return `
    <section class="dlab-ai-bar">
      <div class="dlab-filter-row" role="group" aria-label="AI diagnostic modality">
        ${AI_MODALITIES.map((m) => `
          <button type="button" class="dlab-filter-pill${ai.modality === m.id ? ' active' : ''}" data-dlab-aimod="${escapeHtml(m.id)}" aria-pressed="${ai.modality === m.id}">
            ${escapeHtml(m.label)}
          </button>`).join('')}
      </div>
      <div class="dlab-ai-input-row">
        <input type="text" class="form-control form-control-sm" data-dlab-aifocus value="${escapeHtml(ai.focus)}" placeholder="Any finding, murmur, or sound (e.g., Mitral stenosis, Subdural hematoma, Tension PTX, Stridor)…" aria-label="Focus topic for AI diagnostic case">
        <button type="button" class="btn btn-primary btn-sm" data-dlab-aigo ${ai.loading ? 'disabled' : ''}>
          <i class="bi bi-stars me-1"></i>${ai.loading ? 'Generating…' : 'New AI Diagnostic Case'}
        </button>
      </div>
      ${ai.done > 0 ? `<div class="dlab-ai-stats">Session score: <strong>${ai.right}/${ai.done}</strong></div>` : ''}
    </section>

    ${ai.loading ? skeleton('strip', 'Writing a board-style imaging / auscultation diagnostic case…') : ''}

    ${!ai.loading && !it ? `
      <div class="dlab-empty-card">
        <i class="bi bi-soundwave"></i>
        <h4>On-Demand AI Diagnostic Case Generator</h4>
        <p>Pick a modality (Chest X-Ray, Head CT, Abdominal X-Ray, Heart Murmur, or Lung Sound) or type ANY specific finding above to generate a fresh USMLE diagnostic case with guided landmarks, maneuver predictions, and plain-English pathophysiology.</p>
      </div>` : ''}

    ${!ai.loading && it ? `
      <section class="dlab-case-card">
        <div class="dlab-case-head">
          <span class="dlab-phase-tag dlab-phase-rad">${escapeHtml(MODALITY_BADGE[it.modality] || it.modality.toUpperCase())}</span>
          <h4>${escapeHtml(it.title)}</h4>
        </div>

        ${it.vignette ? `<p class="dlab-case-vignette">${escapeHtml(it.vignette)}</p>` : ''}
        ${it.findingCue ? `
          <div class="dlab-finding-cue">
            <div class="dlab-kicker"><i class="bi bi-search-heart"></i> Objective Film / Stethoscope Finding</div>
            <p>${escapeHtml(it.findingCue)}</p>
          </div>` : ''}

        ${visibleLandmarks.length ? `
          <div class="dlab-landmarks-list">
            <div class="dlab-kicker"><i class="bi bi-pin-angle-fill"></i> ${answered ? 'Diagnostic Landmarks &amp; Acoustic Features' : 'Guided Clues (Pre-Answer)'}</div>
            <ul>
              ${visibleLandmarks.map((l) => `<li><strong>${escapeHtml(l.name)}:</strong> ${escapeHtml(l.detail)}</li>`).join('')}
            </ul>
          </div>` : ''}

        <p class="dlab-case-q"><strong>${escapeHtml(it.question)}</strong></p>

        <div class="dlab-choices" role="group" aria-label="Answer choices">
          ${it.choices.map((ch, idx) => {
            let cls = 'dlab-choice-btn';
            if (answered) {
              if (idx === it.correct) cls += ' is-correct';
              else if (idx === ai.answered) cls += ' is-wrong';
            }
            return `
              <button type="button" class="${cls}" data-dlab-aichoice="${idx}" ${answered ? 'disabled' : ''}>
                <span class="dlab-choice-let">${letters[idx] || idx + 1}</span>
                <span>${escapeHtml(ch)}</span>
              </button>`;
          }).join('')}
        </div>

        ${answered ? `
          <div class="dlab-verdict ${isCorrect ? 'is-correct' : 'is-wrong'}">
            <strong>${isCorrect ? 'Correct!' : 'Not quite.'}</strong> Answer: <span>${escapeHtml(it.answer)}</span>
          </div>

          ${it.maneuvers.length ? `
            <div class="dlab-maneuver-table-wrap">
              <div class="dlab-kicker"><i class="bi bi-sliders2"></i> Bedside Maneuver Predictions</div>
              <table class="dlab-maneuver-table">
                <thead><tr><th>Maneuver</th><th>Effect</th><th>Why</th></tr></thead>
                <tbody>
                  ${it.maneuvers.map((mv) => `<tr><td><strong>${escapeHtml(mv.maneuver)}</strong></td><td>${escapeHtml(mv.effect)}</td><td>${escapeHtml(mv.why)}</td></tr>`).join('')}
                </tbody>
              </table>
            </div>` : ''}

          <div class="dlab-teach-grid">
            ${it.plainEnglish ? `<article class="dlab-teach-card"><div class="dlab-kicker"><i class="bi bi-lightbulb-fill"></i> Plain-English Intuition</div><p>${escapeHtml(it.plainEnglish)}</p></article>` : ''}
            ${it.mechanism ? `<article class="dlab-teach-card"><div class="dlab-kicker"><i class="bi bi-diagram-3-fill"></i> Pathophysiology</div><p>${escapeHtml(it.mechanism)}</p></article>` : ''}
            ${it.lookalike ? `<article class="dlab-teach-card"><div class="dlab-kicker"><i class="bi bi-arrow-left-right"></i> #1 Look-Alike Discriminator</div><p>${escapeHtml(it.lookalike)}</p></article>` : ''}
            ${it.management ? `<article class="dlab-teach-card"><div class="dlab-kicker"><i class="bi bi-bandaid-fill"></i> Management</div><p>${escapeHtml(it.management)}</p></article>` : ''}
          </div>
          ${it.highYield ? `<div class="dlab-hy-banner"><i class="bi bi-mortarboard-fill"></i> <strong>High-Yield Takeaway:</strong> ${escapeHtml(it.highYield)}</div>` : ''}

          <div class="dlab-chat-cta">
            <button type="button" class="btn btn-primary btn-sm" data-dlab-ask="${escapeHtml(`Teach me "${it.answer}" (${MODALITY_BADGE[it.modality] || it.modality}) from absolute zero in plain English first, with a live interactive multi-mode SVG diagram comparing normal vs pathology and showing key landmarks or bedside maneuvers.`)}">
              <i class="bi bi-stars me-1"></i>Generate Live Interactive Visual in Chat
            </button>
            <button type="button" class="btn btn-outline-secondary btn-sm" data-dlab-ainext>
              <i class="bi bi-arrow-right-circle me-1"></i>Next Diagnostic Case
            </button>
          </div>` : ''}
      </section>` : ''}
  `;
}

/* ==========================================================================
   10. Main Renderer & Event Wiring
   ========================================================================== */

const SUBTABS = [
  ['murmurs', 'bi-heart-pulse', 'Heart Murmurs (8)'],
  ['lungs', 'bi-lungs', 'Lung Sounds (5)'],
  ['radiology', 'bi-aspect-ratio', 'Radiology Plates (8)'],
  ['ai-case', 'bi-stars', 'AI Diagnostic Case'],
];

function applyDeepLink(opts = {}) {
  if (opts.subtab && SUBTABS.some(([k]) => k === opts.subtab)) {
    dState.subtab = opts.subtab;
  }
  if (opts.item) {
    const id = String(opts.item);
    if (HEART_MURMURS.some((m) => m.id === id)) {
      dState.subtab = 'murmurs';
      dState.murmurId = id;
    } else if (LUNG_SOUNDS.some((l) => l.id === id)) {
      dState.subtab = 'lungs';
      dState.lungId = id;
    } else if (RADIOLOGY_PLATES.some((p) => p.id === id)) {
      dState.subtab = 'radiology';
      dState.plateFilter = 'all';
      dState.plateId = id;
      dState.revealedPins = new Set();
      dState.activePin = 1;
    }
  }
}

export function renderDiagnosticsLab(host, opts = {}) {
  if (!host) return;
  const isNewMount = activeHost !== host;
  if (isNewMount) {
    stopDiagnosticsLab();
    applyDeepLink(opts);
  }
  activeHost = host;

  if (typeof window !== 'undefined' && !hashHandler) {
    hashHandler = () => {
      if (!location.hash.startsWith('#/practice')) stopDiagnosticsLab();
    };
    window.addEventListener('hashchange', hashHandler);
  }
  if (typeof document !== 'undefined' && !visHandler) {
    visHandler = () => {
      if (document.visibilityState === 'hidden') {
        stopAudioOnly();
        if (activeHost) updateWaveAndPlayUi(activeHost);
      }
    };
    document.addEventListener('visibilitychange', visHandler);
  }

  let bodyHtml = '';
  if (dState.subtab === 'murmurs') bodyHtml = renderMurmursPane();
  else if (dState.subtab === 'lungs') bodyHtml = renderLungsPane();
  else if (dState.subtab === 'radiology') bodyHtml = renderRadiologyPane();
  else bodyHtml = renderAiCasePane();

  host.innerHTML = `
    <div class="dlab-shell">
      <div class="dlab-hero">
        <div>
          <span class="dlab-eyebrow"><i class="bi bi-soundwave"></i> Offline Acoustic Synthesizer &amp; On-Demand Diagnostics</span>
          <h3 class="dlab-title">Imaging &amp; Bedside Auscultation Studio</h3>
          <p class="dlab-tagline">Listen to real-time synthesized heart murmurs with live bedside maneuvers, drill lung sounds, test yourself on interactive radiology landmark plates, or generate any USMLE diagnostic case on demand.</p>
        </div>
      </div>

      <div class="dlab-subtabs" role="tablist" aria-label="Diagnostics studio sections">
        ${SUBTABS.map(([key, icon, label]) => `
          <button type="button" class="dlab-subtab${dState.subtab === key ? ' active' : ''}" data-dlab-subtab="${key}" role="tab" aria-selected="${dState.subtab === key}">
            <i class="bi ${icon}"></i><span>${escapeHtml(label)}</span>
          </button>`).join('')}
      </div>

      <div class="dlab-body">
        ${bodyHtml}
      </div>
    </div>`;

  // Wire sub-tabs (stop audio immediately on sub-tab switch!)
  $$('[data-dlab-subtab]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.dlabSubtab;
      if (next === dState.subtab) return;
      stopAudioOnly();
      dState.subtab = next;
      renderDiagnosticsLab(host, opts);
    });
  });

  // Wire murmur cards
  $$('[data-dlab-murmur]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const wasPlaying = dState.playing;
      stopAudioOnly();
      dState.murmurId = btn.dataset.dlabMurmur;
      renderDiagnosticsLab(host, opts);
      if (wasPlaying) startAudioLoop(host);
    });
  });

  // Wire bedside maneuvers
  $$('[data-dlab-maneuver]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const wasPlaying = dState.playing;
      stopAudioOnly();
      dState.maneuverId = btn.dataset.dlabManeuver;
      renderDiagnosticsLab(host, opts);
      if (wasPlaying) startAudioLoop(host);
    });
  });

  // Wire lung sound cards
  $$('[data-dlab-lung]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const wasPlaying = dState.playing;
      stopAudioOnly();
      dState.lungId = btn.dataset.dlabLung;
      renderDiagnosticsLab(host, opts);
      if (wasPlaying) startAudioLoop(host);
    });
  });

  // Wire speed buttons (0.5x / 1x)
  $$('[data-dlab-speed]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = Number(btn.dataset.dlabSpeed);
      if (!Number.isFinite(next) || next <= 0) return;
      const wasPlaying = dState.playing;
      stopAudioOnly();
      dState.speed = next;
      renderDiagnosticsLab(host, opts);
      if (wasPlaying) startAudioLoop(host);
    });
  });

  // Wire Play / Stop button
  $('[data-dlab-play]', host)?.addEventListener('click', () => {
    if (dState.playing) {
      stopAudioOnly();
      updateWaveAndPlayUi(host);
    } else {
      startAudioLoop(host);
    }
  });

  // Wire Radiology modality filters & plate selector
  $$('[data-dlab-rfilter]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      dState.plateFilter = btn.dataset.dlabRfilter;
      renderDiagnosticsLab(host, opts);
    });
  });

  $$('[data-dlab-plate]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      dState.plateId = btn.dataset.dlabPlate;
      dState.revealedPins = new Set();
      dState.activePin = 1;
      renderDiagnosticsLab(host, opts);
    });
  });

  $('[data-dlab-pintest]', host)?.addEventListener('click', () => {
    dState.pinTest = !dState.pinTest;
    dState.revealedPins = new Set();
    renderDiagnosticsLab(host, opts);
  });

  $('[data-dlab-reveal-all]', host)?.addEventListener('click', () => {
    const plate = RADIOLOGY_PLATES.find((p) => p.id === dState.plateId) || RADIOLOGY_PLATES[0];
    dState.revealedPins = new Set(plate.landmarks.map((l) => l.n));
    renderDiagnosticsLab(host, opts);
  });

  $('[data-dlab-hide-all]', host)?.addEventListener('click', () => {
    dState.revealedPins = new Set();
    renderDiagnosticsLab(host, opts);
  });

  // Wire clickable pins on BOTH the SVG and the pin chips below
  $$('[data-dlab-pin]', host).forEach((el) => {
    const activatePin = () => {
      const n = Number(el.dataset.dlabPin);
      if (!Number.isFinite(n)) return;
      dState.activePin = n;
      if (dState.pinTest) dState.revealedPins.add(n);
      renderDiagnosticsLab(host, opts);
    };
    el.addEventListener('click', activatePin);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        activatePin();
      }
    });
  });

  // Wire AI Diagnostic Case controls
  $$('[data-dlab-aimod]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      dState.ai.modality = btn.dataset.dlabAimod;
      renderDiagnosticsLab(host, opts);
    });
  });

  const focusInput = $('[data-dlab-aifocus]', host);
  const launchAi = () => {
    if (focusInput) dState.ai.focus = focusInput.value.trim();
    fetchAiDiagnosticCase(host, opts);
  };
  $('[data-dlab-aigo]', host)?.addEventListener('click', launchAi);
  $('[data-dlab-ainext]', host)?.addEventListener('click', launchAi);
  focusInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      launchAi();
    }
  });

  $$('[data-dlab-aichoice]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!dState.ai.item || dState.ai.answered != null) return;
      const choiceIdx = Number(btn.dataset.dlabAichoice);
      dState.ai.answered = choiceIdx;
      dState.ai.done += 1;
      const ok = choiceIdx === dState.ai.item.correct;
      if (ok) dState.ai.right += 1;
      dState.ai.recent = [...dState.ai.recent, dState.ai.item.answer].slice(-20);
      emitEvidence('Imaging & Auscultation', { kind: 'question', correct: ok, confidence: 'unsure' }, opts.onRecordEvidence);
      renderDiagnosticsLab(host, opts);
    });
  });

  // Wire 1-tap "Generate Live Interactive Visual in Chat" buttons
  $$('[data-dlab-ask]', host).forEach((btn) => {
    btn.addEventListener('click', () => {
      askInChat(btn.dataset.dlabAsk, opts.onAskAi);
    });
  });
}
