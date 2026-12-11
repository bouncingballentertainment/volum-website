/* ═══════════════════════════════════════════════════
   VOLUM — script.js  (v3)
═══════════════════════════════════════════════════ */


// Cloudflare Worker relay for Meta Conversions API (server-side event
// backup to the browser Pixel), see cloudflare/capi-relay/README.md.
// Set to '' to skip CAPI calls.
const CAPI_ENDPOINT = 'https://volum-capi-relay.bouncingballentertainment.workers.dev';

/* ─── TRANSLATIONS ───────────────────────────────── */
/* Static page content (nav, hero, features, FAQ, etc.) lives in
   i18n/{lang}.json and is baked into index.html / es/index.html / pt/index.html
   at build time by scripts/generate.js -- see website/README.md. This dict
   only holds strings generated dynamically by JS after user interaction (so
   they can't be pre-baked into static HTML): form submit feedback and the
   language-picker label. */
const TRANSLATIONS = {
  en: {
    lang_label: 'EN',
  },
  es: {
    lang_label: 'ES',
  },
  pt: {
    lang_label: 'PT',
  },
};

let currentLang = 'en';
function t(key) {
  return (TRANSLATIONS[currentLang] && TRANSLATIONS[currentLang][key])
    || TRANSLATIONS.en[key] || key;
}

/* ─── HELPERS ────────────────────────────────────── */

function plausibleEvent(name, props) {
  if (window.plausible) window.plausible(name, { props: props || {} });
}

/* ─── COOKIE CONSENT ─────────────────────────────── */
// Gates the Meta Pixel (script load + all events) and the CAPI relay behind
// an explicit visitor choice. Nothing pixel-related runs until this reads
// 'accepted'. Plausible is cookieless/unconditional -- not gated here.
const CONSENT_KEY = 'volum_tracking_consent';

function getConsent() {
  try { return localStorage.getItem(CONSENT_KEY); } catch (e) { return null; }
}

function setConsent(value) {
  try { localStorage.setItem(CONSENT_KEY, value); } catch (e) {}
}

function initConsentBanner() {
  const banner  = document.getElementById('consent-banner');
  const accept  = document.getElementById('consent-accept');
  const decline = document.getElementById('consent-decline');
  if (!banner || !accept || !decline) return;

  const existing = getConsent();
  if (existing === 'accepted') loadMetaPixel();
  else if (!existing) banner.hidden = false;

  accept.addEventListener('click', () => {
    setConsent('accepted');
    banner.hidden = true;
    loadMetaPixel();
  });

  decline.addEventListener('click', () => {
    const wasLoaded = metaPixelLoaded;
    setConsent('declined');
    banner.hidden = true;
    // The pixel is already running in this page; reload so it stops.
    if (wasLoaded) window.location.reload();
  });

  // Footer "Cookie settings" link: lets visitors change their choice later.
  const reopen = document.getElementById('cookie-settings');
  if (reopen) reopen.addEventListener('click', (e) => {
    e.preventDefault();
    banner.hidden = false;
  });
}

/* ─── META PIXEL ─────────────────────────────────── */
// The pixel script itself is only fetched, initialized, and fires PageView
// after consent is granted (see initConsentBanner above). These helpers
// fire additional events against the global fbq it defines, and mirror
// each one to the Conversions API relay (server-side backup for
// ad-blocker/ITP loss). Both sides share an event_id so Meta dedupes them
// into a single conversion instead of double-counting.
const META_PIXEL_ID = '2011076452832345';
let metaPixelLoaded = false;

function loadMetaPixel() {
  if (metaPixelLoaded || getConsent() !== 'accepted') return;
  metaPixelLoaded = true;
  !function(f,b,e,v,n,t,s)
  {if(f.fbq)return;n=f.fbq=function(){n.callMethod?
  n.callMethod.apply(n,arguments):n.queue.push(arguments)};
  if(!f._fbq)f._fbq=n;n.push=n;n.loaded=!0;n.version='2.0';
  n.queue=[];t=b.createElement(e);t.async=!0;
  t.src=v;s=b.getElementsByTagName(e)[0];
  s.parentNode.insertBefore(t,s)}(window, document,'script',
  'https://connect.facebook.net/en_US/fbevents.js');
  window.fbq('init', META_PIXEL_ID);
  window.fbq('track', 'PageView');
}

