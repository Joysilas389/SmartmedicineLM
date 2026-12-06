/*
 * The public home page, shown to visitors who are not signed in. Sign in / Create account
 * open the sign-in card as a pop-up over it (account.js). Content: the problem (hyper-dense
 * USMLE material), how SmartMedicineLM teaches, what is inside, honest early-stage note,
 * real reviews only, support, and "add to home screen".
 */
import { mountMonitor } from './monitor.js';
import { mountReviews } from './review-carousel.js';
import { refreshInstallButtons } from './install.js';
import { shareButtonsHtml, initShare, wireShare } from './social-share.js';
import { USMLE_SUBJECTS, CLINICAL_SUBJECTS } from './subjects.js';
import { renderStrip, annotateStrip } from './ecg-gen.js';
import { stripSvg } from './ecg-draw.js';
import { escapeHtml } from './ui.js';

const DEMO_Q = 'A 24-year-old with type 1 diabetes has polyuria, fruity breath and deep, rapid breathing. Why is she breathing like that?';
const DEMO_A = [
  ['h', 'Start from the basics'],
  ['p', 'No insulin → cells cannot take up glucose → the liver burns fat → <b>ketoacids</b> pile up in the blood.'],
  ['p', 'Acid lowers bicarbonate → <b>metabolic acidosis</b>.'],
  ['p', 'The brainstem answers by blowing off CO₂: deep, rapid <b>Kussmaul breathing</b> is respiratory compensation.'],
  ['k', 'Exam hook: DKA = high anion gap metabolic acidosis with appropriate respiratory compensation.'],
];

/* Five "why" questions for the curtain showcase: question first, then the curtains part on a
   first-principles answer. Kept short, accurate and in plain words. */
export const CURTAIN_QA = [
  {
    tag: 'Renal',
    q: 'Why do people with nephrotic syndrome get swollen ankles?',
    a: 'Albumin leaks out through damaged kidney filters.',
    why: ['Albumin is the protein that holds water inside blood vessels', 'Less albumin → that pull (oncotic pressure) falls', 'Fluid seeps into the tissues → oedema'],
  },
  {
    tag: 'Pharmacology',
    q: 'Why do loop diuretics lower potassium?',
    a: 'More sodium reaches the collecting duct, and it is swapped for potassium there.',
    why: ['Blocking sodium uptake in the loop sends extra sodium downstream', 'The collecting duct reabsorbs it through sodium channels (helped by aldosterone)', 'Potassium is pushed out into the urine in exchange'],
  },
  {
    tag: 'Physiology',
    q: 'Why is carbon monoxide deadly when the arterial PO₂ is normal?',
    a: 'PO₂ measures oxygen dissolved in plasma, not oxygen carried by haemoglobin.',
    why: ['CO grips haemoglobin over 200 times more tightly than oxygen', 'Less haemoglobin is free to carry oxygen', 'What is carried is released less easily (left shift) → tissues starve'],
  },
  {
    tag: 'Cardiology',
    q: 'Why does atrial fibrillation cause strokes?',
    a: 'Quivering atria let blood sit still long enough to clot.',
    why: ['The atria quiver instead of squeezing', 'Blood pools, especially in the left atrial appendage', 'A clot forms, breaks off and travels to the brain'],
  },
  {
    tag: 'Biochemistry',
    q: 'Why does vitamin B12 deficiency damage nerves, but folate deficiency does not?',
    a: 'B12 runs a second enzyme that folate has nothing to do with.',
    why: ['Both are needed to make DNA → both cause large red cells', 'B12 alone helps methylmalonyl-CoA mutase', 'Without it, methylmalonic acid builds up and myelin is damaged (subacute combined degeneration)'],
  },
];

