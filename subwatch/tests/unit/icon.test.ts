// lib/icon.ts の単体テスト（05-07。F-13）。期待値は機能設計書 詳細_F-13（手順1〜5・テストの場面）・共通ロジック「ドメイン決定」、
// 要件定義書 2.機能要件(F-13) の受入条件、テスト一覧 No.39・40。辞書の件数と出どころは決まりの一覧 C-23
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import dictionary from '@/data/icon-dictionary.json';
import sources from '@/data/icon-dictionary-sources.json';
import {
  ICON_SERVICES,
  dictionaryMatch,
  domainFromWebsiteUrl,
  faviconUrl,
  iconCandidates,
  normalizeIconName,
  resolveIconDomain,
} from '@/lib/icon';

describe('辞書（data/icon-dictionary.json）', () => {
  it('1,000件以上で、件数は count と同じ。どれも name・aliases・domain・category を持つ（C-23）', () => {
    expect(ICON_SERVICES.length).toBeGreaterThanOrEqual(1000);
    expect(ICON_SERVICES).toHaveLength(dictionary.count);
    for (const service of ICON_SERVICES) {
      expect(typeof service.name).toBe('string');
      expect(Array.isArray(service.aliases)).toBe(true);
      expect(service.domain).toMatch(/^[a-z0-9.-]+\.[a-z]+$/);
      expect(['video', 'music', 'cloud', 'learning', 'ai', 'game', 'news', 'work', 'other']).toContain(service.category);
    }
  });

  it('正規化した name・別名は、辞書の中で1つのサービスにだけ付く（どのアイコンになるか1つに決まる。C-23）', () => {
    const owners = new Map<string, string>();
    const duplicates: string[] = [];
    for (const service of ICON_SERVICES) {
      for (const key of new Set([service.name, ...service.aliases].map(normalizeIconName))) {
        expect(key).not.toBe('');
        if (owners.has(key)) duplicates.push(`${key}（${owners.get(key)}・${service.name}）`);
        else owners.set(key, service.name);
      }
    }
    expect(duplicates).toEqual([]);
  });

  it('どのサービスも、出どころ（data/icon-dictionary-sources.json）に同じ name・domain の記録がある（C-23）', () => {
    const records = new Map(sources.services.map((record) => [record.name, record]));
    expect(sources.services).toHaveLength(ICON_SERVICES.length);
    for (const service of ICON_SERVICES) {
      const record = records.get(service.name);
      expect(record, service.name).toBeDefined();
      expect(record?.domain, service.name).toBe(service.domain);
      expect(['site', 'site-moved', 'wikidata', 'appstore', 'pr22', 'human'], service.name).toContain(record?.evidence);
      expect(record?.detail, service.name).not.toBe('');
    }
  });

  it('出どころのファイルは、アプリ（lib/icon.ts）から読まない（ブラウザのプログラムに入れない）', () => {
    const source = readFileSync(path.join(process.cwd(), 'lib/icon.ts'), 'utf8');
    expect(source).not.toContain('icon-dictionary-sources');
  });
});

describe('normalizeIconName：NFKC → 小文字 → 空白（半角・全角）を除く', () => {
  it('全角英数字・大文字・空白をそろえる', () => {
    expect(normalizeIconName('ＮＥＴＦＬＩＸ')).toBe('netflix');
    expect(normalizeIconName(' Disney　Plus ')).toBe('disneyplus');
    expect(normalizeIconName('ﾈｯﾄﾌﾘｯｸｽ')).toBe('ネットフリックス');
  });
});

describe('domainFromWebsiteUrl（手順1）', () => {
  it('http(s) のホスト名を小文字にし、末尾のドットを除く。www. は残す。ポート・パス・クエリは使わない', () => {
    expect(domainFromWebsiteUrl('https://www.netflix.com')).toBe('www.netflix.com');
    expect(domainFromWebsiteUrl('HTTPS://WWW.Example.COM./path?q=1#x')).toBe('www.example.com');
    expect(domainFromWebsiteUrl('http://example.co.jp:8080/a/b')).toBe('example.co.jp');
  });

  it('URL として読めない値・http(s) でない値・空は null（websiteUrl が無いときと同じ）', () => {
    expect(domainFromWebsiteUrl(null)).toBeNull();
    expect(domainFromWebsiteUrl(undefined)).toBeNull();
    expect(domainFromWebsiteUrl('')).toBeNull();
    expect(domainFromWebsiteUrl('netflix.com')).toBeNull();
    expect(domainFromWebsiteUrl('ftp://example.com')).toBeNull();
    expect(domainFromWebsiteUrl('javascript:alert(1)')).toBeNull();
    expect(domainFromWebsiteUrl('https://')).toBeNull();
  });

  it('IP アドレス（IPv4・IPv6、10進・16進の数字で書いた IPv4）は null', () => {
    expect(domainFromWebsiteUrl('http://192.168.0.1/')).toBeNull();
    expect(domainFromWebsiteUrl('http://[::1]/')).toBeNull();
    expect(domainFromWebsiteUrl('https://[2001:db8::1]:8443/')).toBeNull();
    expect(domainFromWebsiteUrl('http://2130706433/')).toBeNull(); // 10進
    expect(domainFromWebsiteUrl('http://0x7f000001/')).toBeNull(); // 16進
    expect(domainFromWebsiteUrl('http://0x7f.0.0.1/')).toBeNull();
  });

  it('localhost・内部ホスト（ドットを含まない名前、.local・.internal・.lan・.localhost で終わる名前）は null', () => {
    expect(domainFromWebsiteUrl('http://localhost:3000')).toBeNull();
    expect(domainFromWebsiteUrl('http://LOCALHOST./')).toBeNull();
    expect(domainFromWebsiteUrl('http://intranet/')).toBeNull();
    expect(domainFromWebsiteUrl('http://printer.local/')).toBeNull();
    expect(domainFromWebsiteUrl('http://svc.internal/')).toBeNull();
    expect(domainFromWebsiteUrl('http://nas.lan/')).toBeNull();
    expect(domainFromWebsiteUrl('http://app.localhost/')).toBeNull();
  });
});