function getCookie(name) {
  const match = document.cookie.match(new RegExp('(?:^|; )' + name + '=([^;]*)'));
  return match ? decodeURIComponent(match[1]) : undefined;
}

function genEventId() {
  return 'evt_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
}

// Anonymous only -- no email/name/phone. See cloudflare/capi-relay/README.md.
function sendCapiEvent(eventName, eventId, props) {
  if (!CAPI_ENDPOINT || getConsent() !== 'accepted') return;
  const payload = {
    event_name: eventName,
    event_id: eventId,
    event_source_url: window.location.href,
    fbp: getCookie('_fbp'),
    fbc: getCookie('_fbc'),
    custom_data: props || {},
  };
  fetch(CAPI_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

// Fire a Meta standard event (e.g. 'Lead'), mirroring plausibleEvent.
// Pass custom=true for a Meta custom event (fbq 'trackCustom').
function pixelEvent(name, props, custom) {
  if (getConsent() !== 'accepted') return;
  const eventId = genEventId();
  if (window.fbq) window.fbq(custom ? 'trackCustom' : 'track', name, props || {}, { eventID: eventId });
  sendCapiEvent(name, eventId, props);
}

/* ─── ENGAGEMENT (download-intent signals) ───────── */

// Scroll depth + time on page — these predict download intent far better than
// raw page views. Each milestone fires once per page load.
function initEngagement() {
  // Scroll depth: 25 / 50 / 75 / 100 %
  const marks = [25, 50, 75, 100];
  let fired = 0;
  let ticking = false;

  const checkDepth = () => {
    ticking = false;
    const doc = document.documentElement;
    const scrollable = doc.scrollHeight - window.innerHeight;
    if (scrollable <= 0) return;
    const pct = ((window.scrollY || doc.scrollTop) / scrollable) * 100;
    while (fired < marks.length && pct >= marks[fired]) {
      const depth = marks[fired++];
      plausibleEvent('Scroll_Depth', { depth: depth + '%' });
      if (depth === 75) pixelEvent('ViewContent', { content_name: 'engaged_scroll' });
    }
  };

  window.addEventListener('scroll', () => {
    if (!ticking) { ticking = true; requestAnimationFrame(checkDepth); }
  }, { passive: true });
  checkDepth(); // catch short pages already fully visible

  // Time on page: 15 / 30 / 60 / 120 s milestones, timers cleared on leave.
  const seconds = [15, 30, 60, 120];
  const timers = seconds.map(s =>
    setTimeout(() => plausibleEvent('Time_On_Page', { seconds: s + 's' }), s * 1000)
  );
  window.addEventListener('pagehide', () => timers.forEach(clearTimeout), { once: true });
}

const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ─── LANGUAGE ───────────────────────────────────── */

// Each page's language is baked in at build time (correct <html lang>,
// content, meta tags already in the static HTML) -- no runtime detection or
// in-place content swap anymore. This just reads which page we're on so
// t() picks the right dynamic strings (form feedback, lang-picker label).
function currentLangFromPage() {
  const htmlLang = (document.documentElement.lang || 'en').toLowerCase();
  if (htmlLang.startsWith('es')) return 'es';
  if (htmlLang.startsWith('pt')) return 'pt';
  return 'en';
}

function initLanguage() {
  currentLang = currentLangFromPage();

  const labelEl = document.getElementById('lang-label');
  if (labelEl) labelEl.textContent = t('lang_label');

  document.querySelectorAll('#lang-dropdown [role="option"], .nav-mobile-lang button').forEach(el => {
    const active = el.dataset.lang === currentLang;
    el.setAttribute('aria-selected', active ? 'true' : 'false');
    el.classList.toggle('active', active);
  });
}

function initLangPicker() {
  const btn      = document.getElementById('lang-btn');
  const dropdown = document.getElementById('lang-dropdown');
  if (!btn || !dropdown) return;

  btn.addEventListener('click', e => {
    e.stopPropagation();
    const open = dropdown.classList.toggle('open');
    btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  document.addEventListener('click', () => {
    dropdown.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
  });

  function selectLang(lang) {
    plausibleEvent('Language_Changed', { language: lang });
    try { localStorage.setItem('volum_lang', lang); } catch (e) {}
    dropdown.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');

    // Each locale is its own static page now (real navigation, not a
    // content swap) -- keeps the address bar, OG tags, and hreflang correct
    // for both users and crawlers.
    const paths = { en: '/', es: '/es/', pt: '/pt/' };
    if (paths[lang] && lang !== currentLang) {
      window.location.href = paths[lang];
    }
  }

  document.querySelectorAll('[data-lang]').forEach(el => {
    el.addEventListener('click', e => {
      e.stopPropagation();
      selectLang(el.dataset.lang);
    });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectLang(el.dataset.lang);
      }
    });
  });
}

/* ─── NAVBAR SCROLL ──────────────────────────────── */

function initNavbar() {
  const navbar = document.getElementById('navbar');
  if (!navbar) return;
  const onScroll = () => {
    navbar.classList.toggle('scrolled', window.scrollY > 20);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();
}

/* ─── HAMBURGER MENU ─────────────────────────────── */

function initHamburger() {
  const btn      = document.getElementById('hamburger');
  const menu     = document.getElementById('nav-mobile');
  const langDrop = document.getElementById('lang-dropdown');
  if (!btn || !menu) return;

  function open() {
    menu.classList.add('open');
    btn.setAttribute('aria-expanded', 'true');
    btn.setAttribute('aria-label', 'Close menu');
    if (langDrop) { langDrop.setAttribute('aria-hidden', 'true'); langDrop.setAttribute('tabindex', '-1'); }
  }
  function close() {
    menu.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', 'Open menu');
    if (langDrop) { langDrop.removeAttribute('aria-hidden'); langDrop.removeAttribute('tabindex'); }
  }
  function toggle() { menu.classList.contains('open') ? close() : open(); }

  btn.addEventListener('click', toggle);

  document.addEventListener('click', (e) => {
    if (!btn.contains(e.target) && !menu.contains(e.target)) close();
  });

  menu.querySelectorAll('a').forEach(link => link.addEventListener('click', close));
}

/* ─── SCROLL REVEAL ──────────────────────────────── */

function initScrollReveal() {
  if (reduceMotion) return;

  const staggerGroups = [
    '.features-grid .feature-card',
    '.steps-grid .step',
    '.stats-grid .stat-item',
    '.mockup-grid .phone-frame',
  ];

  const singles = [
    '.features .eyebrow',
    '.features h2',
    '.volume-statement .eyebrow',
    '.volume-statement h2',
    '.volume-body',
    '.how-it-works .eyebrow',
    '.how-it-works h2',
    '.real-numbers .eyebrow',
    '.real-numbers h2',
    '.real-numbers .section-sub',
    '.download-section .eyebrow',
  ];

  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add('visible');
        obs.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15 });

  singles.forEach(sel => {
    const el = document.querySelector(sel);
    if (el) { el.classList.add('reveal'); obs.observe(el); }
  });

  staggerGroups.forEach(sel => {
    document.querySelectorAll(sel).forEach((el, i) => {
      el.classList.add('reveal');
      el.style.transitionDelay = (i * 90) + 'ms';
      obs.observe(el);
    });
  });
}

