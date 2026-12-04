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
import { USMLE_SUBJECTS } from './subjects.js';

const DEMO_Q = 'A 24-year-old with type 1 diabetes has polyuria, fruity breath and deep, rapid breathing. Why is she breathing like that?';
const DEMO_A = [
  ['h', 'Start from first principles'],
  ['p', 'No insulin → cells cannot take up glucose → the liver burns fat → <b>ketoacids</b> pile up in the blood.'],
  ['p', 'Acid lowers bicarbonate → <b>metabolic acidosis</b>.'],
  ['p', 'The brainstem answers by blowing off CO₂: deep, rapid <b>Kussmaul breathing</b> is respiratory compensation.'],
  ['k', 'Exam hook: DKA = high anion gap metabolic acidosis with appropriate respiratory compensation.'],
];

export function renderLanding(el, { onAuth, donate = null } = {}) {
  el.classList.add('landing');
  el.innerHTML = `
  <header class="ld-head" id="ldHead">
    <a class="ld-brand" href="#top" aria-label="SmartMedicineLM">
      <img src="assets/icons/icon.svg" width="30" height="30" alt=""><span>SmartMedicine<span class="lm">LM</span></span></a>
    <nav class="ld-links" aria-label="Page sections"><a href="#why">Why</a><a href="#how">How it works</a><a href="#subjects">Step 1 · 2 · 3</a><a href="#reviews">Reviews</a></nav>
    <div class="ld-head-actions">
      <a class="ld-support ${donate ? '' : 'd-none'}" data-donate href="${donate || '#'}" target="_blank" rel="noopener noreferrer" title="Support SmartMedicineLM"><i class="bi bi-heart-fill"></i><span>Support</span></a>
      <button class="btn btn-sm ld-ghost" type="button" data-auth="login">Sign in</button>
      <button class="btn btn-sm btn-primary ld-cta-sm" type="button" data-auth="signup">Get started</button>
    </div>
  </header>

  <main class="ld" id="top">
    <section class="ld-hero">
      <div class="ld-hero-copy">
        <span class="ld-pill reveal"><span class="dot"></span>Early access · shaped by your feedback</span>
        <div class="ld-steps-pills reveal" aria-label="Exams covered"><span>USMLE Step 1</span><span>Step 2 CK</span><span>Step 3</span></div>
        <h1 class="reveal">Understand it.<br><span class="ld-grad">Then remember it.</span></h1>
        <p class="ld-lead reveal">USMLE material is hyper-condensed. SmartMedicineLM turns those dense resources into clear teaching built from first principles, from the sources <em>you</em> choose, and makes abstract concepts easy to picture. No oversimplification, and no getting lost in detail.</p>
        <div class="ld-ctas reveal">
          <button class="btn btn-primary btn-lg" type="button" data-auth="signup">Create free account <i class="bi bi-arrow-right ms-1"></i></button>
          <button class="btn btn-lg ld-ghost" type="button" data-auth="login">Sign in</button>
        </div>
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

    <section class="ld-section ld-why" id="why">
      <div class="ld-kicker reveal">The problem</div>
      <h2 class="reveal">Most review material is built for <s>memorising</s>,<br>not for understanding.</h2>
      <div class="ld-cards">
        <article class="ld-card reveal"><i class="bi bi-layers-half"></i><h3>Synthesises dense resources</h3><p>Upload your notes, PDFs and review books. SmartMedicineLM pulls the scattered facts together into one coherent explanation, with page-level citations back to your source.</p></article>
        <article class="ld-card reveal"><i class="bi bi-shield-check"></i><h3>Teaches from sources you control</h3><p>Lock it to your own library, or let it check reputable guidelines and references when your library has nothing on a topic. You always see where each claim comes from.</p></article>
        <article class="ld-card reveal"><i class="bi bi-diagram-3"></i><h3>First principles, the right depth</h3><p>Every topic is rebuilt from the mechanism up: never oversimplified, never buried in trivia. You learn why, so the what sticks.</p></article>
        <article class="ld-card reveal"><i class="bi bi-lightbulb"></i><h3>Abstract made concrete</h3><p>Acid–base, pressure–volume loops, receptor signalling, immune cascades: the hard-to-picture topics are shown with diagrams, live models and everyday analogies until they click.</p></article>
      </div>
    </section>

    <section class="ld-section ld-how" id="how">
      <div class="ld-kicker reveal">How it works</div>
      <h2 class="reveal">Understand first. Then commit it to memory.</h2>
      <ol class="ld-steps">
        <li class="reveal"><span class="ld-step-n">1</span><div><h3>Understand</h3><p>Ask anything or paste a vignette. Get a step-by-step lesson from first principles, illustrated notes and diagrams.</p></div></li>
        <li class="reveal"><span class="ld-step-n">2</span><div><h3>Connect</h3><p>See how concepts link across systems on your concept map, and where your understanding is weak.</p></div></li>
        <li class="reveal"><span class="ld-step-n">3</span><div><h3>Recall</h3><p>Lock it in with flashcards on spaced repetition, active-recall prompts and USMLE-style questions.</p></div></li>
      </ol>
      <svg class="ld-steps-line" viewBox="0 0 1000 60" preserveAspectRatio="none" aria-hidden="true"><path d="M0 40 L330 40 L350 40 L362 10 L374 54 L386 40 L660 40 L680 40 L692 10 L704 54 L716 40 L1000 40"/></svg>
    </section>

    <section class="ld-section ld-inside" id="inside">
      <div class="ld-kicker reveal">What's inside</div>
      <h2 class="reveal">Everything you need to revise for the USMLE</h2>
      <div class="ld-grid">
        ${[
          ['bi-mortarboard', 'Tutor-style lessons', 'Explained at your level, from zero to exam-ready.'],
          ['bi-journal-richtext', 'Illustrated notes', 'Sketch-note or Netter-style booklets, ready to print.'],
          ['bi-ui-checks', 'Vignettes & questions', 'Exam-style practice with explanations for every option.'],
          ['bi-stack', 'Flashcards that adapt', 'Spaced repetition schedules each card for you.'],
          ['bi-activity', 'ECG & physiology lab', 'Generated rhythm strips, pressure loops and blood gases.'],
          ['bi-journal-check', 'Evidence you can check', 'Citations to your pages, or to reputable references.'],
        ]
          .map(([i, t, d]) => `<div class="ld-feature reveal"><i class="bi ${i}"></i><div><h3>${t}</h3><p>${d}</p></div></div>`)
          .join('')}
      </div>
    </section>

    <section class="ld-section ld-subjects" id="subjects">
      <div class="ld-kicker reveal">Built for every step</div>
      <h2 class="reveal">Study for Step 1, Step 2 CK and Step 3</h2>
      <div class="ld-exams">
        <article class="ld-exam reveal"><b>Step 1</b><p>Mechanisms and the basic sciences behind disease, organised by subject and organ system.</p></article>
        <article class="ld-exam reveal"><b>Step 2 CK</b><p>Clinical reasoning: diagnosis, next best step and management, with the science that explains it.</p></article>
        <article class="ld-exam reveal"><b>Step 3</b><p>Patient management over time: long-term care, prognosis and practice-based decisions.</p></article>
      </div>
      <p class="ld-subjects-lead reveal">Step 1 subjects, grouped the way question banks list them:</p>
      <div class="ld-subject-chips reveal">${USMLE_SUBJECTS.map((s) => `<span>${s}</span>`).join('')}</div>
    </section>

    <section class="ld-section ld-early reveal">
      <div class="ld-early-card">
        <i class="bi bi-stars"></i>
        <div><h2>We're just getting started</h2>
          <p>SmartMedicineLM is in its early stages. Every suggestion, bug report and review from learners is read, and it decides what gets built next. Use it, then tell us what would make it better.</p>
          <button class="btn btn-primary" type="button" data-auth="signup">Join and send feedback</button></div>
      </div>
    </section>

    <section class="ld-section ld-reviews" id="reviews">
      <div class="ld-kicker reveal">From learners</div>
      <h2 class="reveal">What students say</h2>
      <div id="ldReviews"></div>
    </section>

    <section class="ld-section ld-support ${donate ? '' : 'd-none'}" id="support" data-donate-section>
      <div class="ld-support-card reveal">
        <span class="ld-heart" aria-hidden="true"><i class="bi bi-heart-fill"></i></span>
        <div><h2>Keep it free for every student</h2><p>SmartMedicineLM is free. Donations pay for the AI that writes the lessons, questions and illustrations. Any amount helps, by mobile money or card.</p>
          <a class="btn btn-light" data-donate href="${donate || '#'}" target="_blank" rel="noopener noreferrer"><i class="bi bi-heart me-1"></i>Support SmartMedicineLM</a></div>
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
          <li><b>For education only.</b> SmartMedicineLM helps you learn and revise. It is not medical advice and must not be used to diagnose or treat real patients.</li>
          <li><b>AI can make mistakes.</b> Answers are generated by AI and may be incomplete, out of date or wrong. Check important facts against your textbooks, guidelines and the cited sources, and use "Report an error" when you find one.</li>
          <li><b>Not affiliated.</b> SmartMedicineLM is independent. It is not affiliated with or endorsed by the USMLE program (FSMB and NBME), UWorld or any other question bank or publisher. USMLE is a registered trademark of the FSMB and NBME.</li>
          <li><b>Your materials stay yours.</b> Upload only content you have the right to use; it is used to teach you, not shown to other learners.</li>
        </ul></div></div>
    </section>
  </main>

  <footer class="ld-foot">
    <div><b>SmartMedicine<span class="lm">LM</span></b> · learn medicine from first principles</div>
    <div class="ld-foot-links"><a href="#why">Why</a><a href="#how">How it works</a><a data-donate class="${donate ? '' : 'd-none'}" href="${donate || '#'}" target="_blank" rel="noopener noreferrer">Support</a><button type="button" data-auth="login">Sign in</button></div>
    <p class="ld-disclaimer">An educational tool, not medical advice. AI answers can be wrong; verify with trusted sources. Not affiliated with the USMLE program, NBME, FSMB or UWorld. <a href="#disclaimer">Full disclaimer</a></p>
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
  mountMonitor(el.querySelector('#ldMonitor'));
  playDemo(el.querySelector('#ldDemo'), still);
  refreshInstallButtons();
  fetch('/api/reviews', { cache: 'no-store' })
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