/* Dense → clear: the same facts, first as a review book crams them, then as SmartMedicineLM teaches them. */
export const DENSE = 'SIADH: ↑ADH (ectopic SCLC, CNS dz, drugs: SSRIs, carbamazepine, cyclophosphamide) → ↑H₂O reabs (V2, AQP2) → euvolemic hypoNa⁺, ↓Sosm, Uosm >100, UNa⁺ >40; Tx: fluid restrict, NaCl, demeclocycline/vaptans; rapid Na⁺ correction → ODS.';
export const CLEAR = [
  ['bi-droplet-half', 'ADH is the "save water" hormone: it tells the kidney to hold on to water.'],
  ['bi-exclamation-diamond', 'In SIADH, too much ADH is released: often by a small-cell lung cancer, a brain problem or a drug.'],
  ['bi-arrow-down-circle', 'The kidney keeps taking water back, so the blood gets diluted: sodium falls (hyponatraemia).'],
  ['bi-cup-straw', 'The urine stays concentrated, because the kidney is still holding water back.'],
  ['bi-shield-exclamation', 'Treat by limiting water. Raise sodium slowly, or the brain\'s myelin can be damaged (osmotic demyelination).'],
];
/* Flip cards: tap to test yourself (active recall in miniature). */
export const FLIPS = [
  { q: 'Why do ACE inhibitors cause a dry cough?', a: 'ACE also breaks down bradykinin. With ACE blocked, bradykinin builds up in the airways and irritates them.' },
  { q: 'Why do people with cirrhosis bruise and bleed easily?', a: 'The liver makes most clotting factors; a scarred liver makes fewer. A swollen spleen also traps platelets.' },
  { q: 'Why can a pulmonary embolism lower oxygen with a clear chest X-ray?', a: 'The clot blocks blood flow, so air and blood no longer meet in the right places (V/Q mismatch). The lung tissue itself still looks normal.' },
];