/* ─── VOLUME FORMULA REVEAL ──────────────────────── */

function initFormulaReveal() {
  const formula = document.querySelector('.volume-formula');
  if (!formula) return;

  const spans = formula.querySelectorAll('span');

  if (reduceMotion) {
    spans.forEach(s => { s.style.opacity = '1'; });
    return;
  }

  spans.forEach(s => {
    s.style.opacity = '0';
    s.style.display = 'inline-block';
  });

  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) {
        formula.classList.add('revealed');
        obs.unobserve(formula);
      }
    });
  }, { threshold: 0.6 });

  obs.observe(formula);
}

/* ─── COUNT-UP ANIMATION ─────────────────────────── */

function initCountUp() {
  const els = document.querySelectorAll('.stat-number[data-target]');
  if (!els.length) return;

  if (reduceMotion) {
    els.forEach(el => {
      el.textContent = parseInt(el.dataset.target, 10).toLocaleString();
    });
    return;
  }

  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (!entry.isIntersecting) return;
      obs.unobserve(entry.target);
      const el     = entry.target;
      const target = parseInt(el.dataset.target, 10);
      const dur    = 800;
      const start  = performance.now();

      function tick(now) {
        const progress = Math.min((now - start) / dur, 1);
        const ease     = 1 - Math.pow(1 - progress, 3);
        el.textContent = Math.floor(ease * target).toLocaleString();
        if (progress < 1) {
          requestAnimationFrame(tick);
        } else {
          el.textContent = target.toLocaleString();
          el.classList.add('stat-glow');
          setTimeout(() => el.classList.remove('stat-glow'), 900);
        }
      }
      requestAnimationFrame(tick);
    });
  }, { threshold: 0.5 });

  els.forEach(el => obs.observe(el));
}

