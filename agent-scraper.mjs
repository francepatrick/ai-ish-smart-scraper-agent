import { chromium } from 'playwright';
import { JSDOM } from 'jsdom';
import * as cheerio from 'cheerio';
import { Readability } from '@mozilla/readability';
import robotsParser from 'robots-parser';
import { fetch as undiciFetch } from 'undici';
import { URL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const args = process.argv.slice(2);
if (!args.length || args[0].startsWith('-')) {
  console.error('Usage: node agent-scraper.mjs <url> [--timeout=30000] [--mobile] [--no-js] [--maxDepth=0] [--respect-robots]');
  process.exit(1);
}
const targetUrl = args[0];
const opts = {
  timeout: getArg('--timeout', 30000, 'number'),
  mobile: hasFlag('--mobile'),
  noJs: hasFlag('--no-js'),
  maxDepth: getArg('--maxDepth', 0, 'number'),
  respectRobots: hasFlag('--respect-robots'),
};

function hasFlag(name){ return args.some(a => a === name); }
function getArg(name, def, type='string'){
  const m = args.find(a => a.startsWith(name+'='));
  if(!m) return def;
  const v = m.split('=')[1];
  if(type==='number') return Number(v);
  if(type==='boolean') return v === 'true';
  return v;
}

// Simple helper
const abs = (base, maybe) => {
  try { return new URL(maybe, base).toString(); } catch { return maybe; }
};

// Robots.txt check (if enabled)
async function allowedByRobots(url) {
  try {
    const u = new URL(url);
    const robotsUrl = `${u.origin}/robots.txt`;
    const res = await undiciFetch(robotsUrl, { redirect: 'follow' });
    const txt = await res.text();
    const robots = robotsParser(robotsUrl, txt);
    return robots.isAllowed(url, 'SmartScraperBot');
  } catch {
    // If robots retrieval fails, be permissive by default (or set false if you prefer strict)
    return true;
  }
}

async function fetchRenderedHTML(url, { timeout, mobile }) {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    userAgent: mobile
      ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
      : undefined,
    viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);

  await page.route('**/*', async (route) => {
    // Let images/fonts load but abort heavy videos to speed up
    const req = route.request();
    if (['video', 'media'].includes(req.resourceType())) return route.abort();
    return route.continue();
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  // Try to settle network; if still busy after timeout windows, proceed.
  try {
    await page.waitForLoadState('networkidle', { timeout: Math.min(timeout, 10000) });
  } catch {}
  // Give a tiny grace period for late content
  await delay(300);
  const content = await page.content();
  const finalUrl = page.url();
  await browser.close();
  return { html: content, finalUrl };
}

async function fetchRawHTML(url, { timeout }) {
  const res = await undiciFetch(url, { redirect: 'follow' });
  const html = await res.text();
  const finalUrl = res.url || url;
  return { html, finalUrl };
}

function extractMeta($, baseUrl) {
  const get = (sel) => ($(sel).attr('content') || $(sel).attr('value') || '').trim() || undefined;
  const metas = {
    title: $('head > title').first().text().trim() || undefined,
    description: $('meta[name="description"]').attr('content') || undefined,
    canonical: $('link[rel="canonical"]').attr('href') ? abs(baseUrl, $('link[rel="canonical"]').attr('href')) : undefined,
    lang: $('html').attr('lang') || undefined,
    charset: $('meta[charset]').attr('charset') || $('meta[http-equiv="Content-Type"]').attr('content') || undefined,
    og: {
      title: get('meta[property="og:title"]'),
      description: get('meta[property="og:description"]'),
      type: get('meta[property="og:type"]'),
      url: $('meta[property="og:url"]').attr('content') ? abs(baseUrl, $('meta[property="og:url"]').attr('content')) : undefined,
      image: $('meta[property="og:image"]').attr('content') ? abs(baseUrl, $('meta[property="og:image"]').attr('content')) : undefined,
      site_name: get('meta[property="og:site_name"]'),
    },
    twitter: {
      card: get('meta[name="twitter:card"]'),
      title: get('meta[name="twitter:title"]'),
      description: get('meta[name="twitter:description"]'),
      image: $('meta[name="twitter:image"]').attr('content') ? abs(baseUrl, $('meta[name="twitter:image"]').attr('content')) : undefined,
    }
  };
  return metas;
}

function extractJSONLD($) {
  const blocks = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const txt = $(el).contents().text();
    try {
      const parsed = JSON.parse(txt);
      if (Array.isArray(parsed)) blocks.push(...parsed);
      else blocks.push(parsed);
    } catch {}
  });
  return blocks;
}

function extractTables($, baseUrl) {
  const tables = [];
  $('table').each((_, table) => {
    const headers = [];
    const rows = [];
    $(table).find('tr').each((ri, tr) => {
      const cells = $(tr).children('th,td').map((_, c) => $(c).text().trim()).get();
      if (ri === 0 && $(tr).children('th').length) {
        headers.push(...cells);
      } else {
        if (headers.length && cells.length === headers.length) {
          const obj = {};
          headers.forEach((h, i) => obj[h || `col_${i+1}`] = cells[i]);
          rows.push(obj);
        } else {
          rows.push(cells);
        }
      }
    });
    if (rows.length) tables.push({ headers: headers.length ? headers : undefined, rows });
  });
  return tables;
}