export function renderLanding(el, { onAuth, donate = null } = {}) {
  el.classList.add('landing');
  el.innerHTML = `
  <header class="ld-head" id="ldHead">
    <a class="ld-brand" href="#top" aria-label="SmartMedicineLM">
      <img src="assets/icons/icon.svg" width="30" height="30" alt=""><span class="wm">SmartMedicine<span class="lm">LM</span></span></a>
    <nav class="ld-links" aria-label="Page sections"><a href="#try">Try it</a><a href="#why">Why</a><a href="#how">How it works</a><a href="#subjects">Step 1 · 2 · 3</a><a href="#reviews">Reviews</a></nav>
    <div class="ld-head-actions">
      <a class="ld-support ${donate ? '' : 'd-none'}" data-donate href="${escapeHtml(donate || '#')}" target="_blank" rel="noopener noreferrer" title="Support SmartMedicineLM"><i class="bi bi-heart-fill"></i><span>Support</span></a>
      <button class="btn btn-sm ld-ghost" type="button" data-auth="login">Sign in</button>
      <button class="btn btn-sm btn-primary ld-cta-sm" type="button" data-auth="signup">Get started</button>
    </div>
  </header>

  <main class="ld" id="top">
    <section class="ld-hero">
      <div class="ld-hero-copy">
        <span class="ld-pill reveal"><span class="dot"></span>Early access. Tell us what to fix</span>
        <div class="ld-steps-pills reveal" aria-label="Exams covered"><span>USMLE Step 1</span><span>Step 2 CK</span><span>Step 3</span></div>
        <h1 class="reveal">Understand it first.<br><span class="ld-grad">The memorising gets easier.</span></h1>
        <p class="ld-lead reveal">USMLE review books squeeze a whole lecture into one line. SmartMedicineLM unpacks it. Upload your notes or review book pages and it explains each topic from the basics, using <em>your</em> material, with a diagram when words aren't enough.</p>
        <div class="ld-ctas reveal">
          <button class="btn btn-primary btn-lg" type="button" data-auth="signup">Create free account <i class="bi bi-arrow-right ms-1"></i></button>
          <button class="btn btn-lg ld-ghost" type="button" data-auth="login">Sign in</button>
        </div>
        <div class="ld-pulse" id="ldPulse" hidden aria-live="polite"></div>
        <div class="ld-meta reveal"><span><i class="bi bi-phone"></i> Android &amp; iPhone</span><span><i class="bi bi-laptop"></i> Computer</span><span><i class="bi bi-wifi-off"></i> Flashcards offline</span>
          <button class="ld-install" type="button" data-install><i class="bi bi-plus-square"></i> Add to Home Screen</button></div>
      </div>
      <div class="ld-hero-art reveal">
        <div class="ld-monitor" id="ldMonitor"></div>
        <div class="ld-demo" aria-label="Example of SmartMedicineLM teaching">
          <div class="ld-demo-bar"><span></span><span></span><span></span><b>SmartMedicineLM</b></div>
          <div class="ld-demo-body" id="ldDemo"></div>
        </div>
      </div>
    </section>

    <section class="ld-section ld-qa" id="try" aria-labelledby="qaTitle">
      <div class="ld-kicker reveal">Try one</div>
      <h2 class="reveal wipe" id="qaTitle">Have a guess. Then we'll show you <span class="ld-mark">why</span>.</h2>
      <div class="qa-stage reveal" id="qaStage" aria-live="polite">
        <div class="qa-card">
          <div class="qa-top"><span class="qa-tag" id="qaTag"></span><span class="qa-count" id="qaCount"></span></div>
          <p class="qa-q" id="qaQ"></p>
          <div class="qa-window">
            <div class="qa-answer" id="qaA"></div>
            <div class="qa-curtain left" aria-hidden="true"></div>
            <div class="qa-curtain right" aria-hidden="true"></div>
            <div class="qa-valance" aria-hidden="true"></div>
            <div class="qa-think" id="qaThink" aria-hidden="true"><span>Have a guess…</span><i></i></div>
          </div>
          <div class="qa-controls">
            <div class="qa-dots" id="qaDots" role="tablist" aria-label="Questions"></div>
            <button type="button" class="qa-btn" id="qaReveal"><i class="bi bi-eye"></i> Show me</button>
          </div>
        </div>
      </div>
      <p class="qa-note reveal"><i class="bi bi-puzzle"></i> <b>Use it alongside your question bank.</b> Learn the topic here, then go and test yourself there.</p>
    </section>

    <section class="ld-section ld-why" id="why">
      <div class="ld-kicker reveal">The problem</div>
      <h2 class="reveal wipe">Review books are great for revising.<br>They're hard to learn from.</h2>
      <div class="ld-cards">
        <article class="ld-card reveal"><i class="bi bi-layers-half"></i><h3>Brings your sources together</h3><p>Upload your notes, PDFs and review books. Ask a question and you get one explanation drawn from all of them, with the page each point came from.</p></article>
        <article class="ld-card reveal"><i class="bi bi-shield-check"></i><h3>You decide what it reads</h3><p>Keep it to your own files, or let it check trusted references when your notes don't cover something. Either way, it shows where each point comes from.</p></article>
        <article class="ld-card reveal"><i class="bi bi-diagram-3"></i><h3>Starts from the basics</h3><p>Each topic begins with how the body normally works, then what goes wrong. Once the reason makes sense, the facts are much easier to keep.</p></article>
        <article class="ld-card reveal"><i class="bi bi-lightbulb"></i><h3>Pictures for the hard topics</h3><p>Acid–base, pressure–volume loops, receptor signalling, immune cascades. The topics that are hard to picture come with diagrams and models you can move.</p></article>
      </div>
    </section>

    <section class="ld-dense" id="dense" aria-labelledby="denseTitle">
      <div class="dense-sticky">
        <div class="ld-section dense-inner">
          <div class="ld-kicker">Same topic, two ways</div>
          <h2 id="denseTitle">One line from a review book, <span class="ld-grad">unpacked</span>.</h2>
          <div class="dense-stage">
            <p class="dense-block" aria-label="The same topic as a review book crams it">${DENSE}</p>
            <ol class="clear-list" aria-label="The same topic as SmartMedicineLM teaches it">${CLEAR.map(([i, t], k) => `<li style="--k:${k}"><i class="bi ${i}"></i><span>${t}</span></li>`).join('')}</ol>
          </div>
          <p class="dense-hint"><i class="bi bi-mouse"></i> Scroll down to unpack it.</p>
        </div>
      </div>
    </section>

    <section class="ld-section ld-how" id="how">
      <div class="ld-kicker reveal">How it works</div>
      <h2 class="reveal wipe">How students use it</h2>
      <ol class="ld-steps">
        <li class="reveal"><span class="ld-step-n">1</span><div><h3>Understand</h3><p>Ask a question or paste a vignette. You get a lesson that starts from the basics, with notes and diagrams.</p></div></li>
        <li class="reveal"><span class="ld-step-n">2</span><div><h3>Connect</h3><p>Your concept map shows how topics link across systems, and which ones you're still shaky on.</p></div></li>
        <li class="reveal"><span class="ld-step-n">3</span><div><h3>Recall</h3><p>Flashcards, quick recall questions and USMLE-style blocks bring it back just before you'd forget it.</p></div></li>
      </ol>
      <svg class="ld-steps-line" viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40 L330 40 L350 40 L362 10 L374 54 L386 40 L660 40 L680 40 L692 10 L704 54 L716 40 L1000 40"/></svg>
    </section>

    <section class="ld-section ld-ecgdemo" id="ecgdemo" aria-labelledby="ecgTitle">
      <div class="ld-kicker reveal">ECG practice</div>
      <h2 class="reveal wipe" id="ecgTitle">Tap the strip to see <span class="ld-mark">what to look for</span>.</h2>
      <button type="button" class="ecgdemo-card reveal" id="ecgDemo" aria-pressed="false" aria-label="Show the teaching labels on this ECG strip">
        <span class="ecgdemo-svg" id="ecgDemoSvg"></span>
        <span class="ecgdemo-cta"><i class="bi bi-hand-index-thumb"></i> <span id="ecgDemoText">Tap to add the labels</span></span>
      </button>
      <p class="qa-note reveal">In ECG practice, each strip is drawn for its case. After you answer, arrows show you exactly which waves gave it away.</p>
    </section>

    <section class="ld-section ld-pdfx" id="pdfx" aria-labelledby="pdfxTitle">
      <div class="ld-kicker reveal">Your PDFs</div>
      <h2 class="reveal wipe" id="pdfxTitle">Stuck on a line? <span class="ld-mark">Highlight&nbsp;it.</span></h2>
      <div class="pdfx reveal" id="pdfxDemo" aria-label="Animation: a sentence in a PDF is highlighted and explained">
        <div class="pdfx-page" aria-hidden="true">
          <div class="pdfx-run">Renal physiology · p. 112</div>
          <div class="pdfx-h">Glomerular filtration</div>
          <p>Filtration depends on the pressure inside the glomerular capillaries. Two arterioles set that pressure: one bringing blood in, one taking it out.</p>
          <p><span class="pdfx-hl">Efferent arteriole constriction raises GFR but lowers renal plasma flow.</span> The filtration fraction rises.</p>
          <p class="pdfx-dim">Afferent constriction lowers both. NSAIDs and ACE inhibitors act on opposite ends of this system.</p>
          <div class="pdfx-dock"><span class="pdfx-pill"><i class="bi bi-lightbulb"></i> Explain</span><span class="pdfx-inks"><i></i><i></i><i></i></span></div>
          <span class="pdfx-finger"><i class="bi bi-hand-index-thumb-fill"></i></span>
        </div>
        <div class="pdfx-card">
          <div class="pdfx-card-h"><i class="bi bi-lightbulb"></i> Explain</div>
          <p class="pdfx-l">Picture the glomerulus as a hose with a tap on the way out.</p>
          <p class="pdfx-l">Tighten the exit (the efferent arteriole) and pressure builds inside, so more fluid is pushed through the filter. <b>GFR goes up.</b></p>
          <p class="pdfx-l">But less blood gets through overall, so <b>renal plasma flow falls.</b></p>
          <p class="pdfx-l pdfx-y">Exam link: angiotensin II squeezes the efferent arteriole, which is how it protects GFR when a patient is dry.</p>
        </div>
      </div>
      <p class="qa-note reveal">Open any PDF in your Library, swipe through the pages, and select anything you don't follow. The explanation uses the page you're on.</p>
    </section>

    <section class="ld-section ld-flips" id="flips" aria-labelledby="flipTitle">
      <div class="ld-kicker reveal">Quick quiz</div>
      <h2 class="reveal wipe" id="flipTitle">Answer in your head, then <span class="ld-mark">tap to check</span>.</h2>
      <div class="flip-row">${FLIPS.map((f, k) => `<button type="button" class="flip reveal" aria-pressed="false" style="--k:${k}"><span class="flip-in"><span class="flip-face front"><small>Question ${k + 1}</small><b>${f.q}</b><em><i class="bi bi-arrow-repeat"></i> Tap to flip</em></span><span class="flip-face back"><small>Answer</small><span>${f.a}</span><em><i class="bi bi-arrow-repeat"></i> Tap to flip back</em></span></span></button>`).join('')}</div>
    </section>

    <section class="ld-section ld-inside" id="inside">
      <div class="ld-kicker reveal">What's inside</div>
      <h2 class="reveal wipe">What you get</h2>
      <div class="ld-grid">
        ${[
          ['bi-mortarboard', 'Lessons at your level', 'From "never heard of it" to exam week.'],
          ['bi-journal-richtext', 'Illustrated notes', 'Hand-drawn or textbook-style pages you can print.'],
          ['bi-ui-checks', 'Vignettes and questions', 'Exam-style questions, with every option explained.'],
          ['bi-stack', 'Flashcards that adapt', 'Each card comes back when you\'re about to forget it.'],
          ['bi-activity', 'ECG and physiology lab', 'Rhythm strips, pressure–volume loops and blood gases to practise on.'],
          ['bi-journal-check', 'Sources you can check', 'Each point links to your page or a trusted reference.'],
        ]
          .map(([i, t, d]) => `<div class="ld-feature reveal"><i class="bi ${i}"></i><div><h3>${t}</h3><p>${d}</p></div></div>`)
          .join('')}
      </div>
    </section>

    <section class="ld-section ld-subjects" id="subjects">
      <div class="ld-kicker reveal">Step 1, Step 2 CK, Step 3</div>
      <h2 class="reveal wipe">Whichever Step you're on</h2>
      <div class="ld-exams">
        <article class="ld-exam reveal"><b>Step 1</b><p>The basic science behind disease, by subject and by organ system.</p></article>
        <article class="ld-exam reveal"><b>Step 2 CK</b><p>Diagnosis, next best step and management, with the science behind them.</p></article>
        <article class="ld-exam reveal"><b>Step 3</b><p>Looking after patients over time, from follow-up to prognosis.</p></article>
      </div>
      <p class="ld-subjects-lead reveal">Subjects are grouped the same way your question bank groups them.</p>
      <div class="ld-subject-group reveal"><b>Step 1</b><div class="ld-subject-chips">${USMLE_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div></div>
      <div class="ld-subject-group reveal"><b>Step 2 CK and Step 3</b><div class="ld-subject-chips">${CLINICAL_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div></div>
    </section>

    <section class="ld-section ld-early reveal">
      <div class="ld-early-card">
        <i class="bi bi-stars"></i>
        <div><h2>It's early days</h2>
          <p>SmartMedicineLM is new and changes every week. We read every suggestion, bug report and review, and they decide what we build next. Try it, then tell us what's missing.</p>
          <button class="btn btn-primary" type="button" data-auth="signup">Join and tell us</button></div>
      </div>
    </section>

    <section class="ld-section ld-reviews" id="reviews">
      <div class="ld-kicker reveal">From learners</div>
      <h2 class="reveal wipe">What students say</h2>
      <div id="ldReviews"></div>
    </section>

    <section class="ld-section ld-support ${donate ? '' : 'd-none'}" id="support" data-donate-section>
      <div class="ld-support-card reveal">
        <span class="ld-heart" aria-hidden="true"><i class="bi bi-heart-fill"></i></span>
        <div><h2>Help keep it free</h2><p>SmartMedicineLM is free to use. Donations cover the running costs of the lessons, questions and drawings. Any amount helps, by mobile money or card.</p>
          <a class="btn btn-light" data-donate href="${escapeHtml(donate || '#')}" target="_blank" rel="noopener noreferrer"><i class="bi bi-heart me-1"></i>Support SmartMedicineLM</a></div>
      </div>
    </section>

    <section class="ld-section ld-final reveal">
      <h2>Stop memorising what you don't understand.</h2>
      <div class="ld-ctas center"><button class="btn btn-primary btn-lg" type="button" data-auth="signup">Create free account</button>
        <button class="btn btn-lg ld-ghost" type="button" data-install><i class="bi bi-plus-square me-1"></i>Add to Home Screen</button></div>
      <div class="ld-share"><p>Share it with your study group</p>${shareButtonsHtml()}</div>
    </section>

    <section class="ld-section ld-disclaimer-box reveal" id="disclaimer" aria-labelledby="disclaimerTitle">
      <div class="ld-note"><i class="bi bi-info-circle"></i><div>
        <h2 id="disclaimerTitle">Please read</h2>
        <ul>
          <li><b>A companion to your question bank, not a replacement.</b> SmartMedicineLM is for medical students who want to really understand a topic. Its questions and cases are written by AI, so keep testing yourself with an established question bank written and checked by physicians.</li>
          <li><b>For education only.</b> SmartMedicineLM helps you learn and revise. It is not medical advice and must not be used to diagnose or treat real patients.</li>
          <li><b>AI can make mistakes.</b> Answers are generated by AI and may be incomplete, out of date or wrong. Check important facts against your textbooks, guidelines and the cited sources, and use "Report an error" when you find one.</li>
          <li><b>Not affiliated.</b> SmartMedicineLM is independent. It is not affiliated with or endorsed by the USMLE program (FSMB and NBME), UWorld or any other question bank or publisher. USMLE is a registered trademark of the FSMB and NBME.</li>
          <li><b>Answers from your own sources.</b> When it teaches from your library, answers come from your documents and show the page, so you can check every point. Mistakes are much rarer this way, but still possible. The AI can misread a passage, and a book can be out of date.</li>
          <li><b>Your materials stay yours.</b> The original file stays on your device. When you are signed in, the text read from it is saved to your private account so your library works on your other devices, and only the passages needed to answer you are sent to the AI. It is never shown to other learners. Upload only content you have the right to use.</li>
        </ul></div></div>
    </section>
  </main>

  <footer class="ld-foot">
    <div><b class="wm">SmartMedicine<span class="lm">LM</span></b> · medicine, explained from the basics</div>
    <div class="ld-foot-links"><a href="#why">Why</a><a href="#how">How it works</a><a data-donate class="${donate ? '' : 'd-none'}" href="${escapeHtml(donate || '#')}" target="_blank" rel="noopener noreferrer">Support</a><button type="button" data-auth="login">Sign in</button></div>
    <p class="ld-disclaimer">A study companion to use alongside your question bank. Not medical advice. AI answers can be wrong, so check them against trusted sources. Not affiliated with the USMLE program, NBME, FSMB or UWorld. <a href="#disclaimer">Full disclaimer</a></p>
    <p class="ld-copy">© <span data-year>${new Date().getFullYear()}</span> SmartMedicineLM. All rights reserved.</p>
  </footer>`;

  // actions
  el.addEventListener('click', (e) => {
    const a = e.target.closest('[data-auth]');
    if (a) {
      e.preventDefault();
      onAuth?.(a.dataset.auth);
      return;
    }
    const link = e.target.closest('a[href^="#"]:not([href="#"])');
    if (link && el.contains(link) && link.getAttribute('href').length > 1 && !link.getAttribute('href').startsWith('#/')) {
      const target = el.querySelector(link.getAttribute('href') === '#top' ? '.ld' : link.getAttribute('href'));
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }
  });

  // header shadow on scroll
  const head = el.querySelector('#ldHead');
  el.addEventListener('scroll', () => head.classList.toggle('scrolled', el.scrollTop > 8), { passive: true });

  // reveal on scroll
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const items = [...el.querySelectorAll('.reveal')];
  if (still || !('IntersectionObserver' in window)) items.forEach((x) => x.classList.add('in'));
  else {
    const io = new IntersectionObserver(
      (es) =>
        es.forEach((e) => {
          if (!e.isIntersecting) return;
          const sibs = [...e.target.parentElement.children].filter((c) => c.classList.contains('reveal'));
          e.target.style.transitionDelay = `${Math.min(5, Math.max(0, sibs.indexOf(e.target))) * 70}ms`;
          e.target.classList.add('in');
          io.unobserve(e.target);
        }),
      { root: el, threshold: 0.12, rootMargin: '0px 0px -40px 0px' },
    );
    items.forEach((x) => io.observe(x));
  }

  initShare(el);
  wireShare();
  const monitor = mountMonitor(el.querySelector('#ldMonitor'));
  // The heartbeat follows the reader: as the monitor scrolls up the screen it quickens, and
  // once it passes the middle it slips into atrial fibrillation (a teaching moment in motion);
  // scrolling back brings it home to a normal rhythm.
  if (!still && monitor?.setRate) {
    const mon = el.querySelector('#ldMonitor');
    let ticking = false;
    const steer = () => {
      ticking = false;
      const r = mon.getBoundingClientRect();
      const view = el.clientHeight || window.innerHeight;
      const p = Math.min(1, Math.max(0, (view - r.top) / (view + r.height)));
      monitor.setRate(72 + Math.round(p * 38));
      monitor.setAF(p > 0.55 && r.bottom > 0);
    };
    el.addEventListener('scroll', () => {
      if (!ticking) {
        ticking = true;
        requestAnimationFrame(steer);
      }
    }, { passive: true });
  }
  playDemo(el.querySelector('#ldDemo'), still);
  playCurtains(el.querySelector('#qaStage'), still);
  mountDense(el, still);
  mountEcgDemo(el.querySelector('#ecgDemo'), still);
  playPdfDemo(el.querySelector('#pdfxDemo'), el, still);
  el.querySelectorAll('.flip').forEach((f) =>
    f.addEventListener('click', () => {
      const on = !f.classList.contains('flipped');
      f.classList.toggle('flipped', on);
      f.setAttribute('aria-pressed', String(on));
    }),
  );
  showPulse(el.querySelector('#ldPulse'), still);
  refreshInstallButtons();
  fetch('/api/reviews')
    .then((r) => (r.ok ? r.json() : { reviews: [] }))
    .catch(() => ({ reviews: [] }))
    .then((j) => {
      const host = el.querySelector('#ldReviews');
      if (host) mountReviews(host, Array.isArray(j.reviews) ? j.reviews : [], { onReview: () => onAuth?.('signup') });
      host?.querySelectorAll('.reveal').forEach((x) => x.classList.add('in'));
    });
}