/* ─── STEP LOOP CYCLE ────────────────────────────── */

function initStepLoop() {
  const steps = document.querySelectorAll('.steps-grid .step');
  const grid  = document.getElementById('steps-grid');
  if (!steps.length || reduceMotion) return;

  const isMobile = window.innerWidth < 768;

  let fill = null;
  if (!isMobile) {
    fill = document.createElement('div');
    fill.className = 'step-connector-fill';
    fill.setAttribute('aria-hidden', 'true');
    grid.appendChild(fill);
  }

  const fillScale = [0, 0.5, 1];
  let current = 0;
  let paused  = false;

  function activate(i) {
    steps.forEach((s, idx) => s.classList.toggle('loop-active', idx === i));
    if (!fill) return;
    if (i === 0) {
      fill.style.transition = 'none';
      fill.style.transform  = 'scaleX(0)';
      requestAnimationFrame(() => requestAnimationFrame(() => {
        fill.style.transition = '';
      }));
    } else {
      fill.style.transform = `scaleX(${fillScale[i]})`;
    }
  }

  activate(0);

  setInterval(() => {
    if (!paused) {
      current = (current + 1) % steps.length;
      activate(current);
    }
  }, 2500);

  grid.addEventListener('mouseenter',  () => { paused = true; });
  grid.addEventListener('mouseleave',  () => { paused = false; });
  grid.addEventListener('touchstart',  () => { paused = true; },  { passive: true });
  grid.addEventListener('touchend',    () => { paused = false; }, { passive: true });

  steps.forEach((step, i) => {
    step.addEventListener('click', () => { current = i; activate(i); });
  });
}


/* ─── PLAUSIBLE NAV EVENTS ───────────────────────── */

const pillarsSeen = new Set();

function storeClick(store, slot) {
  plausibleEvent('Store_Click', { store: store, slot: slot, pillars_seen: pillarsSeen.size });
  // Standard Lead event so Meta ads can optimize toward store clicks.
  pixelEvent('Lead', { content_name: 'store_click', store: store, slot: slot });
  // Per-platform + combined custom events for Meta custom conversions.
  // The nav "Download" button only scrolls, so it is not a store click here.
  const perStore = store === 'play' ? 'PlayStoreClick' : store === 'appstore' ? 'AppStoreClick' : null;
  if (perStore) {
    const props = { store: store, slot: slot };
    pixelEvent(perStore, props, true);
    pixelEvent('StoreButtonClick', props, true);
  }
}

function initStoreLinks() {
  document.querySelectorAll('a[href*="play.google.com"]').forEach(link => {
    link.addEventListener('click', () => storeClick('play', link.dataset.slot || 'unknown'));
  });
  document.querySelectorAll('a[href*="apps.apple.com"]').forEach(link => {
    link.addEventListener('click', () => storeClick('appstore', link.dataset.slot || 'unknown'));
  });
  // Nav "Download" button only scrolls to the hero badges.
  document.querySelectorAll('a[href="#download"]').forEach(link => {
    link.addEventListener('click', () => storeClick('nav', link.dataset.slot || 'nav'));
  });
}