function extractLinksAndAssets($, baseUrl) {
  const links = $('a[href]').map((_, a) => {
    const href = $(a).attr('href');
    const url = abs(baseUrl, href);
    return {
      text: $(a).text().trim() || undefined,
      href: url,
      rel: $(a).attr('rel') || undefined,
    };
  }).get();

  const images = $('img[src]').map((_, img) => ({
    alt: $(img).attr('alt') || undefined,
    src: abs(baseUrl, $(img).attr('src')),
    width: $(img).attr('width') || undefined,
    height: $(img).attr('height') || undefined,
  })).get();

  const resources = {
    stylesheets: $('link[rel="stylesheet"][href]').map((_, l) => abs(baseUrl, $(l).attr('href'))).get(),
    scripts: $('script[src]').map((_, s) => abs(baseUrl, $(s).attr('src'))).get(),
  };

  const origin = new URL(baseUrl).origin;
  const linkSets = {
    internal: links.filter(l => l.href.startsWith(origin)),
    external: links.filter(l => !l.href.startsWith(origin)),
  };

  return { links, linkSets, images, resources };
}

function extractTextBlocks($) {
  const headings = [];
  ['h1','h2','h3','h4','h5','h6'].forEach(h => {
    $(h).each((_, el) => headings.push({ level: h, text: $(el).text().trim() }));
  });
  const paragraphs = $('p').map((_, p) => $(p).text().trim()).get().filter(Boolean);

  // Lists
  const lists = [];
  $('ul,ol').each((_, list) => {
    const items = $(list).find('li').map((_, li) => $(li).text().trim()).get().filter(Boolean);
    if (items.length) lists.push({ type: list.tagName, items });
  });

  // Contacts
  const fullText = $('body').text();
  const emails = Array.from(new Set((fullText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [])));
  const phones = Array.from(new Set((fullText.match(/(?:\+?\d[\s-]?)?(?:\(?\d{2,4}\)?[\s-]?)?\d{3}[\s-]?\d{4,}/g) || []))).slice(0, 200);

  return { headings, paragraphs, lists, emails, phones };
}

function bestEffortMainContent(html, finalUrl) {
  // Build a DOM for Readability
  const dom = new JSDOM(html, { url: finalUrl });
  const reader = new Readability(dom.window.document);
  const article = reader.parse();

  if (article && (article.content?.trim() || '').length > 200) {
    // Also collect plain text with lightweight formatting removal
    const $ = cheerio.load(`<div id="__readability_content">${article.content}</div>`);
    const cleanText = $('#__readability_content').text().replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return {
      method: 'readability',
      title: article.title || undefined,
      text: cleanText,
      length: cleanText.length,
      byline: article.byline || undefined,
      excerpt: article.excerpt || undefined,
    };
  }

  // Heuristic fallback: pick the largest text-dense node
  const $ = cheerio.load(html);
  let best = { score: 0, text: '', title: undefined };
  $('main, article, section, div').each((_, el) => {
    const t = $(el).text().replace(/\s+/g, ' ').trim();
    const pCount = $(el).find('p').length;
    const hCount = $(el).find('h1,h2,h3').length;
    const score = t.length + pCount * 50 + hCount * 30;
    if (score > best.score) {
      best = { score, text: t, title: $('h1').first().text().trim() || $('title').first().text().trim() || undefined };
    }
  });
  return {
    method: 'heuristic',
    title: best.title,
    text: best.text.slice(0, 1_000_000),
    length: best.text.length
  };
}

async function crawl(url, depth, maxDepth, visited, opts) {
  if (visited.has(url)) return null;
  visited.add(url);

  if (opts.respectRobots) {
    const allowed = await allowedByRobots(url);
    if (!allowed) {
      return {
        url,
        skipped: true,
        reason: 'Disallowed by robots.txt',
      };
    }
  }

  // Fetch
  const { html, finalUrl } = opts.noJs
    ? await fetchRawHTML(url, opts)
    : await fetchRenderedHTML(url, opts);

  const $ = cheerio.load(html);
  const meta = extractMeta($, finalUrl);
  const jsonld = extractJSONLD($);
  const tables = extractTables($, finalUrl);
  const { links, linkSets, images, resources } = extractLinksAndAssets($, finalUrl);
  const texts = extractTextBlocks($);

  const main = bestEffortMainContent(html, finalUrl);

  // Optionally shallow-crawl more pages within the same origin
  let children = [];
  if (depth < maxDepth) {
    const origin = new URL(finalUrl).origin;
    const nextLinks = linkSets.internal
      .map(l => l.href)
      .filter(href => href.startsWith(origin))
      .slice(0, 10); // cap to avoid explosion
    for (const href of nextLinks) {
      const child = await crawl(href, depth + 1, maxDepth, visited, opts);
      if (child) children.push(child);
    }
  }

  return {
    url: finalUrl,
    fetchedAt: new Date().toISOString(),
    meta,
    main,
    texts: {
      headings: texts.headings,
      paragraphsSample: texts.paragraphs.slice(0, 50), // sample to keep output lighter
      lists: texts.lists.slice(0, 25),
      emails: texts.emails.slice(0, 50),
      phones: texts.phones.slice(0, 50),
    },
    jsonld,
    tables: tables.slice(0, 20),
    assets: {
      images: images.slice(0, 100),
      resources
    },
    links: {
      total: links.length,
      internal: linkSets.internal.length,
      external: linkSets.external.length,
      sampleInternal: linkSets.internal.slice(0, 50),
      sampleExternal: linkSets.external.slice(0, 50),
    },
    crawl: children.length ? children : undefined
  };
}

(async () => {
  try {
    const visited = new Set();
    const result = await crawl(targetUrl, 0, opts.maxDepth, visited, opts);
    process.stdout.write(JSON.stringify(result, null, 2));
  } catch (err) {
    console.error('[SCRAPER ERROR]', err?.message || err);
    process.exit(1);
  }
})();