/** Fill in the donation link once the server settings arrive. */
export function setLandingDonate(el, url) {
  if (!el || !url) return;
  el.querySelectorAll('[data-donate]').forEach((a) => {
    a.href = url;
    a.classList.remove('d-none');
  });
  el.querySelector('[data-donate-section]')?.classList.remove('d-none');
}

/* ---- the typed demo conversation in the hero ---- */
function playDemo(box, still) {
  if (!box) return;
  const q = `<div class="dm-q">${DEMO_Q}</div>`;
  const answer = DEMO_A.map(([k, t]) => (k === 'h' ? `<div class="dm-h">${t}</div>` : k === 'k' ? `<div class="dm-k"><i class="bi bi-lightning-charge-fill"></i>${t}</div>` : `<p>${t}</p>`));
  if (still) {
    box.innerHTML = `${q}<div class="dm-a">${answer.join('')}</div>`;
    return;
  }
  let alive = true;
  const io = new IntersectionObserver((es) => (alive = es.some((e) => e.isIntersecting)));
  io.observe(box);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  (async function loop() {
    for (;;) {
      box.innerHTML = '';
      const qEl = document.createElement('div');
      qEl.className = 'dm-q typing';
      box.appendChild(qEl);
      for (let i = 0; i < DEMO_Q.length; i += 2) {
        qEl.textContent = DEMO_Q.slice(0, i);
        await wait(alive ? 18 : 200);
      }
      qEl.textContent = DEMO_Q;
      qEl.classList.remove('typing');
      const a = document.createElement('div');
      a.className = 'dm-a';
      a.innerHTML = '<span class="dm-dots"><i></i><i></i><i></i></span>';
      box.appendChild(a);
      await wait(900);
      a.innerHTML = '';
      for (const html of answer) {
        const line = document.createElement('div');
        line.className = 'dm-line';
        line.innerHTML = html;
        a.appendChild(line);
        requestAnimationFrame(() => line.classList.add('in'));
        await wait(900);
      }
      await wait(6000);
      while (!alive) await wait(500);
    }
  })();
}