// Per-feature headline + example chip (text only; layout unchanged). Fades out, swaps, fades in.
function swapHeroText(btn, i) {
  const h = document.querySelector('.hero-headline');
  const chip = document.querySelector('.hero-chip');
  const fade = (el, fn) => {
    if (!el) return;
    el.style.animation = 'none';
    el.style.transition = 'opacity 150ms ease';
    el.style.opacity = '0';
    setTimeout(() => { fn(); el.style.opacity = '1'; }, reduceMotion ? 0 : 160);
  };
  if (btn.dataset.h1) {
    fade(h, () => {
      h.textContent = '';
      h.appendChild(document.createTextNode(btn.dataset.h1));
      h.appendChild(document.createElement('br'));
      const hl = document.createElement('span');
      hl.className = 'hl';
      hl.textContent = btn.dataset.h2;
      h.appendChild(hl);
    });
  }
  if (btn.dataset.ca) {
    fade(chip, () => {
      chip.textContent = '';
      const em = document.createElement('em');
      em.textContent = btn.dataset.ca;
      chip.appendChild(em);
      chip.appendChild(document.createTextNode(' '));
      if (i === 0) {
        const up = document.createElement('span');
        up.className = 'hero-chip-up';
        up.setAttribute('aria-hidden', 'true');
        up.textContent = '\u25B2';
        chip.appendChild(up);
        chip.appendChild(document.createTextNode(' '));
      }
      chip.appendChild(document.createTextNode(btn.dataset.cb));
    });
  }
}

