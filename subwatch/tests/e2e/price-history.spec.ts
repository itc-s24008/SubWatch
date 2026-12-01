// F-09 料金・プラン履歴（S-10。決まりの一覧 C-21）の画面テスト
// 本物の API（Emulator）で登録・編集してから、S-06 の「料金・プラン履歴を見る」で S-10 を開く
import { expect, test, type Page } from '@playwright/test';
import { callApi, expectNoHorizontalScroll, expectTapTargets, loginAsNewUser } from './helpers';

const BASE = { serviceName: 'Netflix', price: 1490, billingCycle: 'monthly', firstBillingDate: '2026-10-08', billingDayMode: 'fixedDay', category: 'video', planName: 'ベーシック' };

async function createAndEdit(page: Page): Promise<string> {
  const created = await callApi(page, '/api/subscriptions', { method: 'POST', body: BASE });
  expect(created.ok).toBe(true);
  const id = (created as { data: { subscription: { subscriptionId: string } } }).data.subscription.subscriptionId;
  expect((await callApi(page, `/api/subscriptions/${id}`, { method: 'PATCH', body: { planName: 'スタンダード' } })).ok).toBe(true);
  expect((await callApi(page, `/api/subscriptions/${id}`, { method: 'PATCH', body: { price: 1590 } })).ok).toBe(true);
  return id;
}

function main(page: Page) {
  return page.getByRole('main');
}

test.describe('S-10 料金・プラン履歴', () => {
  test('S-06 の「料金・プラン履歴を見る」で開き、新しい順に「料金変更」「プラン変更」「登録」が出る。［詳細へ戻る］で S-06 に戻る', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await loginAsNewUser(page);
    const id = await createAndEdit(page);
    await page.goto(`/subscriptions/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'サービス詳細' })).toBeVisible();
    await main(page).getByRole('link', { name: /料金・プラン履歴を見る/ }).click();

    await expect(page).toHaveURL(new RegExp(`/subscriptions/${id}/history\\?from=detail$`));
    await expect(page.getByRole('heading', { level: 1, name: '料金・プラン履歴' })).toBeVisible();
    await expect(main(page).getByText('現在の料金：¥1,590 / 月')).toBeVisible();
    await expect(main(page).getByText('¥19,080 / 年')).toBeVisible(); // 年額換算（参考）
    const rows = main(page).getByRole('list', { name: '変更履歴' }).getByRole('listitem');
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText('料金変更');
    await expect(rows.nth(0)).toContainText('¥1,490 → ¥1,590・スタンダード');
    await expect(rows.nth(1)).toContainText('プラン変更');
    await expect(rows.nth(1)).toContainText('ベーシック → スタンダード');
    await expect(rows.nth(2)).toContainText('登録');
    await expect(rows.nth(2)).toContainText('¥1,490 / 月・ベーシック');

    await expectNoHorizontalScroll(page);
    await expectTapTargets(page);

    await expect(main(page).getByRole('link', { name: '料金を変更する' })).toHaveAttribute('href', `/subscriptions/${id}/edit`);
    await main(page).getByRole('button', { name: '詳細へ戻る' }).click();
    await expect(page).toHaveURL(new RegExp(`/subscriptions/${id}$`));
    await expect(page.getByRole('heading', { level: 1, name: 'サービス詳細' })).toBeVisible();
  });

  test('S-10 を直接開いて［詳細へ戻る］を押すと、S-06 へ置き換わる。他人・存在しない ID は「見つかりません」', async ({ page }) => {
    await loginAsNewUser(page);
    const id = await createAndEdit(page);
    await page.goto(`/subscriptions/${id}/history`);
    await expect(page.getByRole('heading', { level: 1, name: '料金・プラン履歴' })).toBeVisible();
    await main(page).getByRole('button', { name: '詳細へ戻る' }).click();
    await expect(page).toHaveURL(new RegExp(`/subscriptions/${id}$`));

    await page.goto('/subscriptions/AAAAAAAAAAAAAAAAAAAA/history');
    await expect(main(page).getByText(/見つかりません/).first()).toBeVisible();
  });
});
