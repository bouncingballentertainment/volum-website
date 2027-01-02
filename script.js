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

  document.querySelectorAll('#lang-dropdown [data-lang]').forEach(el => {
    const active = el.dataset.lang === currentLang;
    if (active) el.setAttribute('aria-current', 'true'); else el.removeAttribute('aria-current');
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

  // The language options are real links to /, /es/, /pt/ (each locale is its own static page),
  // so navigation, the address bar and crawlers work without JavaScript. Here we only track the choice.
  document.querySelectorAll('#lang-dropdown [data-lang]').forEach(el => {
    el.addEventListener('click', e => {
      e.stopPropagation();
      const lang = el.dataset.lang;
      dropdown.classList.remove('open');
      btn.setAttribute('aria-expanded', 'false');
      if (lang === currentLang) { e.preventDefault(); return; }
      plausibleEvent('Language_Changed', { language: lang });
      try { localStorage.setItem('volum_lang', lang); } catch (err) {}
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
    btn.setAttribute('aria-label', btn.dataset.labelClose || 'Close menu');
    if (langDrop) { langDrop.setAttribute('aria-hidden', 'true'); langDrop.setAttribute('tabindex', '-1'); }
  }
  function close() {
    menu.classList.remove('open');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-label', btn.dataset.labelOpen || 'Open menu');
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

/* ─── PLAUSIBLE NAV EVENTS ───────────────────────── */

const pillarsSeen = new Set();
let heroApi = null; // set by initHeroPillars, used by initAppPreview
// Capsule ids (0 AI Coach, 1 Programs, 2 Your data, 3 Build yours, 4 Watch, 5 Clean design) in the order shown:
// build a workout -> use it -> extras. Everything else stays keyed by id.
const CAP_ORDER = [3, 1, 4, 5, 0, 2];
const capNext = (id, d) => CAP_ORDER[(CAP_ORDER.indexOf(id) + (d || 1) + 6) % 6];

function storeClick(store, slot) {
  plausibleEvent('Store_Click', { store: store, slot: slot, pillars_seen: pillarsSeen.size });
  // The nav "Download" button only scrolls, so it is not a real store click: no Meta events.
  if (store === 'nav') return;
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


// Campaign visitors (?utm_campaign=...): lead with a beginner message and tag every store
// link so installs trace back to the source. The value is the data-* prefix on .hero.
//   building_gym: QR on the building gym sign.
//   newyear27:    New Year 2027 Meta ads.
const HERO_CAMPAIGNS = { building_gym: 'gym', newyear27: 'ny' };
function initCampaignVisitor() {
  let campaign, prefix;
  try {
    campaign = new URLSearchParams(location.search).get('utm_campaign');
    prefix = Object.prototype.hasOwnProperty.call(HERO_CAMPAIGNS, campaign) && HERO_CAMPAIGNS[campaign];
  } catch (e) { return; }
  if (!prefix) return;
  document.documentElement.classList.add('from-campaign');
  const hero = document.querySelector('.hero');
  if (hero) {
    const text = (name) => hero.dataset[prefix + name];
    const eyebrow = hero.querySelector('.hero-eyebrow');
    if (eyebrow && text('Eyebrow')) eyebrow.textContent = text('Eyebrow');
    const sub = hero.querySelector('.hero-sub');
    if (sub && text('Sub')) sub.textContent = text('Sub');
    if (text('H1') && text('H2')) {
      hero.querySelectorAll('.hero-headline .hh-desk, .hero-headline .hh-phone').forEach(h => {
        h.textContent = '';
        h.appendChild(document.createTextNode(text('H1')));
        h.appendChild(document.createElement('br'));
        const hl = document.createElement('span');
        hl.className = 'hl';
        hl.textContent = text('H2');
        h.appendChild(hl);
      });
    }
  }
  document.querySelectorAll('a[href*="play.google.com"]').forEach(a => {
    a.href = a.href.replace(/utm_campaign%3D[A-Za-z0-9_]+/, 'utm_campaign%3D' + campaign);
  });
  document.querySelectorAll('a[href*="apps.apple.com"]').forEach(a => {
    const u = new URL(a.href);
    u.searchParams.set('ct', campaign);
    a.href = u.toString();
  });
}

// Per-feature headline + example chip (text only; layout unchanged). Fades out, swaps, fades in.
function swapHeroText(btn, i) {
  // Two copies of the headline: .hh-phone (always 2 fixed lines) on phones, .hh-desk on desktop.
  const h = document.querySelector('.hero-headline ' + (window.matchMedia('(max-width: 768px)').matches ? '.hh-phone' : '.hh-desk'));
  const chip = document.querySelector('.hero-chip');
  const fade = (el, fn) => {
    if (!el) return;
    el.style.animation = 'none';
    el.style.transition = 'opacity 150ms ease';
    el.style.opacity = '0';
    setTimeout(() => { fn(); el.style.opacity = '1'; }, reduceMotion ? 0 : 160);
  };
  if (btn.dataset.h1 && h && !document.documentElement.classList.contains('from-campaign')) {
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

// Hero pillars: 6 buttons under the CTAs drive the hero phone.
// One slow auto pass (only while visible, never after any touch), then it waits for the visitor.
function initHeroPillars() {
  const wrap = document.querySelector('.hero-pillars');
  const frame = document.querySelector('.hero-screen-front');
  if (!wrap || !frame) return;
  const btns = Array.from(wrap.querySelectorAll('.hero-pbtn')).sort((a, b) => a.dataset.i - b.dataset.i); // indexed by capsule id; the page shows them in CAP_ORDER
  const pauseBtn = wrap.querySelector('.hero-ppause');
  if (btns.length !== 6) return;
  const names = ['ai-coach', 'programs', 'privacy', 'build-your-own', 'watch', 'clean-design'];
  const lang = document.documentElement.lang || 'en';
  const shots = [];
  const base = frame.querySelector('img');
  if (!base) return;
  base.classList.add('hero-shot', 'is-on');
  shots[CAP_ORDER[0]] = base;
  let active = CAP_ORDER[0], userTouched = false, paused = reduceMotion, passDone = false, heroVisible = false;
  // Desktop without the live phone: capsules are hidden, so the hero stays on one static phone (no auto pass).
  if (window.matchMedia('(min-width: 769px)').matches && !document.querySelector('.hero').classList.contains('hero-desk-live')) userTouched = true;
  if (document.documentElement.classList.contains('from-campaign')) userTouched = true; // keep the campaign headline: no auto pass
  let timer = null, loaded = false, viewTimer = null;
  const baseAlt = base.getAttribute('alt');
  btns.forEach((b, i) => {
    b.setAttribute('role', 'button');
    b.setAttribute('aria-pressed', i === CAP_ORDER[0] ? 'true' : 'false');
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
    if (loaded || (heroApi && heroApi.desk)) return;
    loaded = true;
    btns.forEach((b, i) => {
      if (i === CAP_ORDER[0]) return;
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
    swapHeroText(btns[i], i);
    markViewed(i, via);
  }

  function markViewed(i, via) {
    clearTimeout(viewTimer);
    if (!heroVisible || via === 'sync') return;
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
    const pos = CAP_ORDER.indexOf(active) + 1;
    if (pos >= btns.length) {
      passDone = true;
      show(CAP_ORDER[0], 'auto');
      plausibleEvent('Hero_Pass_Done', { language: lang });
      return;
    }
    show(CAP_ORDER[pos], 'auto');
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
      if (heroApi && heroApi.onChip) heroApi.onChip(i);
      plausibleEvent('Pillar_Tapped', { pillar: names[i], via: 'hero_chip', placement: 'hero', language: lang });
    });
  });
  ['pointerdown', 'touchstart', 'keydown', 'wheel'].forEach(ev => wrap.addEventListener(ev, stopAuto, { passive: true }));
  wrap.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const k = btns.indexOf(document.activeElement); if (k < 0) return;
    e.preventDefault(); const n = capNext(k, e.key === 'ArrowRight' ? 1 : 5); btns[n].focus(); btns[n].click();
  });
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
  heroApi = { active: () => active, stop: stopAuto, show: (i) => show(i, 'sync'), btns: btns };
}
/* ─── APP PREVIEW (phone only) ─────────────────────────────────────────
   The hero phone turns into a tappable copy of the app while the visitor scrolls.
   Screens are drawn in HTML at the app's real 411dp width and scaled down by CSS.
   Text comes from i18n/ap.<lang>.json (embedded as #apStrings); chip labels, headings and
   lead text are reused from the hero capsules and #features panels. */
function initAppPreview() {
  const hero = document.querySelector('.hero');
  const front = hero && hero.querySelector('.hero-screen-front');
  const liveEl = document.getElementById('apLive'), after = document.getElementById('apAfter'), dataEl = document.getElementById('apStrings');
  if (!hero || !front || !liveEl || !after || !dataEl || !heroApi) return;
  let T;
  try { T = JSON.parse(dataEl.textContent); } catch (e) { return; }
  const mq = window.matchMedia('(max-width: 768px)');
  const dq = window.matchMedia('(min-width: 769px)');
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  const lang = document.documentElement.lang || 'en';
  const NAMES = ['ai-coach', 'programs', 'privacy', 'build-your-own', 'watch', 'clean-design'];
  const START = [1, 0, 1, 0, 0, 0];
  const $ = (id) => document.getElementById(id);
  const U = T.ui, MLABEL = T.mu;
  const fmt = (n) => Number(n).toLocaleString(T.loc, { maximumFractionDigits: 1 });
  const fill = (s, o) => s.replace(/\{(\w+)\}/g, (m, k) => (k in o ? o[k] : m));
  const labels = heroApi.btns.map((b) => b.textContent.trim());
  const panels = [1, 2, 3, 4, 5, 6].map((n) => document.querySelector('#pillar-panel-' + n + ' .pillar-copy'));
  const scr = document.createElement('div'); scr.className = 'ap-screen'; scr.setAttribute('role', 'region'); scr.setAttribute('aria-label', (document.getElementById('apStage') || {}).getAttribute ? document.getElementById('apStage').getAttribute('aria-label') || 'Volum' : 'Volum');
  const toastEl = document.createElement('div'); toastEl.className = 'ap-toast'; toastEl.setAttribute('role', 'status');
  const badgeEl = document.createElement('div'); badgeEl.className = 'ap-demo-badge'; badgeEl.textContent = T.demo_badge || '';
  liveEl.appendChild(scr); liveEl.appendChild(toastEl);
  // The "not the real app" label straddles the phone's top edge, so it never covers a screen.
  if (T.demo_badge) hero.querySelector('.hero-stage').appendChild(badgeEl);
  const tried = new Set();
  let tapCount = 0; // after 3 taps the toast offers the real app
  toastEl.addEventListener('click', () => { if (toastEl.classList.contains('cta')) { const c = document.getElementById('apCta'); if (c) c.scrollIntoView({ block: 'center', behavior: 'smooth' }); } });
  let chipUsed = false; // every capsule pulses until the visitor taps one for the first time
  // Mobile: a bouncing "Scroll" pill until the visitor has seen the capsule row once.
  const scrollEl = document.createElement('div'); scrollEl.className = 'ap-scroll-hint'; scrollEl.setAttribute('aria-hidden', 'true');
  scrollEl.innerHTML = '<i></i>';
  let scrollSeen = false;
  function updScroll() {
    if (scrollSeen || !T.scroll_hint) return;
    const row = document.getElementById('apChips');
    const live = mq.matches && hero.classList.contains('is-live') && row && row.offsetParent !== null;
    if (live && row.getBoundingClientRect().top < window.innerHeight * 0.75) { scrollSeen = true; scrollEl.classList.remove('on'); return; }
    scrollEl.classList.toggle('on', !!live);
  }
  if (T.scroll_hint) { document.body.appendChild(scrollEl); window.addEventListener('scroll', updScroll, { passive: true }); window.addEventListener('resize', updScroll); setInterval(updScroll, 800); }
  let deskOn = false, endWasOn = false, built = false, started = false, isLive = false, ticking = false, st, maxStep = 0, toastTimer, kf = false;

  /* ---------- capsule loop: tap capsule -> phone centered -> last screen -> back to the capsules ---------- */
  const NAV_H = 64;
  let loopActive = false, loopTimer = null, progUntil = 0, wasLast = false;
  // Hint: ring pulses until the first tap on a screen; a small "Tap" pill shows after ~2.5s idle.
  let idleTimer = null, lastHintKey = '';
  function armHint() {
    clearTimeout(idleTimer);
    liveEl.classList.remove('ap-tapped', 'ap-idle');
    idleTimer = setTimeout(() => liveEl.classList.add('ap-idle'), mq.matches ? 1000 : 2500);
  }
  // Phones: gently scroll the content inside the phone down and back once per screen, so people see it scrolls.
  let nudgeTimer = null, nudgeRaf = 0, nudgeEl = null;
  function stopNudge() { clearTimeout(nudgeTimer); cancelAnimationFrame(nudgeRaf); if (nudgeEl) { nudgeEl.removeEventListener('touchstart', stopNudge); nudgeEl.removeEventListener('wheel', stopNudge); } nudgeEl = null; }
  function armNudge() {
    stopNudge();
    if (!mq.matches || reduceMotion) return;
    nudgeTimer = setTimeout(() => {
      const el = Array.from(scr.querySelectorAll('.ap-scroll, .ap-list, .ap-plan.sc')).find((e) => e.scrollHeight > e.clientHeight + 20);
      if (!el || el.scrollTop > 0) return;
      nudgeEl = el; el.addEventListener('touchstart', stopNudge, { passive: true }); el.addEventListener('wheel', stopNudge, { passive: true });
      const amp = Math.min(46, el.scrollHeight - el.clientHeight), t0 = performance.now(), dur = 1500;
      const step = (now) => {
        const k = Math.min(1, (now - t0) / dur);
        el.scrollTop = amp * Math.sin(Math.PI * k) * (k < 1 ? 1 : 0);
        if (k < 1) nudgeRaf = requestAnimationFrame(step); else { el.scrollTop = 0; stopNudge(); }
      };
      nudgeRaf = requestAnimationFrame(step);
    }, 1300);
  }
  const scrollToY = (y) => { progUntil = Date.now() + 1000; window.scrollTo({ top: Math.max(0, y), behavior: reduceMotion ? 'auto' : 'smooth' }); };
  function centerPhone() {
    const r = front.getBoundingClientRect();
    // centered under the navbar, but never so low that the phone leaves the live zone (top < 170px)
    const margin = Math.min(84, Math.max(12, (window.innerHeight - NAV_H - r.height) / 2));
    scrollToY(r.top + window.scrollY - NAV_H - margin);
  }
  function returnToChips() {
    const row = document.getElementById('apChips');
    scrollToY(row.getBoundingClientRect().top + window.scrollY - NAV_H - 24);
    // Say why we came back, and nudge the next capsule.
    if (T.loop_done) { $('apCap').textContent = T.loop_done; }
    const nxt = $('ap-tab-' + NAMES[capNext(st.p)]);
    if (nxt) { nxt.classList.remove('ap-chip-nudge'); void nxt.offsetWidth; nxt.classList.add('ap-chip-nudge'); }
  }
  function startLoop() { clearTimeout(loopTimer); loopTimer = null; loopActive = true; centerPhone(); }
  window.addEventListener('scroll', () => {
    // a manual scroll during the short pause cancels the automatic return
    if (loopTimer && Date.now() > progUntil) { clearTimeout(loopTimer); loopTimer = null; loopActive = false; }
  }, { passive: true });

  /* ---------- lucide icons (same set the app uses) ---------- */
  function ic(p, sz, col, sw, fill){ return '<svg width="'+sz+'" height="'+sz+'" viewBox="0 0 24 24" fill="'+(fill||'none')+'" stroke="'+(col||'currentColor')+'" stroke-width="'+(sw||2)+'" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+'</svg>'; }
  var P = {
    back:'<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    play:'<circle cx="12" cy="12" r="10"/><polygon points="10 8 16 12 10 16 10 8"/>',
    pencil:'<path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"/><path d="m15 5 4 4"/>',
    trash:'<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/>',
    down:'<path d="m6 9 6 6 6-6"/>', up:'<path d="m18 15-6-6-6 6"/>', right:'<path d="m9 18 6-6-6-6"/>',
    lock:'<rect width="18" height="11" x="3" y="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    file:'<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    timer:'<line x1="10" x2="14" y1="2" y2="2"/><line x1="12" x2="15" y1="14" y2="11"/><circle cx="12" cy="14" r="8"/>',
    target:'<circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2"/>',
    flag:'<path d="M4 15s1-1 4-1 5 2 8 2 4-1 4-1V3s-1 1-4 1-5-2-8-2-4 1-4 1z"/><line x1="4" x2="4" y1="22" y2="15"/>',
    check:'<path d="M20 6 9 17l-5-5"/>',
    checkc:'<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    dumb:'<path d="M14.4 14.4 9.6 9.6"/><path d="M18.657 21.485a2 2 0 1 1-2.829-2.828l-1.767 1.768a2 2 0 1 1-2.829-2.829l6.364-6.364a2 2 0 1 1 2.829 2.829l-1.768 1.767a2 2 0 1 1 2.828 2.829z"/><path d="m21.5 21.5-1.4-1.4"/><path d="M3.9 3.9 2.5 2.5"/><path d="M6.404 12.768a2 2 0 1 1-2.829-2.829l1.768-1.767a2 2 0 1 1-2.828-2.829l2.828-2.828a2 2 0 1 1 2.829 2.828l1.767-1.768a2 2 0 1 1 2.829 2.829z"/>',
    plus:'<path d="M5 12h14"/><path d="M12 5v14"/>',
    info:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
    x:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    playf:'<polygon points="6 3 20 12 6 21 6 3"/>',
    skipb:'<polygon points="19 20 9 12 19 4 19 20"/><line x1="5" x2="5" y1="19" y2="5"/>',
    skipf:'<polygon points="5 4 15 12 5 20 5 4"/><line x1="19" x2="19" y1="5" y2="19"/>',
    biceps:'<path d="M12.409 13.017A5 5 0 0 1 22 15c0 3.866-3.134 7-7 7-1.6 0-3.1-.6-4.2-1.600M2 22c0-2 1-3.500 3.500-5"/><path d="M5 12 2 9"/><path d="M12 8c-2-3-4-1.500-5.500 0"/>',
    sliders:'<line x1="21" x2="14" y1="4" y2="4"/><line x1="10" x2="3" y1="4" y2="4"/><line x1="21" x2="12" y1="12" y2="12"/><line x1="8" x2="3" y1="12" y2="12"/><line x1="21" x2="16" y1="20" y2="20"/><line x1="12" x2="3" y1="20" y2="20"/><line x1="14" x2="14" y1="2" y2="6"/><line x1="8" x2="8" y1="10" y2="14"/><line x1="16" x2="16" y1="18" y2="22"/>'
  };
  function I(k,sz,col,sw,fill){ return ic(P[k], sz||20, col, sw, fill); }


  /* ---------- body map: real outlines from src/components/builder/BodyMap.tsx ---------- */
  function mir(d){ var x=true; return d.replace(/-?\d+(\.\d+)?/g,function(n){ var o = x ? String(200-Number(n)) : n; x=!x; return o; }); }
  function both(d){ return [d, mir(d)]; }
  var SHOULDERS={m:'shoulders',o:both('M64 62 Q46 60 40 76 Q36 92 42 106 Q50 96 56 86 Q62 76 70 68 Z'),h:[[28,56,36,48],[136,56,36,48]]};
  var FOREARMS={m:'forearms',o:both('M40 152 Q35 172 37 198 L46 200 Q54 178 56 152 Q48 146 40 152 Z'),h:[[24,148,36,58],[140,148,36,58]]};
  var ARMH=[[26,104,36,44],[138,104,36,44]];
  var CALVEH=[[60,294,80,84]];
  var ABS=[]; [112,130,148].forEach(function(y){ [87,101].forEach(function(x){ ABS.push({r:[x,y,12,15,4]}); }); });
  var AREAS={
   front:[SHOULDERS,
    {m:'chest',o:both('M99 64 L76 64 Q66 70 64 84 Q66 100 80 106 Q94 108 99 102 Z'),h:[[62,60,76,48]]},
    {m:'biceps',o:both('M44 108 Q38 124 41 142 Q48 148 54 142 Q60 126 58 108 Q51 102 44 108 Z'),h:ARMH},
    FOREARMS,
    {m:'abs',o:['M87 166 L113 166 Q112 184 100 192 Q88 184 87 166 Z'],rects:ABS,h:[[74,108,52,88]]},
    {m:'quads',o:both('M70 200 Q62 232 68 266 Q72 280 78 286 L86 286 Q93 262 96 236 Q98 216 96 202 Z').concat(both('M86 258 Q80 272 84 284 Q92 288 95 276 Q95 266 91 256 Z')),h:[[60,198,80,94]]},
    {m:'calves',o:both('M74 298 Q68 318 72 346 L80 348 Q84 322 82 298 Z'),h:CALVEH}],
   back:[
    {m:'traps',o:['M100 44 L113 58 Q126 62 132 66 Q116 74 108 84 L100 112 L92 84 Q84 74 68 66 Q74 62 87 58 Z'],h:[[78,40,44,26]]},
    SHOULDERS,
    {m:'upper_back',o:both('M96 92 Q86 80 70 70 Q62 82 66 98 Q80 104 96 108 Z'),h:[[62,68,76,38]]},
    {m:'lats',o:both('M66 104 Q62 124 72 152 Q84 166 96 170 L98 122 Q84 114 66 104 Z'),h:[[60,106,80,42]]},
    {m:'triceps',o:both('M44 106 Q38 124 42 142 L56 144 Q60 124 58 106 Q50 100 44 106 Z'),h:ARMH},
    FOREARMS,
    {m:'lower_back',o:both('M92 148 Q88 170 92 190 L99 190 L99 140 Z'),h:[[76,148,48,42]]},
    {m:'glutes',o:both('M99 194 L76 196 Q66 212 72 232 Q86 242 99 234 Z'),h:[[60,190,80,48]]},
    {m:'hamstrings',o:both('M72 240 Q66 262 74 286 L86 288 Q94 264 97 240 Q86 244 72 240 Z'),h:[[60,238,80,56]]},
    {m:'calves',o:both('M74 298 Q66 318 76 340 Q82 336 84 320 Q84 304 80 296 Z').concat(both('M84 296 Q94 306 92 326 Q90 338 82 344 Q86 320 84 296 Z')),h:CALVEH}]
  };
  var BODY_C=['M91 40 L109 40 L112 60 L88 60 Z','M70 60 Q100 54 130 60 Q142 66 140 84 Q138 116 128 150 Q124 172 132 196 L68 196 Q76 172 72 150 Q62 116 60 84 Q58 66 70 60 Z'];
  var BODY_H=['M58 66 Q42 66 38 84 Q34 104 38 126 Q40 140 40 148 Q34 172 36 200 Q36 208 38 212 L48 212 Q50 204 50 198 Q58 174 58 150 Q62 130 62 108 Q64 84 58 66 Z','M68 190 L100 192 L99 236 Q96 262 94 286 Q92 304 92 326 Q90 350 90 372 L76 372 Q72 346 72 322 Q70 300 70 286 Q62 250 66 216 Z'];
  var DIM={front:['M70 108 Q64 132 74 168 L84 172 L84 112 Q78 108 70 108 Z','M64 94 L74 104 L70 112 L63 104 Z','M96 202 L99 204 L98 236 Q96 226 92 222 Z','M84 300 Q90 326 87 360 L91 360 Q94 326 90 300 Z'],back:['M82 346 L86 346 L85 366 L83 366 Z']};
  var VX=26,VY=8,VW=148,VH=380;
  function bodySVG(side,sel,H,hotM){
    var W=H*VW/VH, k=H/VH, base='#16232F', dim='#1E2E3E';
    var s='<svg width="'+W+'" height="'+H+'" viewBox="'+VX+' '+VY+' '+VW+' '+VH+'" aria-hidden="true"><ellipse cx="100" cy="28" rx="14" ry="17" fill="'+base+'"/>';
    BODY_C.concat(BODY_H, BODY_H.map(mir)).forEach(function(d){ s+='<path d="'+d+'" fill="'+base+'"/>'; });
    s+='<ellipse cx="43" cy="222" rx="6" ry="11" fill="'+base+'"/><ellipse cx="157" cy="222" rx="6" ry="11" fill="'+base+'"/><ellipse cx="82" cy="379" rx="10" ry="5" fill="'+base+'"/><ellipse cx="118" cy="379" rx="10" ry="5" fill="'+base+'"/>';
    DIM[side].forEach(function(d){ s+='<path d="'+d+'" fill="'+dim+'"/><path d="'+mir(d)+'" fill="'+dim+'"/>'; });
    AREAS[side].forEach(function(a){ var on=sel.indexOf(a.m)>-1, f=on?'#A7FF41':'#36526D', st=on?'#D7FF9E':'#0A121E', sw=on?1.6:1.2;
      (a.o||[]).forEach(function(d){ s+='<path d="'+d+'" fill="'+f+'" stroke="'+st+'" stroke-width="'+sw+'" stroke-linejoin="round"/>'; });
      (a.rects||[]).forEach(function(q){ var r=q.r; [r, [200-r[0]-r[2],r[1],r[2],r[3],r[4]]].forEach(function(z){ s+='<rect x="'+z[0]+'" y="'+z[1]+'" width="'+z[2]+'" height="'+z[3]+'" rx="'+z[4]+'" fill="'+f+'" stroke="'+st+'" stroke-width="'+sw+'"/>'; }); });
    });
    s+='</svg>';
    var hits='';
    AREAS[side].forEach(function(a,ai){ a.h.forEach(function(r,i){
      hits+='<button type="button" class="ap-mhit" data-act="muscle:'+a.m+'" aria-label="'+MLABEL[a.m]+'" aria-pressed="'+(sel.indexOf(a.m)>-1)+'" style="left:'+((r[0]-VX)*k)+'px;top:'+((r[1]-VY)*k)+'px;width:'+(r[2]*k)+'px;height:'+(r[3]*k)+'px"'+(hotM===a.m&&i===0?' data-hot':'')+'></button>'; }); });
    return '<div class="ap-mapw" style="width:'+W+'px;height:'+H+'px" aria-hidden="false">'+s+hits+'</div>';
  }


  /* ---------- sample data ---------- */
  const EXS = {
    chest: [['Bench Press', 'Barbell'], ['Incline Dumbbell Press', 'Dumbbell']], shoulders: [['Overhead Press', 'Barbell'], ['Lateral Raise', 'Dumbbell']],
    biceps: [['Barbell Curl', 'Barbell'], ['Hammer Curl', 'Dumbbell']], forearms: [['Wrist Curl', 'Barbell'], ['Reverse Curl', 'Barbell']],
    abs: [['Cable Crunch', 'Cable'], ['Hanging Leg Raise', 'Bodyweight']], quads: [['Barbell Squat', 'Barbell'], ['Leg Press', 'Machine']],
    calves: [['Standing Calf Raise', 'Machine'], ['Seated Calf Raise', 'Machine']], traps: [['Barbell Shrug', 'Barbell'], ['Dumbbell Shrug', 'Dumbbell']],
    upper_back: [['Barbell Row', 'Barbell'], ['Seated Cable Row', 'Cable']], lats: [['Lat Pulldown', 'Cable'], ['Pull-ups', 'Bodyweight']],
    triceps: [['Triceps Pushdown', 'Cable'], ['Skull Crusher', 'Barbell']], lower_back: [['Back Extension', 'Bodyweight'], ['Good Morning', 'Barbell']],
    glutes: [['Hip Thrust', 'Barbell'], ['Romanian Deadlift', 'Barbell']], hamstrings: [['Lying Leg Curl', 'Machine'], ['Stiff-Leg Deadlift', 'Barbell']]
  };
  // Full Body Foundation (same exercises as the app's beginner program): [name, muscle, equipment]
  const FB_A = [['Barbell Squat', 'quads', 'Barbell'], ['Bench Press', 'chest', 'Barbell'], ['Barbell Row', 'upper_back', 'Barbell'], ['Overhead Press', 'shoulders', 'Barbell'], ['Romanian Deadlift', 'hamstrings', 'Barbell'], ['Plank', 'abs', 'Bodyweight']];
  const FB_B = [['Trap Bar Deadlift', 'lower_back', 'Barbell'], ['Incline Dumbbell Press', 'chest', 'Dumbbell'], ['Pull-ups', 'lats', 'Bodyweight'], ['Dumbbell Shoulder Press', 'shoulders', 'Dumbbell'], ['Leg Press', 'quads', 'Machine'], ['Bicycle Crunches', 'abs', 'Bodyweight']];
  const xn = (n) => T.ex[n] || n;
  const eqn = (e) => T.eq[e] || e;
  const lc = (s) => String(s).toLowerCase();

  /* ---------- state ---------- */
  function fresh(p) {
    st = { p: p, step: START[p], dead: false, d: { w: p === 0 ? T.le.t : T.lp.w, r: p === 0 ? T.le.r : T.lp.r, log: [], side: 'front', muscles: p === 3 ? ['chest', 'biceps', 'quads'] : [], ex: [], vid: 0, done: false, share: false, days: [false, false] } };
    maxStep = st.step;
  }
  const hot = (on) => (on ? ' data-hot' : '');
  function nameOf() {
    const m = st.d.muscles.map((k) => MLABEL[k]);
    return m.length ? (m.length > 2 ? m.slice(0, 2).join(' + ') + ' +' + (m.length - 2) : m.join(' + ')) : T.my_workout;
  }

  /* ---------- shared pieces ---------- */
  function hd(title, back, steps, stepOn) {
    let h = '<div class="ap-hd">' + (back ? '<button type="button" class="ap-back" data-act="back" aria-label="' + U.back_side + '">' + I('back', 24, '#A7FF41') + '</button>' : '<span class="ap-back" aria-hidden="true">' + I('back', 24, '#A7FF41') + '</span>') +
      '<span class="ap-hd-ttl">' + title + '</span><span class="ap-hd-sp"></span></div>';
    if (steps) { h += '<div class="ap-bars">'; for (let i = 0; i < steps; i++) h += '<i class="' + (i < stepOn ? 'on' : '') + '"></i>'; h += '</div>'; }
    return h;
  }
  const watchBtn = (name, act, isHot) => '<button type="button" class="ap-watch" data-act="' + act + '" aria-label="' + U.watch + ' ' + name + '"' + hot(isHot) + '>' + I('play', 18, '#fff') + U.watch + '</button>';
  const chips = (mu, eq) => '<div class="ap-chp"><span class="ap-tile">' + I('dumb', 15, '#A7FF41', 2.6) + '</span><span class="ap-cb">' + mu + '</span><span class="ap-cg">' + eqn(eq) + '</span></div>';
  const vals = (w, r, s) => fmt(w) + ' ' + T.unit + ' <s>×</s> ' + r + ' reps <s>×</s> ' + s + ' ' + lc(T.sets_l);

  /* exercise detail (AI Coach) */
  function detailTop() {
    return '<div class="ap-d-top"><button type="button" class="ap-back" data-act="back" aria-label="' + U.back_side + '">' + I('back', 24, '#A7FF41') + '</button><div class="ap-d-ico"><span class="ap-circ y">' + I('pencil', 20, '#FFD700') + '</span><span class="ap-circ r">' + I('trash', 20, '#FF3B4E') + '</span></div></div>' +
      '<div class="ap-d-name"><h2>' + xn('Leg Extension') + '</h2><span class="ap-watch">' + I('play', 18, '#fff') + U.watch + '</span></div>' +
      '<div class="ap-stats"><div class="ap-st pr"><div class="l">PR</div><div class="v">' + fmt(T.le.pr) + '<small>' + T.unit + '</small></div></div><div class="ap-st"><div class="l">' + T.wk_l + '</div><div class="v">6</div></div><div class="ap-st"><div class="l">' + T.sets_l + '</div><div class="v">18</div></div><div class="ap-st"><div class="l">' + U.recovery + '</div><div class="v fresh">' + U.fresh + '</div></div><span class="ap-exp">' + I('down', 18, '#d4d4d8') + '</span></div>';
  }
  const sessCard = (n, v, hint, planned, up) => '<div class="ap-sess' + (planned ? ' pl' : '') + '"><div class="ap-sess-h"><span class="ap-sess-n">' + n + '</span><span class="ap-sess-t">' + fill(U.session, { number: n }) + '</span>' + (up ? '<span class="ap-up">▲ +' + fmt(up) + ' ' + T.unit + '</span>' : '') + '<span class="ap-sess-c' + (planned ? ' pl' : '') + '">' + (planned ? I('target', 15, '#359EFF') + U.planned : I('checkc', 15, '#1FBF8F') + U.completed) + '</span></div><div class="ap-sess-v">' + v + '</div><div class="ap-sess-g">' + hint + '</div></div>';
  // AI Coach plan: reps go up first, then the weight (double progression). Sessions 2-3 are done, 4+ are planned.
  const planCards = () => {
    const t = T.le.t, k = T.step;
    return [[2, T.le.s2, '8-10', U.hint1, 0, 0], [3, T.le.s3, 12, U.hint2, 0, 0], [4, t, '8-10', U.hint1, 1, t - T.le.s3], [5, t, 12, U.hint2, 1, 0],
      [6, t + k, '8-10', U.hint1, 1, k], [7, t + k, 12, U.hint2, 1, 0], [8, t + 2 * k, '8-10', U.hint1, 1, k]]
      .map((r) => sessCard(r[0], vals(r[1], r[2], 3), r[3], r[4], r[5])).join('');
  };
  const histRow = (n, v) => '<div class="ap-hrow"><b style="font-size:15px;font-weight:500">' + fill(U.session, { number: n }) + '</b><span style="margin-left:auto;color:#d4d4d8">' + v.replace(/<s>×<\/s>/g, '×') + '</span></div>';

  /* workout session */
  function session(title, tgt, mode) {
    const d = st.d, n = d.log.length + 1;
    let h = hd(title.toUpperCase(), true);
    h += '<div class="ap-trow"><div class="ap-tcol"><button type="button" class="ap-wbig" data-act="toast:play" aria-label="' + U.watch + '">' + I('play', 20, '#fff') + U.watch + '</button></div>' +
      '<div class="ap-tcol"><span class="l">' + U.time + '</span><div class="ap-tbox">00:16</div></div>' +
      '<div class="ap-tcol"><span class="l">' + U.rest + '</span><div class="ap-tbox rest">' + I('timer', 16, '#d4d4d8') + '01:30' + I('pencil', 16, '#A7FF41') + '</div></div></div>';
    h += '<div class="ap-target"><span class="l">' + I('target', 18, '#A7FF41') + U.target + '</span><div class="v">' + fmt(tgt.w) + ' <i>' + T.unit + '</i><s>×</s>' + tgt.r + ' <i>reps</i><s>×</s>' + tgt.s + ' <i>' + lc(T.sets_l) + '</i></div></div>';
    h += '<div class="ap-inp"><span class="l">' + T.weight_l + ' (' + T.unit + ')</span><div class="ap-inrow"><button type="button" class="ap-adj m" data-act="w-" aria-label="−">−</button><div class="ap-num">' + fmt(d.w) + '</div><button type="button" class="ap-adj p" data-act="w+" aria-label="+">+</button></div></div>';
    h += '<div class="ap-inp" style="margin-top:10px"><span class="l">' + T.reps_l + '</span><div class="ap-inrow"><button type="button" class="ap-adj m" data-act="r-" aria-label="−">−</button><div class="ap-num sm">' + d.r + '</div><button type="button" class="ap-adj p" data-act="r+" aria-label="+">+</button></div></div>';
    const addLbl = fill(U.add_set, { number: n });
    if (mode === 'first') h += '<div class="ap-btnrow"><button type="button" class="ap-addset" data-act="addset"' + hot(true) + '>' + addLbl + '</button></div>';
    else if (mode === 'second') h += '<div class="ap-btnrow"><button type="button" class="ap-fin" data-act="finish"' + hot(true) + '>' + I('flag', 18, '#fff') + U.add_fin + '</button><button type="button" class="ap-addset" data-act="addset2">' + addLbl + '</button></div>';
    else if (mode === 'none') h += '<div class="ap-btnrow"></div>';
    else h += '<div class="ap-btnrow"><button type="button" class="ap-addset" data-act="cta"' + hot(true) + '>' + addLbl + '</button></div>';
    if (d.log.length) {
      h += '<div class="ap-cs"><h5>' + U.done_sets + '</h5><div class="ap-ct"><div class="ap-ctr h"><span>' + T.set_l + '</span><span>' + T.weight_l + '</span><span>' + T.reps_l + '</span><span>' + U.rest + '</span></div>';
      d.log.forEach((s, i) => { h += '<div class="ap-ctr"><span class="n">' + (i + 1) + '</span><span>' + fmt(s.w) + ' <small>' + T.unit + '</small></span><span>' + s.r + '</span><span><small>01:30</small></span></div>'; });
      h += '</div></div>';
    }
    return h;
  }

  /* final dialog shared by the AI Coach and Clean design flows */
  function doneScreen(title, tgt) {
       const L = st.d.log; let vol = 0; L.forEach((s) => { vol += s.w * s.r; });
       const rows = L.map((s, i) => '<div class="r"><span>' + (i + 1) + '</span><span>' + fmt(s.w) + ' <small>' + T.unit + '</small></span><span>' + s.r + '</span></div>').join('');
       return session(title, tgt, 'none') + '<div class="ap-scrim"></div><div class="ap-dlg"><span>' + I('checkc', 44, '#A7FF41', 2) + '</span><h4>' + U.fin_t + '</h4><p>' + L.length + ' ' + lc(T.sets_l) + ' · ' + fmt(vol) + ' ' + T.unit + ' ' + T.vol_total + '</p><hr><div class="ap-dtab"><div class="r h"><span>' + T.set_l + '</span><span>' + T.weight_l + '</span><span>' + T.reps_l + '</span></div>' + rows + '</div>' +
         '<div class="ap-dbtns"><span class="c" style="flex:1;padding:16px;border-radius:14px;text-align:center;font-weight:700">' + U.cancel + '</span><button type="button" class="o" data-act="cta"' + hot(true) + '>' + U.finish + '</button></div></div>';
  }

  /* export: share sheet (generic icons, theme colors; names are plain text) */
  function shareSheet() {
    const O = [['email', U.share_email, '#359EFF', '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>'],
      ['whatsapp', 'WhatsApp', '#25D366', '<path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>'],
      ['messages', U.share_msgs, '#A7FF41', '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>'],
      ['drive', 'Drive', '#FF9500', '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>'],
      ['files', U.share_files, '#d4d4d8', '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>'],
      ['copy', U.share_copy, '#a1a1aa', '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>']];
    return '<div class="ap-scrim" data-act="shareclose" style="z-index:4"></div><div class="ap-share" role="dialog" aria-label="' + U.share_t + '"><span class="ap-grab"></span><h4>' + U.share_t + '</h4>' +
      '<div class="ap-sfile">' + I('file', 22, '#A7FF41') + '<span><b>Volum-report.pdf</b><small>PDF</small></span></div><div class="ap-sgrid">' +
      O.map((o, i) => '<button type="button" class="ap-sopt" data-act="share:' + o[0] + '"' + hot(i === 0) + '><span class="ic" style="background:' + o[2] + '24">' + ic(o[3], 26, o[2], 2) + '</span><span>' + o[1] + '</span></button>').join('') + '</div></div>';
  }

  /* ---------- screens: SCREENS[pillar][step]() ---------- */
  const PG = T.prog;
  const dayHeader = (open) => '<div class="ap-dayh"><span class="l">' + PG.day1 + '</span><span class="tx"><b>' + PG.fba + '</b><span>' + PG.ex6 + '</span></span>' + I(open ? 'up' : 'down', 18, open ? '#359EFF' : '#808080') + '</div>';
  const progScreen = (withItems) => {
    const d = st.d;
    let h = hd(U.prog_hdr_detail, true) + '<div class="ap-scroll ap-body"><div class="ap-pov"><div><div class="tag">' + U.beg.toUpperCase() + '</div><h3>' + PG.n1 + '</h3>' + (withItems ? '' : '<p class="desc">' + PG.d1 + '</p>') + '</div>';
    if (!withItems) h += '<div class="ap-pstats"><div class="ap-pstat"><b>3</b><span>' + lc(T.wk_l) + '</span></div><div class="ap-pstat"><b>45</b><span>' + U.stat_min + '</span></div><div class="ap-pstat"><b class="sm">' + PG.goal + '</b><span>' + U.stat_goal + '</span></div></div>';
    h += '<div class="ap-sec">' + U.workouts_in + '</div>';
    if (withItems) {
      h += '<div class="ap-day">' + dayHeader(true) + '<div class="ap-items">';
      FB_A.forEach((x, i) => { h += '<div class="ap-item"><span class="b"><b>' + xn(x[0]) + '</b>' + chips(MLABEL[x[1]], x[2]) + '</span>' + watchBtn(xn(x[0]), 'watch:' + i, i === 0) + '</div>'; });
      h += '</div></div></div></div>';
    } else {
      const any = d.days[0] || d.days[1];
      [[PG.day1, PG.fba, FB_A], [PG.day2, PG.fbb, FB_B]].forEach((dy, i) => {
        const open = d.days[i];
        h += '<div class="ap-day"><button type="button" class="ap-dayh" data-act="day:' + i + '" aria-expanded="' + open + '"' + hot(!any && i === 0) + '><span class="l">' + dy[0] + '</span><span class="tx"><b>' + dy[1] + '</b><span>' + PG.ex6 + '</span></span>' + I(open ? 'up' : 'down', 18, open ? '#359EFF' : '#808080') + '</button>';
        if (open) { h += '<div class="ap-items">'; dy[2].forEach((x) => { h += '<div class="ap-item"><span class="b"><b>' + xn(x[0]) + '</b>' + chips(MLABEL[x[1]], x[2]) + '</span>' + watchBtn(xn(x[0]), 'toast:play', false) + '</div>'; }); h += '</div>'; }
        h += '</div>';
      });
      h += '</div></div><div class="ap-foot"><button type="button" class="ap-cta blue" data-act="cta"' + hot(any) + '>' + U.start_prog + '</button></div>';
    }
    return h;
  };
  const lvl = (cls, name, badge, exp, desc, act, isHot) => '<button type="button" class="ap-lvl ' + cls + '" data-act="' + act + '"' + hot(isHot) + '><span class="t"><b>' + name + '</b><span class="ap-badge ' + (badge === 'free' ? 'free' : 'prem') + '">' + (badge === 'free' ? U.free : U.premium) + '</span></span><span class="e">' + exp + '</span><span class="d">' + desc + '</span></button>';
  const pcard = (n, act, isHot) => '<' + (act ? 'button type="button" data-act="' + act + '"' : 'div') + ' class="ap-pcard"' + hot(isHot) + '><span class="b"><h4>' + PG['n' + n] + '</h4><span class="m"><span>' + PG['m' + n] + '</span><span class="g">' + PG.goal + '</span></span><p>' + PG['d' + n] + '</p></span>' + I('right', 20, '#808080') + '</' + (act ? 'button' : 'div') + '>';

  const SCREENS = [
    /* AI Coach */
    [() => detailTop() + '<div class="ap-tabsw"><span>' + U.history + '</span><span>' + U.graphs + '</span><button type="button" data-act="next"' + hot(true) + '>' + U.ai + '</button></div><div class="ap-plan">' +
        histRow(3, vals(T.le.s3, 12, 3)) + histRow(2, vals(T.le.s2, '8-10', 3)) + histRow(1, vals(T.le.s2 - T.step * 2, 10, 3)) + '</div>',
     () => detailTop() + '<div class="ap-tabsw"><span>' + U.history + '</span><span>' + U.graphs + '</span><span class="on">' + U.ai + '</span></div><div class="ap-plan sc">' + planCards() + '</div>' +
        '<div class="ap-startbar"><button type="button" class="ap-startbtn" data-act="cta"' + hot(true) + '>' + I('playf', 20, '#0a0a0a', 2, '#0a0a0a') + U.start_btn + '</button></div>'],
    /* Programs */
    [() => hd(U.prog_hdr_levels, true) + '<div class="ap-intro"><h3>' + U.level_h + '</h3><p>' + U.level_sub + '</p></div><div class="ap-lvls">' +
        lvl('first', U.beg, 'free', U.beg_exp, U.beg_d, 'next', true) + lvl('', U.int, 'prem', U.int_exp + ' · ' + U.trial_inc, U.int_d, 'toast:prem', false) + lvl('', U.adv, 'prem', U.adv_exp + ' · ' + U.trial_inc, U.adv_d, 'toast:prem', false) + '</div>',
     () => hd(U.prog_hdr_list, true) + '<div class="ap-lvlname">' + U.beg + '</div><div class="ap-count">' + PG.cnt + '</div><div class="ap-filters"><span class="ap-filter"><span>' + U.goal_filter + '</span>' + I('down', 16, '#a1a1aa') + '</span><span class="ap-filter"><span>' + U.dur_filter + '</span>' + I('down', 16, '#a1a1aa') + '</span></div><div class="ap-pcards">' +
        pcard(1, 'next', true) + pcard(2) + pcard(3) + '</div>',
     () => progScreen(false)],
    /* Privacy */
    [() => hd(U.analytics, true) + '<div class="ap-seg3"><span class="on">' + U.vol + '</span><span>PR</span><button type="button" data-act="next"' + hot(true) + '>' + U.export + '</button></div>' +
        '<div class="ap-card2"><div class="ap-lbl" style="color:#a1a1aa">' + T.vol_by + '</div>' + [['quads', 210], ['chest', 160], ['upper_back', 185], ['biceps', 95]].map((r) => '<div class="ap-vrow"><span>' + MLABEL[r[0]] + '</span><i style="width:' + r[1] + 'px"></i></div>').join('') + '</div>',
     () => hd(U.analytics, true) + '<div class="ap-seg3"><span>' + U.vol + '</span><span>PR</span><span class="on">' + U.export + '</span></div>' +
        '<div class="ap-exhero">' + ic('<line x1="6" x2="6" y1="14" y2="22"/><line x1="12" x2="12" y1="6" y2="22"/><line x1="18" x2="18" y1="10" y2="22"/>', 64, '#A7FF41', 3) + '<div class="ap-exname">' + U.exp_title + '</div><p>' + T.exp_desc + '</p></div>' +
        '<div class="ap-excard"><span class="tx"><b>' + U.exp_pdf + '</b><span>' + T.exp_card + '</span></span><button type="button" class="ap-exbtn" data-act="share" aria-label="' + U.exp_pdf + '"' + hot(!st.d.share && !st.d.done) + '>' + I('file', 24, '#0a0a0a') + '</button></div>' +
        '<div class="ap-priv">' + I('lock', 16, '#808080') + '<span>' + U.local + '</span></div>' + (st.d.share ? shareSheet() : '')],
    /* Build yours */
    [() => {
      const d = st.d, n = d.muscles.length, side = d.side, areas = AREAS[side];
      const hotM = n === 0 ? (side === 'front' ? 'chest' : 'upper_back') : null;
      let list = '';
      areas.forEach((a) => { const on = d.muscles.indexOf(a.m) > -1; list += '<button type="button" class="ap-chipm' + (on ? ' on' : '') + '" data-act="muscle:' + a.m + '" aria-pressed="' + on + '">' + MLABEL[a.m] + '</button>'; });
      const names = d.muscles.map((k) => MLABEL[k]).join(', ');
      return hd(U.pick_muscles, true, 3, 1) + '<div class="ap-side" role="group"><button type="button" data-act="side:front" aria-pressed="' + (side === 'front') + '">' + U.front + '</button><button type="button" data-act="side:back" aria-pressed="' + (side === 'back') + '">' + U.back_side + '</button></div>' +
        '<div class="ap-mrow">' + bodySVG(side, d.muscles, 480, hotM) + '<div class="ap-mlist">' + list + '</div></div>' +
        '<div class="ap-foot"><div class="ap-sumrow"><span>' + (n ? fill(U.sel_n, { count: n }) + ' · ' + names : U.hint_body) + '</span>' + (n ? '<button type="button" class="ap-clr" data-act="clear">' + U.clear + '</button>' : '') + '</div>' +
        '<button type="button" class="ap-cta' + (n ? '' : ' off') + '" data-act="next"' + (n ? '' : ' disabled') + hot(n > 0) + '>' + (n === 0 ? U.pick_one_m : (n === 1 ? U.next_1 : fill(U.next_n, { count: n }))) + '</button></div>';
    },
    () => {
      const d = st.d, total = d.ex.length;
      let secs = '', br = '';
      d.muscles.forEach((m, mi) => {
        let rows = '', c = 0;
        (EXS[m] || []).forEach((x, i) => {
          const on = d.ex.indexOf(x[0]) > -1; if (on) c++;
          rows += '<div class="ap-row' + (on ? ' on' : '') + '"><button type="button" class="ap-rp" data-act="ex:' + x[0] + '" aria-pressed="' + on + '"' + hot(total === 0 && mi === 0 && i === 0) + '><span class="ap-check">' + (on ? I('check', 13, '#0A121E', 3.2) : '') + '</span><span class="ap-rt"><b>' + xn(x[0]) + '</b>' + chips(MLABEL[m], x[1]) + '</span></button>' + watchBtn(xn(x[0]), 'toast:play', false) + '</div>';
        });
        secs += '<div class="ap-sech"><div class="r"><b>' + MLABEL[m] + '</b><span>' + (c === 1 ? U.picked_1 : fill(U.picked_n, { count: c })) + '</span></div></div>' + rows;
        if (c) br += '<span class="ap-cchip">' + MLABEL[m] + '<i>' + c + '</i></span>';
      });
      return hd(U.pick_ex, true, 3, 2) + '<div class="ap-name"><span class="ap-nlbl">' + U.wname + '</span><div class="ap-nfield">' + nameOf() + '</div></div>' +
        '<div class="ap-frow"><span class="ap-fbtn">' + I('biceps', 16, '#A7FF41', 2.4) + U.all_m + '</span><span class="ap-fbtn">' + I('sliders', 16, '#A7FF41', 2.4) + U.all_e + '</span></div>' +
        '<div class="ap-own">' + I('plus', 16, '#B388FF', 2.4) + U.add_own + '</div><div class="ap-list">' + secs + '</div>' +
        '<div class="ap-foot"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' + (total ? '<div class="ap-chiprow" style="flex:1">' + br + '</div><button type="button" class="ap-clr" data-act="clearex" style="border:0;text-decoration:underline">' + U.clear + '</button>' : '<span class="ap-ftext">' + U.tick + '</span>') + '</div>' +
        '<button type="button" class="ap-cta' + (total ? '' : ' off') + '" data-act="next"' + (total ? '' : ' disabled') + hot(total > 0) + '>' + (total ? U.save_w : U.pick_one_e) + '</button></div>';
    },
    () => SCREENS[3][1]().replace(/ data-hot/g, '').replace(/ data-act="[^"]*"/g, '') + '<div class="ap-scrim"></div><div class="ap-sheet"><span class="ap-grab"></span><span class="ap-sbadge">' + I('check', 40, '#A7FF41', 2.6) + '</span><div class="ap-stx"><b>' + fill(U.saved_t, { name: nameOf() }) + '</b><span>' + fill(U.saved_s, { count: st.d.ex.length }) + '</span></div>' +
        '<button type="button" class="ap-cta" data-act="cta"' + hot(true) + '>' + U.start_w + '</button><span class="ap-link">' + U.another + '</span><span class="ap-link" style="margin-top:-12px">' + U.home + '</span></div>'],
    /* Watch */
    [() => progScreen(true),
     () => { const n = FB_A[st.d.vid] || FB_A[0]; return hd(U.prog_hdr_detail, false) + '<div class="ap-scrim" style="z-index:4"></div><div class="ap-wsheet"><span class="ap-grab"></span><div class="ap-wh"><span class="tx"><b>' + xn(n[0]) + '</b><span class="ap-wch"><span style="color:#359EFF">' + MLABEL[n[1]] + '</span><span style="color:#B0B0B0">' + eqn(n[2]) + '</span></span></span><button type="button" class="ap-xbtn" data-act="back" aria-label="×">' + I('x', 22, '#fff') + '</button></div>' +
        '<button type="button" class="ap-player" data-act="toast:play" aria-label="' + U.watch + '"><span class="pl">' + I('play', 36, '#d00', 2, 'none') + '</span><span class="bar"></span></button>' +
        '<div class="ap-wrow"><span class="ap-wc">' + I('skipb', 16, '#fff') + '</span><span class="ap-wcr">' + T.video_n + '</span><span class="ap-wc">' + I('skipf', 16, '#fff') + '</span></div><span class="ap-wn">' + T.video_src + '</span><button type="button" class="ap-wsearch" data-act="cta"' + hot(true) + '>' + T.watch_more + '</button></div>'; }],
    /* Clean design */
    [() => session(xn('Leg Press'), { w: T.lp.w, r: '9-11', s: 3 }, 'first'),
     () => session(xn('Leg Press'), { w: T.lp.w, r: '9-11', s: 3 }, 'second'),
     () => doneScreen(xn('Leg Press'), { w: T.lp.w, r: '9-11', s: 3 })]
  ];

  /* ---------- render / actions ---------- */
  const last = () => st.step === SCREENS[st.p].length - 1;
  function render(f) {
    const p = st.p, total = SCREENS[p].length;
    scr.innerHTML = SCREENS[p][st.step]();
    // One clear "next action" per screen: only the first hot element keeps the ring.
    scr.querySelectorAll('[data-hot]').forEach((e, i) => { if (i) e.removeAttribute('data-hot'); else e.setAttribute('data-tip', (fine.matches && T.click) ? T.click : (T.tap || 'Tap')); });
    const hintKey = p + ':' + st.step;
    if (hintKey !== lastHintKey) { lastHintKey = hintKey; armHint(); armNudge(); }
    scr.classList.remove('ap-in'); void scr.offsetWidth; scr.classList.add('ap-in');
    tried.add(p);
    document.querySelectorAll('#apChips .ap-chip').forEach((c) => { const i = NAMES.indexOf(c.id.slice(7)); c.setAttribute('aria-selected', i === p); c.tabIndex = i === p ? 0 : -1; c.classList.toggle('ap-chip-done', tried.has(i)); });
    if ($('apChipsH') && T.chips_h) $('apChipsH').textContent = T.chips_h.replace('{n}', tried.size);
    const row = $('apChips'), actChip = row.querySelector('.ap-chip[aria-selected="true"]');
    if (actChip && row.scrollWidth > row.clientWidth) row.scrollLeft = actChip.offsetLeft - (row.clientWidth - actChip.offsetWidth) / 2;
    let dots = '';
    for (let i = 0; i < total; i++) dots += '<button type="button" class="ap-dot" data-dot="' + i + '" aria-label="' + (i + 1) + '/' + total + '"' + (i === st.step ? ' aria-current="step"' : '') + (i > maxStep ? ' disabled' : '') + '></button>';
    $('apDots').innerHTML = dots;
    $('apCap').innerHTML = '<small>' + (st.step + 1) + ' / ' + total + '</small>' + T.cap[p][st.step];
    const pc = panels[p];
    $('apH3').textContent = pc ? pc.querySelector('h3').textContent : '';
    $('apLead').textContent = pc ? pc.querySelector('p').textContent : '';
    $('apKnowH').textContent = T.know_h;
    $('apKnow').innerHTML = T.know[p].map((t) => '<li>' + t + '</li>').join('');
    const cta = $('apCta'), on = last();
    cta.classList.toggle('on', on); cta.setAttribute('aria-hidden', !on);
    cta.querySelectorAll('a,button').forEach((a) => { a.tabIndex = on ? 0 : -1; });
    $('apCtaText').textContent = on ? T.cta[p] : '';
    $('apNext').textContent = T.next + ' ' + labels[capNext(p)] + ' →';
    if (f) { const h = scr.querySelector('[data-hot]') || scr.querySelector('button'); if (h && h.focus) h.focus({ preventScroll: true }); }
    // Return to the capsules only when the user ARRIVES at the last screen (not for capsules that
    // start on their last screen, and not on every tap while already there).
    const nowLast = last() && !((st.p <= 2) && !st.d.done); // AI Coach / Programs / Your data: the last screen is interactive; the loop ends after Start Workout / Start / Share
    if (!nowLast) { clearTimeout(loopTimer); loopTimer = null; }
    else if (loopActive && !wasLast && !loopTimer) loopTimer = setTimeout(() => { loopTimer = null; if (loopActive) { loopActive = false; returnToChips(); } }, 1500);
    wasLast = nowLast;
    // On the last screen of a demo, keep the NEXT capsule (and the "Next:" link) pulsing until the visitor taps one.
    const onLast = last();
    document.querySelectorAll('#apChips .ap-chip').forEach((c) => { const i = NAMES.indexOf(c.id.slice(7)); c.classList.toggle('ap-chip-nudge', chipUsed ? (onLast && i === capNext(p)) : i !== p); });
    $('apNext').classList.toggle('ap-next-pulse', onLast);
    if (nowLast && T.loop_done) $('apCap').textContent = T.loop_done;
    // Desktop: when a flow ends, the card beside the phone shows the QR code and "Next: ...". No auto-scroll.
    const endEl = $('apEnd');
    if (endEl) {
      const eon = deskOn && nowLast;
      endEl.classList.toggle('on', eon); endEl.setAttribute('aria-hidden', !eon); endEl.inert = !eon;
      if (eon) { $('apEndT').textContent = T.end_t || ''; $('apEndNext').textContent = T.next + ' ' + labels[capNext(p)] + ' →'; }
      if (eon && !endWasOn) { plausibleEvent('Endcard_Viewed', { pillar: NAMES[p], language: lang }); plausibleEvent('QR_Shown', { slot: 'endcard', language: lang }); }
      endWasOn = eon;
    }
  }
  function go(s, f) { st.step = Math.max(0, Math.min(s, SCREENS[st.p].length - 1)); if (st.step > maxStep) maxStep = st.step; render(f); }
  function pick(p, f, via) {
    lastHintKey = ''; fresh(p); render(false);
    if (deskOn && heroApi && p !== heroApi.active()) heroApi.show(p);
    if (f) { const c = document.querySelector('#apChips .ap-chip[aria-selected="true"]'); if (c) c.focus({ preventScroll: true }); }
    pillarsSeen.add(NAMES[p]);
    if (via && via !== 'sync') plausibleEvent(via === 'view' ? 'Pillar_Viewed' : 'Pillar_Tapped', { pillar: NAMES[p], via: via === 'view' ? 'preview_live' : 'preview_' + via, placement: 'preview', language: lang });
  }
  function toast(m, isCta) { toastEl.textContent = m; toastEl.classList.toggle('cta', !!isCta); toastEl.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2300); }
  function nudge() { liveEl.classList.remove('ap-nudge'); void liveEl.offsetWidth; liveEl.classList.add('ap-nudge'); }
  function keep(a) { if (!kf) return; const e = scr.querySelector('[data-act="' + a + '"]'); if (e && e.focus) e.focus({ preventScroll: true }); }
  function act(a, f) {
    const d = st.d;
    if (a === 'next') go(st.step + 1, f);
    else if (a === 'back') { if (st.step > 0) go(st.step - 1, f); else nudge(); }
    else if (a.indexOf('toast:') === 0) { const k = a.slice(6); toast(k === 'prem' ? T.toast.prem : k === 'play' ? T.toast.play : T.toast.dead); }
    else if (a === 'cta') {
      if (st.p <= 2 && !d.done) { d.done = true; render(false); }
      toast(T.toast.cta, true); const c = $('apCta'); c.classList.remove('pop'); void c.offsetWidth; c.classList.add('pop');
      if (mq.matches && !loopActive && c.getBoundingClientRect().bottom > window.innerHeight) c.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
    }
    else if (a === 'w+' || a === 'w-') { d.w = Math.max(T.step, d.w + (a === 'w+' ? T.step : -T.step)); render(false); keep(a); }
    else if (a === 'r+' || a === 'r-') { d.r = Math.max(1, d.r + (a === 'r+' ? 1 : -1)); render(false); keep(a); }
    else if (a === 'addset') { d.log.push({ w: d.w, r: d.r }); go(1, f); }
    else if (a === 'share') { d.share = true; render(f); }
    else if (a === 'shareclose') { d.share = false; render(false); }
    else if (a.indexOf('share:') === 0) { d.share = false; render(false); act('cta', false); }
    else if (a.indexOf('day:') === 0) {
      const i = +a.slice(4); d.days[i] = !d.days[i];
      const y = (scr.querySelector('.ap-scroll') || {}).scrollTop || 0;
      render(false);
      const sc = scr.querySelector('.ap-scroll');
      if (sc) {
        sc.scrollTop = y;
        const hdr = scr.querySelectorAll('.ap-dayh')[i];
        if (d.days[i] && hdr) { const k = sc.getBoundingClientRect().height / sc.clientHeight || 1; sc.scrollTop = y + (hdr.getBoundingClientRect().top - sc.getBoundingClientRect().top) / k - 8; }
      }
      keep(a);
    }
    else if (a === 'addset2') { d.log.push({ w: d.w, r: d.r }); render(false); keep(a); }
    else if (a === 'finish') { d.log.push({ w: d.w, r: d.r }); go(2, f); }
    else if (a.indexOf('side:') === 0) { d.side = a.slice(5); render(false); keep(a); }
    else if (a.indexOf('muscle:') === 0) {
      const m = a.slice(7), i = d.muscles.indexOf(m);
      if (i > -1) d.muscles.splice(i, 1); else d.muscles.push(m);
      d.ex = d.ex.filter((n) => d.muscles.some((mm) => (EXS[mm] || []).some((x) => x[0] === n)));
      render(false); keep(a);
    }
    else if (a === 'clear') { d.muscles = []; d.ex = []; render(false); }
    else if (a === 'clearex') { d.ex = []; render(false); }
    else if (a.indexOf('ex:') === 0) { const n = a.slice(3), j = d.ex.indexOf(n); if (j > -1) d.ex.splice(j, 1); else d.ex.push(n); render(false); keep(a); }
    else if (a.indexOf('watch:') === 0) { d.vid = +a.slice(6); go(1, f); }
  }

  /* ---------- build the controls once ---------- */
  function build() {
    if (built) return; built = true;
    scr.addEventListener('click', (e) => {
      if (e.target.closest('[data-act]')) { clearTimeout(idleTimer); liveEl.classList.add('ap-tapped'); liveEl.classList.remove('ap-idle'); }
    });
    scr.addEventListener('click', (e) => {
      const el = e.target.closest('[data-act]');
      if (!el || el.disabled) { nudge(); if (!el && !st.dead) { st.dead = true; toast(T.toast.dead); } return; }
      kf = e.detail === 0; act(el.getAttribute('data-act'), kf);
      if (++tapCount === 3) toast(T.toast.cta, true);
    });
    $('apDots').addEventListener('click', (e) => { const b = e.target.closest('[data-dot]'); if (b && !b.disabled) go(+b.getAttribute('data-dot'), false); });
    $('apEndNext').addEventListener('click', () => { pick(capNext(st.p), false, 'next'); const b = heroApi && heroApi.btns[st.p]; if (b) b.focus({ preventScroll: true }); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && deskOn && st && st.d.share) { st.d.share = false; render(false); } });
    $('apReplay').textContent = T.replay;
    $('apReplay').addEventListener('click', () => { pick(st.p, false); startLoop(); });
    $('apNext').addEventListener('click', () => { pick(capNext(st.p), false, 'next'); startLoop(); });
    const ce = $('apChips');
    CAP_ORDER.map((i) => [labels[i], i]).forEach(([n, i]) => { // shown in journey order, keyed by capsule id
      const b = document.createElement('button'); b.type = 'button'; b.className = 'ap-chip'; b.setAttribute('role', 'tab'); b.id = 'ap-tab-' + NAMES[i]; b.textContent = n;
      b.addEventListener('click', () => { chipUsed = true; pick(i, false, 'chip'); startLoop(); });
      ce.appendChild(b);
    });
    ce.addEventListener('keydown', (e) => { if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return; e.preventDefault(); pick(capNext(st.p, e.key === 'ArrowRight' ? 1 : 5), true, 'chip'); });
    fresh(heroApi.active()); render(false);
  }

  /* ---------- scroll: hero phone <-> live preview ---------- */
  function setLive(on) {
    if (on === isLive) return;
    isLive = on;
    hero.classList.toggle('is-live', on);
    if (on) {
      heroApi.stop();
      if (!started || st.p !== heroApi.active()) pick(heroApi.active(), false, started ? 'sync' : 'view');
      if (!started) { started = true; plausibleEvent('Section_Viewed', { section: 'preview', language: lang }); }
    } else if (started) {
      heroApi.show(st.p);
    }
  }
  function check() {
    ticking = false;
    if (isLive && Date.now() < progUntil) return; // our own scroll to the phone is still running
    const top = front.getBoundingClientRect().top;
    setLive(isLive ? top < 170 : top <= 120);
  }
  function onScroll() { if (!ticking) { ticking = true; requestAnimationFrame(check); } }
  function enable() { build(); window.addEventListener('scroll', onScroll, { passive: true }); window.addEventListener('resize', onScroll, { passive: true }); check(); }
  function disable() { window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); setLive(false); }
  // Phones: a tap on the still phone starts the demo instead of doing nothing.
  front.addEventListener('click', () => { if (!mq.matches || isLive) return; setLive(true); centerPhone(); });
  if (mq.matches) enable();
  mq.addEventListener('change', (e) => (e.matches ? enable() : disable()));
  // Desktop: the hero phone is live from the start (no scroll trigger). The hero capsules drive it.
  function enableDesk() {
    build(); deskOn = true; heroApi.desk = true; heroApi.stop(); hero.classList.add('is-desk');
    heroApi.onChip = (i) => { if (st && i !== st.p) pick(i, false, 'chip'); };
    setLive(true);
  }
  function disableDesk() { deskOn = false; endWasOn = false; const ee = $('apEnd'); if (ee) { ee.classList.remove('on'); ee.inert = true; } heroApi.desk = false; heroApi.onChip = null; hero.classList.remove('is-desk'); setLive(false); }
  if (hero.classList.contains('hero-desk-live')) {
    if (dq.matches) enableDesk();
    dq.addEventListener('change', (e) => (e.matches ? enableDesk() : disableDesk()));
  }
  // Mobile menu "features" link: the old section is hidden on phones, so scroll to the phone instead.
  const retarget = () => document.querySelectorAll('a[href="#features"], a[href="#apStage"]').forEach((a) => a.setAttribute('href', mq.matches ? '#apStage' : '#features'));
  retarget(); mq.addEventListener('change', retarget);
}


// Desktop header "Download": once the hero badges are off screen, the button opens a small QR + store popover.
function initNavPop() {
  const btn = document.querySelector('.nav-cta'), pop = document.getElementById('navPop'), dl = document.getElementById('download');
  if (!btn || !pop || !dl) return;
  const dq = window.matchMedia('(min-width: 769px)'), lang = document.documentElement.lang || 'en';
  const close = () => { pop.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.setAttribute('aria-haspopup', 'dialog'); btn.setAttribute('aria-expanded', 'false');
  btn.addEventListener('click', (e) => {
    if (!dq.matches) return;
    const r = dl.getBoundingClientRect();
    if (r.bottom > 80 && r.top < window.innerHeight) return; // hero badges are on screen: keep the normal jump
    e.preventDefault();
    if (pop.hidden) { pop.hidden = false; btn.setAttribute('aria-expanded', 'true'); plausibleEvent('QR_Shown', { slot: 'nav_popover', language: lang }); }
    else close();
  });
  document.addEventListener('click', (e) => { if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) close(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !pop.hidden) { close(); btn.focus(); } });
  window.addEventListener('scroll', () => { if (!pop.hidden && dl.getBoundingClientRect().bottom > 80) close(); }, { passive: true });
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

// Sticky download bar (mobile): appears only after the phone-preview block (which has its
// own store badges) has scrolled away. Ad and QR visitors (from-campaign) get it as soon as
// the hero badges scroll off. Hidden again over the bottom download section and the footer.
// The cookie banner sits above the bar while both are open (--sticky-h in style.css).
function initStickyCta() {
  const bar = document.getElementById('sticky-cta');
  const preview = document.getElementById('apAfter');
  const bottom = document.getElementById('get-app');
  const footer = document.querySelector('footer');
  if (!bar || !preview || !('IntersectionObserver' in window)) return;
  bar.hidden = false;
  const heroStores = document.querySelector('.hero .store-ctas');
  const trigger = document.documentElement.classList.contains('from-campaign') && heroStores ? heroStores : preview;
  const navH = trigger === heroStores ? 64 : 0; // badges under the fixed navbar count as gone
  let passed = false, bottomVisible = false, footerVisible = false;
  const update = () => {
    const show = passed && !bottomVisible && !footerVisible;
    bar.classList.toggle('show', show);
    document.documentElement.style.setProperty('--sticky-h', (show ? bar.offsetHeight : 0) + 'px');
  };
  window.addEventListener('resize', update);
  // "passed" = the trigger block is on screen no more AND is above the viewport (not below it).
  // While the preview is not live the block is display:none (zero size), which counts as not passed.
  new IntersectionObserver(es => {
    const e = es[es.length - 1], r = e.boundingClientRect;
    passed = !e.isIntersecting && r.height > 0 && r.bottom <= navH;
    update();
  }, { rootMargin: `-${navH}px 0px 0px 0px` }).observe(trigger);
  if (bottom) new IntersectionObserver(es => { bottomVisible = es[0].isIntersecting; update(); }).observe(bottom);
  if (footer) new IntersectionObserver(es => { footerVisible = es[0].isIntersecting; update(); }).observe(footer);
}

// Put the visitor's own store first. Both badges always stay visible, and
// desktop keeps the default order, so a wrong guess costs nothing.
function initStoreOrder() {
  const ua = navigator.userAgent || '';
  const isIos = /iPhone|iPad|iPod/i.test(ua) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  // Google Play is not offered in the EEA/UK/CH: show both stores big there.
  const tz = (Intl.DateTimeFormat().resolvedOptions().timeZone || '');
  if (/^Europe\//.test(tz) || /^Atlantic\/(Reykjavik|Canary|Madeira|Azores)$/.test(tz)) document.documentElement.classList.add('eu');
  if (isIos) document.documentElement.classList.add('os-ios');
  else if (isAndroid) document.documentElement.classList.add('os-android');
}

/* ─── PODIUM CAROUSEL (mobile) ───────────────────── */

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

  initCampaignVisitor();
  initStoreOrder();
  initStoreLinks();
  initStickyCta();
  initHeroPillars();
  initAppPreview();
  initNavPop();
  initPillars();

  initScrollReveal();
  initFormulaReveal();
  initCountUp();
  initHeroCounter();
  initVolumeChart();
  initMidBars();
});
