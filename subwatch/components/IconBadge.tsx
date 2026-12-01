'use client';
// サービスのアイコン（共通部品）。各画面は、この部品を使う（画面ごとに頭文字の表示を作らない）
// 頭文字：サービス名の前後の空白を除いた最初の1文字（英字は大文字）を角丸四角で出す（04-01）。
// favicon（F-13。05-07）：ドメインを「公式サイトの URL → 辞書の完全一致」の順に決め（lib/icon.ts）、
//   https://a.favicon.im/{ドメイン}?throw-error-on-404=true をブラウザが <img> で直接読む（サーバーでは取りに行かない。保存しない）。
//   - 読み込めるまでは頭文字を出し、読み込めたら画像に替える（頭文字と同じ大きさ・同じ角丸の四角に、縦横の比を変えずに収める。背景は白）
//   - ドメインが決まらない・読み込みに失敗（onerror）したときは頭文字。公式サイトの URL で失敗しても、辞書には戻らない
//   - 最初の表示では待たずに読む。表示した後でドメインが変わったら（S-05 の入力）、0.5秒変わらなくなってから読む（待つ間は頭文字）
//   - 同じページの中で一度失敗したドメインは、もう一度は取りに行かず頭文字にする（ページを読み直すまで）
//   - initialOnly のとき（S-07・S-08）は、いつも頭文字（画像を取りに行かない）
//
// props：
//   serviceName：サービス名
//   websiteUrl?：公式サイトの URL（ドメインの決定に使う）
//   size?：一辺の px（既定 40）
//   initialOnly?：true なら頭文字だけ（S-07・S-08 が付ける）
//
// useIconHint(serviceName, websiteUrl)：S-05 の案内「公式サイトのURLを入れるとアイコンが表示されます」を出すか
//   （サービス名が入っていて、ドメインが決まらない、または画像の読み込みに失敗したとき true。読み込みを待つ間・読み込めたときは false）
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { faviconUrl, resolveIconDomain } from '@/lib/icon';

export interface IconBadgeProps {
  serviceName: string;
  websiteUrl?: string | null;
  size?: number;
  initialOnly?: boolean;
}

export function initialOf(serviceName: string): string {
  const trimmed = serviceName.replace(/^[\s　]+|[\s　]+$/g, '');
  const first = Array.from(trimmed)[0] ?? '';
  return /^[a-z]$/.test(first) ? first.toUpperCase() : first;
}

// ---- 読み込みの結果（ページの中だけで持つ。保存しない） ----
type LoadResult = 'loaded' | 'failed';
const loadResults = new Map<string, LoadResult>();
const listeners = new Set<() => void>();
let version = 0;

function recordResult(domain: string, result: LoadResult): void {
  if (loadResults.get(domain) === result) return;
  loadResults.set(domain, result);
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function useLoadResultsVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => 0,
  );
}

const DOMAIN_CHANGE_DELAY_MS = 500;

// 画像を読むドメイン（最初の表示では待たない。後から変わったときは 0.5秒変わらなくなってから）
const NOT_YET = Symbol('notYet');
function useDebouncedDomain(domain: string | null): string | null {
  const [active, setActive] = useState<string | null>(null);
  const previousRef = useRef<string | null | typeof NOT_YET>(NOT_YET);
  useEffect(() => {
    const previous = previousRef.current;
    previousRef.current = domain;
    if (previous === NOT_YET || previous === domain) {
      setActive(domain); // 最初の表示（開発時の effect の2回目の実行を含む）
      return;
    }
    setActive(null); // 待つ間は頭文字
    if (domain === null) return;
    const timer = setTimeout(() => setActive(domain), DOMAIN_CHANGE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [domain]);
  return active === domain ? active : null;
}

export function useIconHint(serviceName: string, websiteUrl?: string | null): boolean {
  useLoadResultsVersion();
  if (serviceName.trim() === '') return false;
  const domain = resolveIconDomain(serviceName, websiteUrl);
  if (domain === null) return true;
  return loadResults.get(domain) === 'failed';
}

export function IconBadge({ serviceName, websiteUrl = null, size = 40, initialOnly = false }: IconBadgeProps) {
  useLoadResultsVersion();
  const domain = initialOnly ? null : resolveIconDomain(serviceName, websiteUrl);
  const activeDomain = useDebouncedDomain(domain);
  const imageDomain = activeDomain !== null && loadResults.get(activeDomain) !== 'failed' ? activeDomain : null;
  const showImage = imageDomain !== null && loadResults.get(imageDomain) === 'loaded';

  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-xl font-bold ${
        showImage ? 'bg-white' : 'bg-brand-light text-brand'
      }`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.45) }}
    >
      {showImage ? null : initialOf(serviceName)}
      {imageDomain !== null ? (
        <img
          key={imageDomain}
          src={faviconUrl(imageDomain)}
          referrerPolicy="no-referrer"
          alt=""
          width={size}
          height={size}
          className={`absolute inset-0 h-full w-full object-contain ${showImage ? '' : 'invisible'}`}
          ref={(element) => {
            // 読み込みが先に終わっていたとき（キャッシュ）は、onLoad・onError を待たずに結果を入れる
            if (element?.complete) recordResult(imageDomain, element.naturalWidth > 0 ? 'loaded' : 'failed');
          }}
          onLoad={() => recordResult(imageDomain, 'loaded')}
          onError={() => recordResult(imageDomain, 'failed')}
        />
      ) : null}
    </span>
  );
}