// Hero pillars: 6 buttons under the CTAs drive the hero phone + caption.
// One slow auto pass (only while visible, never after any touch), then it waits for the visitor.
function initHeroPillars() {
  const wrap = document.querySelector('.hero-pillars');
  const frame = document.querySelector('.hero-screen-front');
  if (!wrap || !frame) return;
  const btns = Array.from(wrap.querySelectorAll('.hero-pbtn'));
  const cap = wrap.querySelector('.hero-pcap');
  const pauseBtn = wrap.querySelector('.hero-ppause');
  if (btns.length !== 6 || !cap) return;
  const capStrong = cap.querySelector('strong'), capNote = cap.querySelector('span');
  const names = ['ai-coach', 'programs', 'privacy', 'build-your-own', 'watch', 'clean-design'];
  const lang = document.documentElement.lang || 'en';
  const shots = [];
  const base = frame.querySelector('img');
  if (!base) return;
  base.classList.add('hero-shot', 'is-on');
  shots[0] = base;
  let active = 0, userTouched = false, paused = reduceMotion, passDone = false, heroVisible = false;
  let timer = null, loaded = false, viewTimer = null;
  const baseAlt = base.getAttribute('alt');
  btns.forEach((b, i) => {
    b.setAttribute('role', 'button');
    b.setAttribute('aria-pressed', i === 0 ? 'true' : 'false');
  });
  const setPauseUi = () => {
    if (!pauseBtn) return;
    pauseBtn.textContent = paused ? '\u25B6' : '\u275A\u275A';
    const label = paused ? pauseBtn.dataset.labelPlay : pauseBtn.dataset.labelPause;
    pauseBtn.setAttribute('aria-label', label); pauseBtn.title = label;
    pauseBtn.setAttribute('aria-pressed', paused ? 'true' : 'false');
  };
  if (pauseBtn && !reduceMotion) { pauseBtn.hidden = false; setPauseUi(); }

  function loadShots() {
    if (loaded) return;
    loaded = true;
    btns.forEach((b, i) => {
      if (i === 0) return;
      const img = new Image();
      img.className = 'hero-shot';
      img.decoding = 'async';
      img.alt = b.dataset.alt || '';
      img.width = 540; img.height = 900;
      img.src = b.dataset.img;
      shots[i] = img;
      frame.appendChild(img);
    });
  }

  function show(i, via) {
    if (i === active) return;
    if (!shots[i]) loadShots();
    const prev = active;
    active = i;
    btns.forEach((b, k) => {
      b.classList.toggle('is-active', k === i);
      b.setAttribute('aria-pressed', k === i ? 'true' : 'false');
    });
    if (shots[prev]) shots[prev].classList.remove('is-on');
    if (shots[i]) shots[i].classList.add('is-on');
    const row = btns[i].parentElement;
    if (row && row.scrollWidth > row.clientWidth) {
      row.scrollTo({ left: btns[i].offsetLeft - (row.clientWidth - btns[i].offsetWidth) / 2, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    const stage = frame.parentElement;
    if (stage) stage.classList.toggle('is-other', i !== 0);
    cap.dataset.i = String(i);
    swapHeroText(btns[i], i);
    capStrong.textContent = btns[i].dataset.cap;
    capNote.textContent = btns[i].dataset.note;
    cap.classList.remove('is-swap'); void cap.offsetWidth; cap.classList.add('is-swap');
    if (via !== 'auto') { /* announce only after a real tap */ cap.setAttribute('aria-live', 'polite'); }
    markViewed(i, via);
  }

  function markViewed(i, via) {
    clearTimeout(viewTimer);
    if (!heroVisible) return;
    viewTimer = setTimeout(() => {
      const auto = via === 'auto';
      if (!auto) pillarsSeen.add(names[i]);
      plausibleEvent('Pillar_Viewed', { pillar: names[i], via: auto ? 'hero_auto' : 'hero_' + via, placement: 'hero', language: lang });
    }, 1000);
  }

  function stopAuto() {
    userTouched = true;
    clearTimeout(timer); timer = null;
  }

  function step() {
    timer = null;
    if (paused || userTouched || passDone || !heroVisible) return;
    const next = active + 1;
    if (next >= btns.length) {
      passDone = true;
      show(0, 'auto');
      plausibleEvent('Hero_Pass_Done', { language: lang });
      return;
    }
    show(next, 'auto');
    arm();
  }

  function arm() {
    if (timer || paused || userTouched || passDone || !heroVisible || reduceMotion) return;
    timer = setTimeout(step, 2600);
  }

  btns.forEach((b, i) => {
    b.addEventListener('click', (e) => {
      e.preventDefault();
      stopAuto();
      show(i, 'chip');
      plausibleEvent('Pillar_Tapped', { pillar: names[i], via: 'hero_chip', placement: 'hero', language: lang });
    });
  });
  ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(ev => wrap.addEventListener(ev, stopAuto, { passive: true }));
  frame.addEventListener('pointerdown', stopAuto, { passive: true });

  if (pauseBtn) {
    pauseBtn.addEventListener('click', () => {
      paused = !paused;
      setPauseUi();
      if (paused) { clearTimeout(timer); timer = null; }
      else if (!userTouched) { arm(); }
    });
  }

  const hero = document.querySelector('.hero');
  new IntersectionObserver((es) => {
    heroVisible = es[0].isIntersecting;
    if (heroVisible) { markViewed(active, 'view'); if (loaded) setTimeout(arm, 1500); }
    else { clearTimeout(timer); timer = null; clearTimeout(viewTimer); if (!passDone && !userTouched) stopAuto(); }
  }, { threshold: 0.35 }).observe(hero);

  const kick = () => { loadShots(); if (heroVisible && !reduceMotion) setTimeout(arm, 1500); };
  if (document.readyState === 'complete') setTimeout(kick, 300);
  else window.addEventListener('load', () => setTimeout(kick, 300), { once: true });
}

// Pillars (core features): chips + swipe track (manual; the auto pass lives in the hero).
// Events: Section_Viewed, Pillar_Viewed (on screen >= 1 s), Pillar_Tapped (real tap/swipe only).
function initPillars() {
  const sec = document.getElementById('features');
  if (!sec || !sec.classList.contains('pillars')) return;
  const track = sec.querySelector('.pillars-track');
  const panels = Array.from(sec.querySelectorAll('.pillar-panel'));
  const chips = Array.from(sec.querySelectorAll('.pillar-chip'));
  if (!track || !panels.length || chips.length !== panels.length) return;
  sec.classList.add('pillars-js');

  const names = panels.map(p => p.dataset.pillar);
  const lang = document.documentElement.lang || 'en';
  let active = 0, visible = false;
  let programmatic = false, viewTimer = null, progTimer = null;

  function markViewed(i, via) {
    clearTimeout(viewTimer);
    if (!visible) return;
    viewTimer = setTimeout(() => {
      if (pillarsSeen.has(names[i])) return;
      pillarsSeen.add(names[i]);
      plausibleEvent('Pillar_Viewed', { pillar: names[i], via: via, placement: 'features', language: lang });
    }, 1000);
  }

  function setActive(i, via) {
    if (i === active) return;
    active = i;
    chips.forEach((c, k) => {
      const on = k === i;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-selected', on ? 'true' : 'false');
      c.tabIndex = on ? 0 : -1;
    });
    const bar = chips[i].parentElement;
    if (bar && bar.scrollWidth > bar.clientWidth) {
      bar.scrollTo({ left: chips[i].offsetLeft - (bar.clientWidth - chips[i].offsetWidth) / 2, behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    markViewed(i, via);
  }

  function goTo(i, byUser) {
    programmatic = true;
    clearTimeout(progTimer);
    progTimer = setTimeout(() => { programmatic = false; }, 1400);
    track.scrollTo({ left: i * track.clientWidth, behavior: reduceMotion ? 'auto' : 'smooth' });
    setActive(i, byUser ? 'tap' : 'auto');
  }

  chips.forEach((chip, i) => {
    chip.addEventListener('click', () => {
      goTo(i, true);
      plausibleEvent('Pillar_Tapped', { pillar: names[i], via: 'chip', placement: 'features', language: lang });
    });
    chip.addEventListener('keydown', (e) => {
      const keys = { ArrowRight: 1, ArrowLeft: -1, Home: 'first', End: 'last' };
      if (!(e.key in keys)) return;
      e.preventDefault();
      let t = e.key === 'Home' ? 0 : e.key === 'End' ? chips.length - 1 : (i + keys[e.key] + chips.length) % chips.length;
      chips[t].focus();
      chips[t].click();
    });
  });

  // A real swipe: scrolled by the visitor, not by goTo().
  let raf = 0;
  track.addEventListener('scroll', () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const i = Math.max(0, Math.min(panels.length - 1, Math.round(track.scrollLeft / track.clientWidth)));
      if (programmatic || i === active) return;
      plausibleEvent('Pillar_Tapped', { pillar: names[i], via: 'swipe', placement: 'features', language: lang });
      setActive(i, 'swipe');
    });
  }, { passive: true });
  window.addEventListener('resize', () => { track.scrollTo({ left: active * track.clientWidth, behavior: 'auto' }); });

  let firstView = true;
  new IntersectionObserver((es) => {
    visible = es[0].isIntersecting;
    if (visible) {
      if (firstView) { firstView = false; plausibleEvent('Section_Viewed', { section: 'pillars', language: lang }); }
      markViewed(active, 'view');
    } else {
      clearTimeout(viewTimer);
    }
  }, { threshold: 0.4 }).observe(sec);
}

// Sticky download bar (mobile): appears after the hero scrolls away, hides over the
// bottom download section and while the cookie banner is open.
function initStickyCta() {
  const bar = document.getElementById('sticky-cta');
  const hero = document.querySelector('.hero');
  const bottom = document.getElementById('get-app');
  if (!bar || !hero || !('IntersectionObserver' in window)) return;
  bar.hidden = false;
  let heroVisible = true, bottomVisible = false;
  const consent = document.getElementById('consent-banner');
  const update = () => {
    const consentOpen = consent && !consent.hidden;
    bar.classList.toggle('show', !heroVisible && !bottomVisible && !consentOpen);
  };
  new IntersectionObserver(es => { heroVisible = es[0].isIntersecting; update(); }).observe(hero);
  if (bottom) new IntersectionObserver(es => { bottomVisible = es[0].isIntersecting; update(); }).observe(bottom);
  if (consent) new MutationObserver(update).observe(consent, { attributes: true, attributeFilter: ['hidden'] });
}

// Put the visitor's own store first. Both badges always stay visible, and
// desktop keeps the default order, so a wrong guess costs nothing.
function initStoreOrder() {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  if (isIos) document.documentElement.classList.add('os-ios');
  else if (isAndroid) document.documentElement.classList.add('os-android');
}

/* ─── TESTIMONIAL CARDS ──────────────────────────── */

function initTestimonialCards() {
  document.querySelectorAll('.testimonial-card[data-href]').forEach(card => {
    card.addEventListener('click', e => {
      if (!e.target.closest('a')) {
        window.open(card.dataset.href, '_blank', 'noopener');
      }
    });
  });
}

/* ─── PODIUM CAROUSEL (mobile) ───────────────────── */

function initPodiumCarousel() {
  if (window.innerWidth >= 768) return;
  const deck   = document.querySelector('.podium-deck');
  const center = document.querySelector('.podium-center');
  if (!deck || !center) return;

  const cards = deck.querySelectorAll('.podium-card');

  function updateActive() {
    const deckMid = deck.getBoundingClientRect().left + deck.clientWidth / 2;
    let closest = null, minDist = Infinity;
    cards.forEach(card => {
      const r = card.getBoundingClientRect();
      const dist = Math.abs(r.left + r.width / 2 - deckMid);
      if (dist < minDist) { minDist = dist; closest = card; }
    });
    cards.forEach(card => card.classList.toggle('active', card === closest));
  }

  requestAnimationFrame(() => {
    deck.scrollLeft = center.offsetLeft - (deck.clientWidth - center.clientWidth) / 2;
    updateActive();
  });

  deck.addEventListener('scroll', updateActive, { passive: true });
}

/* ─── HERO VOLUME COUNTER ───────────────────────── */

function initHeroCounter() {
  const el = document.querySelector('.hero-datacard-num[data-countup]');
  if (!el) return;
  const target = parseInt(el.dataset.countup, 10);
  if (reduceMotion) { el.textContent = target.toLocaleString(); return; }
  const dur = 1500, start = performance.now();
  function tick(now) {
    const p = Math.min((now - start) / dur, 1);
    const ease = 1 - Math.pow(1 - p, 3);
    el.textContent = Math.floor(ease * target).toLocaleString();
    if (p < 1) requestAnimationFrame(tick);
    else el.textContent = target.toLocaleString();
  }
  requestAnimationFrame(tick);
}

function initMidBars() {
  const sec = document.querySelector('.mid-cta');
  if (!sec || !sec.querySelector('.mcd-bars')) return;
  if (reduceMotion) { sec.classList.add('charged'); return; }
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) { sec.classList.add('charged'); obs.unobserve(sec); }
    });
  }, { threshold: 0.4 });
  obs.observe(sec);
}

/* ─── VOLUME CHART DRAW ──────────────────────────── */

function initVolumeChart() {
  const chart = document.getElementById('volume-chart');
  if (!chart) return;
  if (reduceMotion) { chart.classList.add('drawn'); return; }
  const obs = new IntersectionObserver((entries) => {
    entries.forEach(entry => {
      if (entry.isIntersecting) { chart.classList.add('drawn'); obs.unobserve(chart); }
    });
  }, { threshold: 0.3 });
  obs.observe(chart);
}

/* ─── INIT ───────────────────────────────────────── */

document.addEventListener('DOMContentLoaded', () => {
  initLanguage();
  initLangPicker();
  initNavbar();
  initHamburger();
  initEngagement();
  initConsentBanner();

  initStoreOrder();
  initStoreLinks();
  initStickyCta();
  initHeroPillars();
  initPillars();

  initPodiumCarousel();
  initScrollReveal();
  initFormulaReveal();
  initCountUp();
  initHeroCounter();
  initVolumeChart();
  initMidBars();
  initStepLoop();
  initTestimonialCards();
});