/* ---- the curtain showcase: a question, a moment to think, then the curtains part ---- */
function playCurtains(stage, still) {
  if (!stage) return;
  const $ = (id) => stage.querySelector(id);
  const dots = $('#qaDots');
  let i = 0;
  let timer = null;
  let paused = false;
  let visible = true;
  dots.innerHTML = CURTAIN_QA.map((x, k) => `<button type="button" role="tab" aria-label="Question ${k + 1}: ${x.tag}" data-qa="${k}"></button>`).join('');
  const THINK = 3600;
  const SHOW = 6500;
  const show = (k, open = false) => {
    i = (k + CURTAIN_QA.length) % CURTAIN_QA.length;
    const it = CURTAIN_QA[i];
    stage.classList.remove('open');
    stage.classList.add('swap');
    setTimeout(() => {
      $('#qaTag').textContent = it.tag;
      $('#qaCount').textContent = `${i + 1} / ${CURTAIN_QA.length}`;
      $('#qaQ').textContent = it.q;
      $('#qaA').innerHTML = `<p class="qa-a-line"><i class="bi bi-check2-circle"></i> ${it.a}</p><ol class="qa-why">${it.why.map((w) => `<li>${w}</li>`).join('')}</ol>`;
      dots.querySelectorAll('button').forEach((b, n) => b.classList.toggle('on', n === i));
      stage.classList.remove('swap');
      if (open || still) stage.classList.add('open');
    }, still ? 0 : 380);
  };
  const cycle = () => {
    clearTimeout(timer);
    if (still) return;
    timer = setTimeout(
      () => {
        if (paused || !visible) return cycle();
        if (!stage.classList.contains('open')) {
          stage.classList.add('open');
          cycle();
        } else {
          show(i + 1);
          cycle();
        }
      },
      stage.classList.contains('open') ? SHOW : THINK,
    );
  };
  $('#qaReveal').addEventListener('click', () => {
    if (stage.classList.contains('open')) show(i + 1);
    else stage.classList.add('open');
    cycle();
  });
  dots.addEventListener('click', (e) => {
    const b = e.target.closest('[data-qa]');
    if (!b) return;
    show(Number(b.dataset.qa));
    cycle();
  });
  stage.addEventListener('pointerenter', () => (paused = true));
  stage.addEventListener('pointerleave', () => (paused = false));
  if ('IntersectionObserver' in window) new IntersectionObserver((es) => (visible = es.some((e) => e.isIntersecting))).observe(stage);
  const sync = () => ($('#qaReveal').innerHTML = stage.classList.contains('open') ? '<i class="bi bi-arrow-right"></i> Next one' : '<i class="bi bi-eye"></i> Show me');
  new MutationObserver(sync).observe(stage, { attributes: true, attributeFilter: ['class'] });
  show(0);
  cycle();
}

