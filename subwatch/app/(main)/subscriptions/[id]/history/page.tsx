'use client';
// S-10 料金・プラン履歴画面（F-09。決まりの一覧 C-21。画面設計書「参考_将来機能(S-10)」の①〜⑧を、MVP の画面としてそろえた）
//   ① サービス名・アイコン・「現在の料金：¥1,590 / 月」
//   ② 現在の料金・③ 年額換算（参考）
//   ④「変更履歴」と、タイムライン（⑤⑥：日付・何が変わったか・前 → 後。新しい順。lib/price-history.ts）
//   ⑦［料金を変更する］（S-05 の編集へ）・⑧［詳細へ戻る］（S-06 から開いたとき〔?from=detail〕は戻る。直接開いたときは S-06 へ置き換える）
//   データは GET /api/subscriptions/:id の priceHistory（S-06 と同じ読み込み。useSubscription）。読み込み中・失敗・404 は S-06 と同じ
//   記録は編集で料金・プラン名・請求周期を変えたときだけ（自動では調べない）
import { useParams, useRouter } from 'next/navigation';
import { IconBadge } from '@/components/IconBadge';
import { SubscriptionNotFound } from '@/components/SubscriptionNotFound';
import { Button, Card, LoadError, Loading, PageTitle } from '@/components/ui';
import { formatYen } from '@/lib/format';
import { HISTORY_MESSAGES, historyEvents, historyItemsOf, priceWithUnit } from '@/lib/price-history';
import { annualEquivalentOf } from '@/lib/subscription-detail';
import type { SubscriptionDto } from '@/lib/types';
import { useSubscription } from '@/lib/use-subscription';

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const { status, subscription, error, reload } = useSubscription(id);
  return (
    <>
      <PageTitle brand>{HISTORY_MESSAGES.title}</PageTitle>
      <main className="p-4">
        {status === 'loading' && <Loading />}
        {status === 'error' && <LoadError error={error} onRetry={reload} />}
        {status === 'notFound' && <SubscriptionNotFound />}
        {status === 'ready' && subscription && <History subscription={subscription} />}
      </main>
    </>
  );
}

function History({ subscription }: { subscription: SubscriptionDto }) {
  const router = useRouter();
  const detailPath = `/subscriptions/${encodeURIComponent(subscription.subscriptionId)}`;
  const items = historyItemsOf(subscription);
  const events = historyEvents(items);
  const annual = annualEquivalentOf(subscription.price, subscription.billingCycle);
  const current = priceWithUnit(subscription.price, subscription.billingCycle);
  const hasBaseline = events.some((event) => event.kind === 'baseline');

  // ⑧ S-06 から開いたとき（?from=detail）は戻る（S-06 の位置もそのまま）。それ以外（URL を直接開いた・ほかの画面から）は、
  // 前の画面が S-06 とは限らないので、S-06 へ置き換える
  function back() {
    const fromDetail = new URLSearchParams(window.location.search).get('from') === 'detail';
    if (fromDetail && window.history.length > 1) router.back();
    else router.replace(detailPath);
  }

  return (
    <div className="flex flex-col gap-4">
      {/* ① サービス名 */}
      <Card as="section">
        <div className="flex items-center gap-4">
          <IconBadge serviceName={subscription.serviceName} websiteUrl={subscription.websiteUrl} size={56} />
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-xl font-bold">{subscription.serviceName}</h2>
            <p className="text-sm text-gray-500">
              {HISTORY_MESSAGES.currentPrice}：{current}
            </p>
          </div>
        </div>
      </Card>

      {/* ② 現在の料金・③ 年額換算（参考） */}
      <div className="grid grid-cols-2 gap-3">
        <Card>
          <p className="text-sm text-gray-500">{HISTORY_MESSAGES.currentPrice}</p>
          <p className="mt-2 break-all text-xl font-bold">{current}</p>
        </Card>
        <Card>
          <p className="text-sm text-gray-500">{HISTORY_MESSAGES.annual}</p>
          <p className="mt-2 break-all text-xl font-bold">{annual === null ? '―' : `${formatYen(annual)} / 年`}</p>
        </Card>
      </div>

      {/* ④ 変更履歴（⑤⑥ タイムライン。新しい順） */}
      <section aria-labelledby="price-history-heading" className="flex flex-col gap-3">
        <h2 id="price-history-heading" className="mt-2 text-lg font-bold">
          {HISTORY_MESSAGES.heading}
        </h2>
        <ol aria-label={HISTORY_MESSAGES.heading} className="relative flex flex-col gap-3 pl-6">
          <span aria-hidden="true" className="absolute bottom-4 left-[7px] top-4 w-[3px] rounded-full bg-blue-200" />
          {events.map((event, index) => (
            <li key={`${index}-${event.date}`} className="relative">
              <span aria-hidden="true" className="absolute -left-[22px] top-4 h-3 w-3 rounded-full border-2 border-white bg-brand" />
              <Card>
                <p className="text-xs font-bold text-gray-500">{event.date}</p>
                <p className="mt-1 font-bold">{event.title}</p>
                <p className="mt-1 break-words text-sm text-gray-500">{event.detail}</p>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      {/* ⑦ 料金を変更する・⑧ 詳細へ戻る */}
      <div className="grid grid-cols-2 gap-3">
        <Button href={`${detailPath}/edit`}>{HISTORY_MESSAGES.changePrice}</Button>
        <Button variant="secondary" onClick={back}>
          {HISTORY_MESSAGES.backToDetail}
        </Button>
      </div>

      <div className="rounded-2xl bg-brand-light p-4 text-sm text-gray-600">
        <p>{HISTORY_MESSAGES.note}</p>
        {hasBaseline && <p className="mt-1">{HISTORY_MESSAGES.baselineNote}</p>}
      </div>
    </div>
  );
}
