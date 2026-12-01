// F-13 サービスアイコンのドメイン決定（05-07）。機能設計書 詳細_F-13・共通ロジック「ドメイン決定（lib/icon.ts）」・
// 図（フローチャート）「F-13 アイコンのドメイン決定」のとおり。ブラウザだけで使う計算（firebase を import しない。保存しない）
//
//   normalizeIconName(s)：辞書と比べる形（NFKC → 小文字 → 空白〔半角・全角〕を除く）。同名の判定（duplicateKey）とは別
//   domainFromWebsiteUrl(url)：公式サイト URL のホスト名（小文字・末尾のドットを除く。www. は残す）。
//     URL として読めない・http(s) でない・IP アドレス・localhost・内部ホストなら null（手順1）
//   dictionaryMatch(serviceName)：正規化したサービス名が辞書の name か別名と完全一致したサービス（無ければ null。手順2）
//   resolveIconDomain(serviceName, websiteUrl)：公式サイト URL → 辞書の完全一致 の順でドメインを決める（決まらなければ null）。
//     公式サイト URL のドメインが決まったときは、辞書は見ない
//   faviconUrl(domain)：https://a.favicon.im/{ドメイン}?throw-error-on-404=true（手順3）
//   iconCandidates(input, limit = 5)：S-05 の候補（前方一致の組を先、部分一致の組を後。組の中は辞書の順。手順5）
import dictionary from '@/data/icon-dictionary.json';
import type { Category } from '@/lib/types';

export interface IconService {
  name: string;
  aliases: string[];
  domain: string;
  category: Category;
}

export const ICON_SERVICES: readonly IconService[] = (dictionary as { services: IconService[] }).services;

export function normalizeIconName(s: string): string {
  return s.normalize('NFKC').toLowerCase().replace(/[\s　]/g, '');
}

const INTERNAL_SUFFIXES = ['.local', '.internal', '.lan', '.localhost'];

function isIpv4(host: string): boolean {
  // URL の解釈で、10進・16進・8進の数字で書いた IPv4 も「a.b.c.d」の形になる
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

export function domainFromWebsiteUrl(url: string | null | undefined): string | null {
  if (typeof url !== 'string' || url.trim() === '') return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const host = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (host === '') return null;
  if (host.startsWith('[') || host.includes(':')) return null; // IPv6
  if (isIpv4(host)) return null;
  if (host === 'localhost') return null;
  if (!host.includes('.')) return null; // ドットを含まない名前（内部ホスト）
  if (INTERNAL_SUFFIXES.some((suffix) => host.endsWith(suffix))) return null;
  return host;
}

// 正規化した name・別名 → サービス（同じ形が2件あれば、辞書で先のもの）
const EXACT_INDEX: ReadonlyMap<string, IconService> = (() => {
  const index = new Map<string, IconService>();
  for (const service of ICON_SERVICES) {
    for (const key of [service.name, ...service.aliases]) {
      const normalized = normalizeIconName(key);
      if (normalized !== '' && !index.has(normalized)) index.set(normalized, service);
    }
  }
  return index;
})();

export function dictionaryMatch(serviceName: string | null | undefined): IconService | null {
  if (typeof serviceName !== 'string') return null;
  const normalized = normalizeIconName(serviceName);
  if (normalized === '') return null;
  return EXACT_INDEX.get(normalized) ?? null;
}

export function resolveIconDomain(serviceName: string | null | undefined, websiteUrl: string | null | undefined): string | null {
  return domainFromWebsiteUrl(websiteUrl) ?? dictionaryMatch(serviceName)?.domain ?? null;
}

export function faviconUrl(domain: string): string {
  return `https://a.favicon.im/${domain}?throw-error-on-404=true`;
}

export function iconCandidates(input: string, limit = 5): IconService[] {
  const query = normalizeIconName(input);
  if (query === '') return [];
  const prefix: IconService[] = [];
  const partial: IconService[] = [];
  for (const service of ICON_SERVICES) {
    const keys = [service.name, ...service.aliases].map(normalizeIconName);
    if (keys.some((key) => key.startsWith(query))) prefix.push(service);
    else if (keys.some((key) => key.includes(query))) partial.push(service);
  }
  return [...prefix, ...partial].slice(0, limit);
}