/* ---- dense → clear: scroll-linked untangling ---- */
function mountDense(el, still) {
  const sec = el.querySelector('#dense');
  if (!sec) return;
  const set = (p) => sec.style.setProperty('--p', p.toFixed(3));
  if (still) return set(1);
  let ticking = false;
  const update = () => {
    ticking = false;
    const r = sec.getBoundingClientRect();
    const run = Math.max(1, r.height - el.clientHeight);
    set(Math.min(1, Math.max(0, -r.top / run)));
  };
  el.addEventListener('scroll', () => {
    if (!ticking) {
      ticking = true;
      requestAnimationFrame(update);
    }
  }, { passive: true });
  update();
}

/* ---- tap the strip: teaching labels draw onto a real AF strip ---- */
function mountEcgDemo(btn, still) {
  if (!btn) return;
  const strip = renderStrip({ atrial: { kind: 'fibrillation' }, conduction: { ventricular_rate: 105 } }, 11);
  const ann = annotateStrip(strip);
  const svgHost = btn.querySelector('#ecgDemoSvg');
  const text = btn.querySelector('#ecgDemoText');
  let on = false;
  const draw = () => {
    svgHost.innerHTML = stripSvg(strip.samples, on ? ann : null, { animate: on && !still });
    text.textContent = on ? 'This is atrial fibrillation. Tap again to hide the labels' : 'Tap to add the labels';
    btn.setAttribute('aria-pressed', String(on));
  };
  btn.addEventListener('click', () => {
    on = !on;
    draw();
  });
  draw();
}

