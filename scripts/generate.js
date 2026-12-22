#!/usr/bin/env node
/**
 * Generates index.html, es/index.html, and pt/index.html from template.html
 * + i18n/{lang}.json. Run before every deploy (see README in this folder).
 *
 * Single source of truth: template.html holds the page structure with
 * {{key}} (text, HTML-escaped) and {{{key}}} (raw HTML) placeholders. Each
 * i18n/{lang}.json holds that language's copy, keyed the same way script.js's
 * old TRANSLATIONS dict was. No content is hand-duplicated between files.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const TEMPLATE_PATH = path.join(ROOT, 'template.html');

const LOCALES = [
  { code: 'en', htmlLang: 'en', ogLocale: 'en_US', urlPath: '/', outFile: path.join(ROOT, 'index.html') },
  { code: 'es', htmlLang: 'es', ogLocale: 'es_LA', urlPath: '/es/', outFile: path.join(ROOT, 'es', 'index.html') },
  { code: 'pt', htmlLang: 'pt-BR', ogLocale: 'pt_BR', urlPath: '/pt/', outFile: path.join(ROOT, 'pt', 'index.html') },
];

// Creators page: same three languages, its own template and copy (i18n/cr.*.json).
const CREATORS_TEMPLATE_PATH = path.join(ROOT, 'creators.template.html');
const CREATORS_LOCALES = LOCALES.map((l) => ({
  ...l,
  urlPath: `${l.urlPath}creators/`,
  outFile: path.join(path.dirname(l.outFile), 'creators', 'index.html'),
}));

function escapeHtml(str) {
  // Escapes for both text-node and attribute-value contexts (some {{key}}
  // placeholders land inside content="..."/placeholder="..." attributes),
  // so quotes are escaped too even though none of today's plain-text values
  // contain one.
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeJsonString(str) {
  // Escape for embedding inside a JSON string literal that's already
  // sitting inside "..." in the template (so we only need to escape
  // backslashes, double quotes, and newlines -- not re-wrap in quotes).
  return String(str)
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n');
}

function renderTemplate(template, data, locale) {
  const tokens = {
    ...data,
    __html_lang: locale.htmlLang,
    __og_locale: locale.ogLocale,
    __canonical_url: `https://app-volum.com${locale.urlPath}`,
  };

  // Split on <script type="application/ld+json"> blocks so we can apply
  // JSON-safe escaping only within them; everywhere else gets HTML escaping
  // for {{key}} and raw substitution for {{{key}}} (trusted, hand-authored
  // markup fragments like form_consent's <a> link).
  const parts = template.split(/(<script type="application\/ld\+json">[\s\S]*?<\/script>)/g);

  return parts
    .map((part) => {
      const isJsonLd = part.startsWith('<script type="application/ld+json">');
      let out = part;
      // Raw HTML placeholders first (longer token), then plain text ones.
      out = out.replace(/\{\{\{(\w+)\}\}\}/g, (m, key) => {
        if (!(key in tokens)) throw new Error(`Missing key "${key}" for locale ${locale.code}`);
        return tokens[key]; // trusted raw HTML, no escaping
      });
      out = out.replace(/\{\{(\w+)\}\}/g, (m, key) => {
        if (!(key in tokens)) throw new Error(`Missing key "${key}" for locale ${locale.code}`);
        return isJsonLd ? escapeJsonString(tokens[key]) : escapeHtml(tokens[key]);
      });
      return out;
    })
    .join('');
}

function writeSitemap() {
  // lastmod = newest edit among the template and the copy files, so the date
  // only moves when the content does.
  const sources = [TEMPLATE_PATH, ...LOCALES.map((l) => path.join(ROOT, 'i18n', l.code + '.json'))];
  const newest = Math.max(...sources.map((f) => fs.statSync(f).mtimeMs));
  const lastmod = new Date(newest).toISOString().slice(0, 10);
  const base = 'https://app-volum.com';
  const alternates = [
    ...LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.htmlLang}" href="${base}${l.urlPath}"/>`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${base}/"/>`,
  ].join('\n');
  const urls = LOCALES.map((l) => [
    '  <url>',
    `    <loc>${base}${l.urlPath}</loc>`,
    `    <lastmod>${lastmod}</lastmod>`,
    '    <changefreq>weekly</changefreq>',
    `    <priority>${l.code === 'en' ? '1.0' : '0.9'}</priority>`,
    alternates,
    '  </url>',
  ].join('\n')).join('\n');
  const creatorDate = new Date(Math.max(...[CREATORS_TEMPLATE_PATH, ...LOCALES.map((l) => path.join(ROOT, 'i18n', `cr.${l.code}.json`))]
    .map((f) => fs.statSync(f).mtimeMs))).toISOString().slice(0, 10);
  const creatorAlternates = [
    ...CREATORS_LOCALES.map((l) => `    <xhtml:link rel="alternate" hreflang="${l.htmlLang}" href="${base}${l.urlPath}"/>`),
    `    <xhtml:link rel="alternate" hreflang="x-default" href="${base}/creators/"/>`,
  ].join('\n');
  const creatorUrls = CREATORS_LOCALES.map((l) => [
    '  <url>',
    `    <loc>${base}${l.urlPath}</loc>`,
    `    <lastmod>${creatorDate}</lastmod>`,
    '    <changefreq>monthly</changefreq>',
    '    <priority>0.6</priority>',
    creatorAlternates,
    '  </url>',
  ].join('\n')).join('\n');
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">\n' +
    urls + '\n' + creatorUrls + '\n</urlset>\n';
  fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), xml, 'utf8');
  console.log('Wrote sitemap.xml (lastmod ' + lastmod + ')');
}

function main() {
  const template = fs.readFileSync(TEMPLATE_PATH, 'utf8');

  for (const locale of LOCALES) {
    const dataPath = path.join(ROOT, 'i18n', `${locale.code}.json`);
    const data = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
    // Interactive phone preview text (nested, so it lives in its own file). Embedded as JSON.
    const apPath = path.join(ROOT, 'i18n', `ap.${locale.code}.json`);
    if (fs.existsSync(apPath)) {
      data.ap_strings_json = JSON.stringify(JSON.parse(fs.readFileSync(apPath, 'utf8'))).replace(/</g, '\\u003c');
    }
    const html = renderTemplate(template, data, locale);
    fs.mkdirSync(path.dirname(locale.outFile), { recursive: true });
    fs.writeFileSync(locale.outFile, html, 'utf8');
    console.log(`Wrote ${path.relative(ROOT, locale.outFile)}`);
  }
  const creatorsTemplate = fs.readFileSync(CREATORS_TEMPLATE_PATH, 'utf8');
  for (const locale of CREATORS_LOCALES) {
    const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'i18n', `cr.${locale.code}.json`), 'utf8'));
    fs.mkdirSync(path.dirname(locale.outFile), { recursive: true });
    fs.writeFileSync(locale.outFile, renderTemplate(creatorsTemplate, data, locale), 'utf8');
    console.log(`Wrote ${path.relative(ROOT, locale.outFile)}`);
  }
  writeSitemap();
}

main();
