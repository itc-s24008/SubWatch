// F-13 の辞書（data/icon-dictionary.json）に入れるサービスのドメインを、AI の記憶だけで決めないための確認（決まりの一覧 C-23）
// 人が行う作業の道具（アプリからは使わない。テストからも呼ばない。外部のサイトへ通信する）
//
//   subwatch/ で：
//     node scripts/verify-icon-dictionary.mjs --in 候補.jsonl --out 結果.json [--cache キャッシュ.json]
//     node scripts/verify-icon-dictionary.mjs --in data/icon-dictionary.json --out 結果.json   （今の辞書を確かめ直す）
//
//   --in    候補（1行に1件の JSON：{"name","aliases","domain","category"}）か、辞書の JSON（services の配列）
//   --out   結果（1件ごとの確認の結果と、合否 verdict〔pass／review〕・理由）
//   --cache 通信の結果を残すファイル（やり直すときに同じサイトへもう一度通信しない）
//
// 確かめること（どれも記録する）
//   1. 公式サイト：https://{domain}/ を開く（転送は追う）。最後の URL のホストが同じサイト（登録できるドメインが同じ）で、
//      ページの題（title・og:site_name・application-name）に、名前か別名が入っていれば合格（site）
//   2. Wikidata：名前で探した項目の名前・別名が、名前か別名と完全一致し、その「公式サイト」（P856）が同じサイトなら合格（wikidata）
//   3. App Store（日本）：アプリの名前に名前か別名が入り、開発元のサイト（sellerUrl）が同じサイトなら合格（appstore）
//   合否：1 か、2・3 のどちらかで合格し、かつ公式サイトが別のサイトへ転送されていない（名前を引けない・開けないサイトは除く）なら pass。
//         別のサイトへ転送されても、転送先の題に名前か別名が入っていれば pass にし、ドメインを転送先のホストにする（movedFrom に元を残す）。
//         ほかは review（人が見る）。名前か別名が英語の辞書の小文字の単語（/usr/share/dict/words）・英数字2文字以下なら、generic の印を付ける
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, value, i, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[i + 1]]] : pairs), []),
);
if (!args.in || !args.out) {
  console.error('使い方：node scripts/verify-icon-dictionary.mjs --in 候補.jsonl --out 結果.json [--cache キャッシュ.json]');
  process.exit(1);
}

const UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';
const cache = args.cache && existsSync(args.cache) ? JSON.parse(readFileSync(args.cache, 'utf8')) : {};
let cacheDirty = 0;
function saveCache(force = false) {
  if (!args.cache || (!force && cacheDirty < 20)) return;
  writeFileSync(args.cache, JSON.stringify(cache));
  cacheDirty = 0;
}
async function cached(key, fn) {
  if (key in cache) return cache[key];
  const value = await fn();
  cache[key] = value;
  cacheDirty += 1;
  saveCache();
  return value;
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// lib/icon.ts の normalizeIconName と同じ（NFKC → 小文字 → 空白を除く）
const normalize = (s) => s.normalize('NFKC').toLowerCase().replace(/[\s　]/g, '');
// 題との比べ方：上に加えて、記号（・-_.!+'’:など）も除く
const loose = (s) => normalize(s).replace(/[・\-‐–—_.!！+＋'’:：,，、。|｜/()（）「」【】\[\]]/g, '');

// 登録できるドメイン（公開接尾辞の一覧の代わりに、よく使う2段の接尾辞だけを見る）
const SECOND_LEVEL = new Set(
  'co.jp ne.jp or.jp ac.jp go.jp gr.jp ed.jp lg.jp ad.jp co.uk org.uk ac.uk com.au net.au co.kr com.cn com.tw com.hk com.sg co.nz com.br co.in'.split(' '),
);
function siteOf(host) {
  const labels = host.toLowerCase().replace(/^www\./, '').split('.');
  const lastTwo = labels.slice(-2).join('.');
  return SECOND_LEVEL.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo;
}
const sameSite = (a, b) => Boolean(a && b) && siteOf(a) === siteOf(b);
const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
};

const ENGLISH_WORDS = existsSync('/usr/share/dict/words')
  ? new Set(readFileSync('/usr/share/dict/words', 'utf8').split('\n').map((w) => w.trim()).filter((w) => /^[a-z]+$/.test(w))) // 小文字だけの語（固有名詞は除く）
  : new Set();
function genericKeys(service) {
  return [service.name, ...service.aliases].filter((key) => {
    const n = normalize(key);
    return (/^[a-z0-9]+$/.test(n) && n.length <= 2) || ENGLISH_WORDS.has(n);
  });
}

function titleOf(html) {
  const pick = (re) => (re.exec(html)?.[1] ?? '').replace(/&amp;/g, '&').replace(/&#39;|&#x27;/g, "'").replace(/&quot;/g, '"').trim();
  return [
    pick(/<title[^>]*>([\s\S]*?)<\/title>/i),
    pick(/<meta[^>]+property=["']og:site_name["'][^>]*content=["']([^"']*)/i),
    pick(/<meta[^>]+content=["']([^"']*)["'][^>]*property=["']og:site_name["']/i),
    pick(/<meta[^>]+name=["']application-name["'][^>]*content=["']([^"']*)/i),
  ]
    .filter(Boolean)
    .join(' | ')
    .slice(0, 300);
}

// ページの文字コード（Content-Type か <meta charset>）で読む。日本の古いサイトの Shift_JIS・EUC-JP を化けさせないため
function decodeHtml(bytes, contentType) {
  const head = new TextDecoder('latin1').decode(bytes.slice(0, 4096));
  const charset = (/charset=["']?([\w-]+)/i.exec(contentType)?.[1] ?? /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1] ?? 'utf-8').toLowerCase();
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

async function checkSite(domain) {
  return cached(`site:${domain}`, async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`https://${domain}/`, {
        redirect: 'follow',
        signal: controller.signal,
        headers: { 'User-Agent': UA, 'Accept-Language': 'ja,en;q=0.8', Accept: 'text/html' },
      });
      const html = decodeHtml(new Uint8Array(await res.arrayBuffer()), res.headers.get('content-type') ?? '').slice(0, 400_000);
      return { status: res.status, finalUrl: res.url, title: titleOf(html) };
    } catch (error) {
      const code = error?.cause?.code ?? error?.name ?? 'ERROR';
      return { status: 0, finalUrl: '', title: '', error: String(code) };
    } finally {
      clearTimeout(timer);
    }
  });
}

async function getJson(url, { retries = 5, wait = 10_000 } = {}) {
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    const res = await fetch(url, { headers: { 'User-Agent': 'subwatch-icon-dictionary-check/1.0' } });
    if (res.status === 429 || res.status >= 500) {
      await sleep(wait * (attempt + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  }
  throw new Error('too many retries');
}

async function checkWikidata(service) {
  const keys = new Set([service.name, ...service.aliases].map(normalize));
  return cached(`wd:${service.name}|${service.domain}`, async () => {
    const ids = new Set();
    for (const language of ['ja', 'en']) {
      const q = new URLSearchParams({ action: 'wbsearchentities', search: service.name, language, uselang: language, limit: '5', format: 'json' });
      const found = await getJson(`https://www.wikidata.org/w/api.php?${q}`);
      for (const item of found.search ?? []) ids.add(item.id);
      await sleep(1_000);
    }
    if (ids.size === 0) return { match: false, hosts: [] };
    const q = new URLSearchParams({ action: 'wbgetentities', ids: [...ids].join('|'), props: 'claims|labels|aliases', languages: 'ja|en', format: 'json' });
    const entities = (await getJson(`https://www.wikidata.org/w/api.php?${q}`)).entities ?? {};
    await sleep(1_000);
    const hosts = [];
    for (const [id, entity] of Object.entries(entities)) {
      const names = [
        ...Object.values(entity.labels ?? {}).map((l) => l.value),
        ...Object.values(entity.aliases ?? {}).flat().map((a) => a.value),
      ].map(normalize);
      const urls = (entity.claims?.P856 ?? []).map((c) => c.mainsnak?.datavalue?.value).filter(Boolean);
      const sites = urls.map(hostOf);
      hosts.push(...sites);
      if (names.some((n) => keys.has(n)) && sites.some((h) => sameSite(h, service.domain))) {
        return { match: true, id, url: urls.find((u) => sameSite(hostOf(u), service.domain)) };
      }
    }
    return { match: false, hosts: [...new Set(hosts)].slice(0, 5) };
  });
}

async function checkAppStore(service) {
  const keys = [service.name, ...service.aliases].map(loose).filter((k) => k.length >= 2);
  return cached(`as:${service.name}|${service.domain}`, async () => {
    const q = new URLSearchParams({ term: service.name, country: 'jp', entity: 'software', limit: '10' });
    const found = await getJson(`https://itunes.apple.com/search?${q}`, { wait: 30_000 });
    await sleep(3_200); // 1分に約20回まで
    for (const app of found.results ?? []) {
      const track = loose(app.trackName ?? '');
      if (keys.some((k) => track.includes(k)) && sameSite(hostOf(app.sellerUrl ?? ''), service.domain)) {
        return { match: true, trackId: app.trackId, trackName: app.trackName, sellerUrl: app.sellerUrl };
      }
    }
    return { match: false, sellers: [...new Set((found.results ?? []).map((a) => hostOf(a.sellerUrl ?? '')).filter(Boolean))].slice(0, 5) };
  });
}

function readServices(file) {
  const text = readFileSync(file, 'utf8');
  if (file.endsWith('.json')) return JSON.parse(text).services;
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

const services = readServices(args.in).map((s) => ({ ...s, aliases: s.aliases ?? [], domain: String(s.domain).toLowerCase() }));
console.log(`${services.length}件を確かめます`);

// 1. 公式サイト（同時に6件）
const siteResults = await pool(services, 6, async (service, i) => {
  const site = await checkSite(service.domain);
  const finalHost = hostOf(site.finalUrl);
  const titleKey = loose(site.title);
  const titleHit = [service.name, ...service.aliases].map(loose).some((k) => k.length >= 2 && titleKey.includes(k));
  if ((i + 1) % 100 === 0) console.log(`  公式サイト ${i + 1}/${services.length}`);
  return { ...site, finalHost, sameSite: sameSite(finalHost, service.domain), titleHit };
});
saveCache(true);

// 2・3. 公式サイトで決まらなかったものだけ、Wikidata と App Store（1件ずつ。相手の回数の制限を守る）
const results = [];
for (const [i, service] of services.entries()) {
  const site = siteResults[i];
  const result = { ...service, site, generic: genericKeys(service) };
  const redirectedAway = site.status > 0 && site.finalHost !== '' && !site.sameSite;
  const siteOk = site.status >= 200 && site.status < 300 && site.sameSite && site.titleHit;
  if (!siteOk && !redirectedAway) {
    try {
      result.wikidata = await checkWikidata(service);
      if (!result.wikidata.match) result.appstore = await checkAppStore(service);
    } catch (error) {
      result.lookupError = String(error);
    }
  }
  const unreachable = site.status === 0 && /ENOTFOUND|EAI_AGAIN|ECONNREFUSED/.test(site.error ?? '');
  // 別のサイトへ転送されても、転送先の題に名前か別名が入っていれば、同じサービスが新しいドメインへ移ったとみなし、転送先のホストを使う
  const moved = redirectedAway && site.status >= 200 && site.status < 300 && site.titleHit;
  if (moved) {
    result.movedFrom = service.domain;
    result.domain = site.finalHost;
  }
  const sourceOk = siteOk || moved || result.wikidata?.match || result.appstore?.match;
  result.verdict = sourceOk && (!redirectedAway || moved) && !unreachable ? 'pass' : 'review';
  result.reason = moved
    ? `転送先の題（${service.domain} → ${site.finalHost}）`
    : redirectedAway
      ? `別のサイトへ転送（${site.finalHost}）`
    : unreachable
      ? `開けない（${site.error}）`
      : sourceOk
        ? siteOk
          ? '公式サイトの題'
          : result.wikidata?.match
            ? `Wikidata ${result.wikidata.id}`
            : `App Store ${result.appstore.trackId}`
        : `確かめられない（公式サイト ${site.status || site.error}・題「${site.title.slice(0, 40)}」）`;
  results.push(result);
  if ((i + 1) % 50 === 0) {
    console.log(`  判定 ${i + 1}/${services.length}`);
    saveCache(true);
  }
}
saveCache(true);
writeFileSync(args.out, JSON.stringify(results, null, 1));
const pass = results.filter((r) => r.verdict === 'pass').length;
console.log(`pass ${pass}・review ${results.length - pass}・generic の印 ${results.filter((r) => r.generic.length > 0).length}`);