/* ---- highlight a PDF line, get it explained: a looping demo that runs while on screen ---- */
function playPdfDemo(box, root, still) {
  if (!box) return;
  if (still) return box.classList.add('p1', 'p2', 'p3', 'p4');
  const steps = [
    [0, ''],
    [700, 'p1'], // the finger arrives and sweeps
    [1900, 'p2'], // the line is highlighted
    [2700, 'p3'], // Explain appears
    [3500, 'p4'], // the explanation builds up
  ];
  let timers = [];
  let running = false;
  const page = box.querySelector('.pdfx-page');
  const hl = box.querySelector('.pdfx-hl');
  const place = () => {
    // the finger sweeps along the first line of the sentence, wherever the layout put it
    const pr = page.getBoundingClientRect();
    const r = hl.getClientRects()[0];
    if (!r) return;
    page.style.setProperty('--fx', `${r.left - pr.left - 6}px`);
    page.style.setProperty('--fy', `${r.bottom - pr.top - 6}px`);
    page.style.setProperty('--fdx', `${Math.max(40, r.width - 20)}px`);
  };
  const cycle = () => {
    box.classList.remove('p1', 'p2', 'p3', 'p4');
    place();
    timers = steps.filter(([, c]) => c).map(([t, c]) => setTimeout(() => box.classList.add(c), t));
    timers.push(setTimeout(cycle, 11000));
  };
  const io = new IntersectionObserver(
    ([e]) => {
      if (e.isIntersecting && !running) {
        running = true;
        cycle();
      } else if (!e.isIntersecting && running) {
        running = false;
        timers.forEach(clearTimeout);
      }
    },
    { root, threshold: 0.35 },
  );
  io.observe(box);
}

/* ---- a real activity counter (shown only once the numbers mean something) ---- */
function showPulse(box, still) {
  if (!box) return;
  fetch('/api/pulse')
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null)
    .then((j) => {
      const w = j?.week;
      if (!w || w.questions + w.lessons < 30) return; // honest: no counter until there is real activity
      const items = [
        ['questions', w.questions, 'questions answered'],
        ['lessons', w.lessons, 'lessons taught'],
        ['learners', w.learners, w.learners === 1 ? 'learner' : 'learners'],
      ].filter(([, n]) => n > 0);
      box.innerHTML = `<span class="pulse-dot"></span><span>This week:</span> ${items.map(([k, n, l]) => `<b data-n="${n}">${still ? n.toLocaleString() : '0'}</b> ${l}`).join(' · ')}`;
      box.hidden = false;
      if (still) return;
      const t0 = performance.now();
      const tick = (now) => {
        const f = Math.min(1, (now - t0) / 1400);
        const ease = 1 - (1 - f) ** 3;
        box.querySelectorAll('b[data-n]').forEach((b) => (b.textContent = Math.round(Number(b.dataset.n) * ease).toLocaleString()));
        if (f < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
}