describe('dictionaryMatch（手順2）：name・別名との完全一致だけ', () => {
  it('完全一致・別名一致', () => {
    expect(dictionaryMatch('Netflix')?.domain).toBe('netflix.com');
    expect(dictionaryMatch('ネットフリックス')?.domain).toBe('netflix.com');
    expect(dictionaryMatch('Disney Plus')?.domain).toBe('disneyplus.com');
  });

  it('よく使う呼び方の別名でも引ける（C-23 で足したもの）', () => {
    expect(dictionaryMatch('アマプラ')?.domain).toBe('amazon.co.jp');
    expect(dictionaryMatch('アマゾン')?.domain).toBe('amazon.co.jp');
    expect(dictionaryMatch('amazon')?.domain).toBe('amazon.co.jp');
    expect(dictionaryMatch('テラサ')?.domain).toBe('telasa.jp');
    expect(dictionaryMatch('ドコモ')?.domain).toBe('www.docomo.ne.jp');
    expect(dictionaryMatch('モンスト')?.domain).toBe('www.monster-strike.com');
    expect(dictionaryMatch('道新')?.domain).toBe('www.hokkaido-np.co.jp');
  });

  it('全角・大文字小文字・空白の違いは同じとみなす', () => {
    expect(dictionaryMatch('ＮＥＴＦＬＩＸ')?.domain).toBe('netflix.com');
    expect(dictionaryMatch('  netflix ')?.domain).toBe('netflix.com');
    expect(dictionaryMatch('disney　plus')?.domain).toBe('disneyplus.com');
  });

  it('部分一致は自動採用しない（「Box」は Box、「Drop」は無し、「Dropbox」は Dropbox）', () => {
    expect(dictionaryMatch('Box')?.domain).toBe('box.com');
    expect(dictionaryMatch('Drop')).toBeNull();
    expect(dictionaryMatch('Dropbox')?.domain).toBe('dropbox.com');
    expect(dictionaryMatch('Netflix プレミアム')).toBeNull();
    expect(dictionaryMatch('')).toBeNull();
    expect(dictionaryMatch('   ')).toBeNull();
  });
});

describe('resolveIconDomain：公式サイト URL → 辞書の完全一致 → null', () => {
  it('No.39 辞書にある名前（Netflix）で公式サイト URL が未入力なら netflix.com', () => {
    expect(resolveIconDomain('Netflix', null)).toBe('netflix.com');
    expect(faviconUrl(resolveIconDomain('Netflix', null)!)).toBe('https://a.favicon.im/netflix.com?throw-error-on-404=true');
  });

  it('No.40 辞書にない名前で公式サイト URL が未入力なら null（頭文字）', () => {
    expect(resolveIconDomain('マイ動画サービス', null)).toBeNull();
    expect(resolveIconDomain('Drop', '')).toBeNull();
  });

  it('公式サイト URL のドメインを先に使う（辞書は見ない）', () => {
    expect(resolveIconDomain('Netflix', 'https://www.netflix.com')).toBe('www.netflix.com');
    expect(resolveIconDomain('マイ動画サービス', 'https://example.com/top')).toBe('example.com');
  });

  it('公式サイト URL が IP・localhost・読めない値なら、websiteUrl が無いときと同じ（辞書を見る）', () => {
    expect(resolveIconDomain('Netflix', 'http://127.0.0.1/')).toBe('netflix.com');
    expect(resolveIconDomain('Netflix', 'http://localhost/')).toBe('netflix.com');
    expect(resolveIconDomain('Netflix', 'not a url')).toBe('netflix.com');
    expect(resolveIconDomain('マイ動画サービス', 'http://localhost/')).toBeNull();
  });
});

describe('iconCandidates（手順5）', () => {
  it('空（空白だけを含む）なら候補を出さない', () => {
    expect(iconCandidates('')).toEqual([]);
    expect(iconCandidates('　 ')).toEqual([]);
  });

  it('前方一致の組を先、部分一致の組を後。組の中は辞書の順。表示は辞書の name', () => {
    expect(iconCandidates('box').map((s) => s.name)).toEqual(['Box', 'Dropbox', 'Xbox Game Pass', 'DramaBox', 'KKBOX']);
    expect(iconCandidates('Drop').map((s) => s.name)).toEqual(['Dropbox', 'Dropbox Sign', 'Raindrop.io']);
  });

  it('最大5件', () => {
    const names = iconCandidates('p').map((s) => s.name);
    expect(names).toHaveLength(5);
    expect(names).toEqual(['Amazon Prime Video', 'Pandora', 'Proton', 'pCloud', 'Progate']);
  });

  it('別名からも探し、1つのサービスは1回だけ出す（name か別名のどれかが前方一致なら前方一致の組）', () => {
    expect(iconCandidates('ネットフ').map((s) => s.name)).toEqual(['Netflix']);
    expect(iconCandidates('ＮＥＴ').map((s) => s.name)[0]).toBe('Netflix');
    const prime = iconCandidates('prime').map((s) => s.name);
    expect(prime[0]).toBe('Amazon Prime Video'); // 別名「Prime Video」が前方一致
    expect(new Set(prime).size).toBe(prime.length);
  });
});
