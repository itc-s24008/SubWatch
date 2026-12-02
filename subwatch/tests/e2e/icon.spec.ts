// F-13 サービスアイコン自動表示の画面テスト（05-07。Want：成功基準①の判定から除く）
// テスト一覧 No.39・40（S-04）と、詳細_F-13 の手順3〜6（S-05 の候補・案内・読み込みの時期）、S-07 は常に頭文字。
// 本物の favicon.im へは通信しない：loginAsNewUser の中で mockFavicon(page, 'failure') になっているので、
// 画像が出る場面は、その後に mockFavicon(page, 'success') を呼ぶ（後から呼んだほうが使われる）
import { expect, test, type Page } from '@playwright/test';
import { accountResponse, loginAsNewUser, mockApi, mockFavicon, subscriptionDto, waitForHydration } from './helpers';
import type { CalendarDto, SubscriptionDto } from '@/lib/types';

const NETFLIX_ICON = 'https://a.favicon.im/netflix.com?throw-error-on-404=true';
const HINT = '公式サイトのURLを入れるとアイコンが表示されます';

function card(page: Page, name: string) {
  return page.getByRole('list', { name: 'サブスク一覧' }).getByRole('listitem').filter({ hasText: name });
}

async function openList(page: Page, items: SubscriptionDto[], mode: 'success' | 'failure') {
  const user = await loginAsNewUser(page);
  const favicon = await mockFavicon(page, mode);
  await mockApi(page, 'GET', '/api/account', accountResponse(user.email));
  await mockApi(page, 'GET', '/api/subscriptions', { data: { items, totalCount: items.length } });
  await page.goto('/subscriptions');
  await expect(card(page, items[0].serviceName)).toBeVisible();
  return favicon;
}

async function openNewForm(page: Page, mode: 'success' | 'failure') {
  const user = await loginAsNewUser(page);
  const favicon = await mockFavicon(page, mode);
  await mockApi(page, 'GET', '/api/account', accountResponse(user.email));
  await mockApi(page, 'GET', '/api/subscriptions', { data: { items: [], totalCount: 0 } });
  await page.goto('/subscriptions/new');
  await expect(page.getByRole('heading', { level: 1, name: 'サブスクを追加' })).toBeVisible();
  await waitForHydration(page, 'form');
  return favicon;
}

function serviceNameBox(page: Page) {
  return page.getByRole('main').getByRole('textbox', { name: 'サービス名', exact: true });
}

function websiteUrlBox(page: Page) {
  return page.getByRole('main').getByRole('textbox', { name: '公式サイトURL（任意）', exact: true });
}

// S-05 の②の枠（アイコンと入力欄）
function serviceNameRow(page: Page) {
  return page.locator('div:has(> #serviceName)');
}

test.describe('S-04 のアイコン（No.39・40）', () => {
  test('No.39 辞書にある名前（Netflix）・公式サイトURL未入力：アイコンが出る（src は https://a.favicon.im/netflix.com?throw-error-on-404=true。頭文字は出ない）', async ({ page }) => {
    const favicon = await openList(page, [subscriptionDto({ subscriptionId: 'e2eIconNetflix000001', serviceName: 'Netflix', websiteUrl: null })], 'success');
    const netflix = card(page, 'Netflix');
    const image = netflix.locator('img');
    await expect(image).toHaveAttribute('src', NETFLIX_ICON);
    await expect(image).toHaveAttribute('referrerpolicy', 'no-referrer');
    await expect(image).toBeVisible();
    await expect(netflix.locator('span[aria-hidden="true"]').first()).not.toContainText('N');
    expect(favicon.domains()).toContain('netflix.com');
  });

  test('No.40 辞書にない名前・公式サイトURL未入力：頭文字（画像は読み込まない）', async ({ page }) => {
    const favicon = await openList(page, [subscriptionDto({ subscriptionId: 'e2eIconUnknown000001', serviceName: 'まいにち英会話', websiteUrl: null })], 'success');
    const item = card(page, 'まいにち英会話');
    await expect(item.locator('span[aria-hidden="true"]').first()).toHaveText('ま');
    await expect(item.locator('img')).toHaveCount(0);
    await page.waitForTimeout(800); // 0.5秒の待ちより長く待っても、取りに行かない
    expect(favicon.calls()).toBe(0);
  });

  test('公式サイトURLのドメインを先に使う。読み込みに失敗（onerror）したら頭文字で、辞書には戻らない', async ({ page }) => {
    const favicon = await openList(page, [subscriptionDto({ subscriptionId: 'e2eIconNetflix000002', serviceName: 'Netflix', websiteUrl: 'https://www.netflix.com/jp/' })], 'failure');
    const netflix = card(page, 'Netflix');
    await expect.poll(() => favicon.domains()).toEqual(['www.netflix.com']);
    await expect(netflix.locator('span[aria-hidden="true"]').first()).toHaveText('N');
    await expect(netflix.locator('img')).toHaveCount(0);
    await page.waitForTimeout(800);
    expect(favicon.domains()).toEqual(['www.netflix.com']); // netflix.com（辞書）は取りに行かない
  });
});

test.describe('S-05 の候補・案内（詳細_F-13 の手順3〜6）', () => {
  test('候補は前方一致を先に最大5件。選ぶとサービス名・公式サイトURL・カテゴリーが入り、アイコンが出る', async ({ page }) => {
    const favicon = await openNewForm(page, 'success');
    const main = page.getByRole('main');
    const candidates = main.getByRole('list', { name: '辞書の候補' }).getByRole('button');

    await expect(main.getByRole('list', { name: '辞書の候補' })).toHaveCount(0); // 空のときは出さない
    await expect(main.getByText(HINT)).toHaveCount(0);

    await serviceNameBox(page).fill('box');
    await expect(candidates).toHaveText([
      '候補：Box　公式サイト・カテゴリーを自動入力',
      '候補：Dropbox　公式サイト・カテゴリーを自動入力',
      '候補：Xbox Game Pass　公式サイト・カテゴリーを自動入力',
      '候補：DramaBox　公式サイト・カテゴリーを自動入力',
      '候補：KKBOX　公式サイト・カテゴリーを自動入力',
    ]);
    await serviceNameBox(page).fill('p');
    await expect(candidates).toHaveCount(5);

    await websiteUrlBox(page).fill('https://www.example.com');
    await serviceNameBox(page).fill('ネットフ');
    await expect(candidates).toHaveText(['候補：Netflix　公式サイト・カテゴリーを自動入力']);
    await candidates.first().click();
    await expect(serviceNameBox(page)).toHaveValue('Netflix');
    await expect(websiteUrlBox(page)).toHaveValue('https://netflix.com'); // 入力済みの値も置き換える
    await expect(main.getByRole('combobox', { name: 'カテゴリー', exact: true })).toHaveValue('video');
    await expect(serviceNameRow(page).locator('img')).toHaveAttribute('src', NETFLIX_ICON);
    await expect(serviceNameRow(page).locator('img')).toBeVisible();
    await expect(main.getByText(HINT)).toHaveCount(0);
    // 選んだ後も、名前に合う候補は出したまま
    await expect(candidates).toHaveText(['候補：Netflix　公式サイト・カテゴリーを自動入力']);
    expect(favicon.domains()).toContain('netflix.com');
  });

  test('頭文字のときは案内を出す（ドメインが決まらないとき・読み込みに失敗したとき）。サービス名が空なら出さない', async ({ page }) => {
    await openNewForm(page, 'failure');
    const main = page.getByRole('main');

    await serviceNameBox(page).fill('Drop'); // 辞書の完全一致ではない（候補に出るだけ）
    await expect(main.getByText(HINT)).toBeVisible();
    await expect(main.getByRole('list', { name: '辞書の候補' }).getByRole('button')).toHaveText([
      '候補：Dropbox　公式サイト・カテゴリーを自動入力',
      '候補：Dropbox Sign　公式サイト・カテゴリーを自動入力',
      '候補：Raindrop.io　公式サイト・カテゴリーを自動入力',
    ]);
    await expect(serviceNameRow(page).locator('span[aria-hidden="true"]').first()).toHaveText('D');

    await serviceNameBox(page).fill('Netflix'); // ドメインは決まるが、読み込みに失敗する
    await expect(main.getByText(HINT)).toBeVisible();
    await expect(serviceNameRow(page).locator('span[aria-hidden="true"]').first()).toHaveText('N');

    await serviceNameBox(page).fill('');
    await expect(main.getByText(HINT)).toHaveCount(0);
  });

  test('入力でドメインが変わったときは、0.5秒変わらなくなってから読み込む（1文字ごとに取りに行かない）', async ({ page }) => {
    const favicon = await openNewForm(page, 'success');
    await serviceNameBox(page).fill('自分のサービス');
    await websiteUrlBox(page).pressSequentially('https://example.com', { delay: 50 });
    await expect(serviceNameRow(page).locator('img')).toBeVisible();
    await expect(serviceNameRow(page).locator('img')).toHaveAttribute('src', 'https://a.favicon.im/example.com?throw-error-on-404=true');
    expect(favicon.domains()).toEqual(['example.com']); // example.c・example.co などは取りに行かない
    await expect(page.getByRole('main').getByText(HINT)).toHaveCount(0);
  });
});

test('S-07 のアイコンは常に頭文字（辞書にある名前でも画像を取りに行かない）', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-04T10:00:00+09:00'));
  const user = await loginAsNewUser(page);
  const favicon = await mockFavicon(page, 'success');
  await mockApi(page, 'GET', '/api/account', accountResponse(user.email));
  const november: CalendarDto = {
    month: '2026-11',
    days: [{ date: '2026-11-08', items: [{ subscriptionId: 'e2eIconNetflix000003', serviceName: 'Netflix', priceJPY: 1590 }] }],
    monthTotalJPY: 1590,
  };
  await mockApi(page, 'GET', '/api/calendar?month=2026-11', { data: november });
  await page.goto('/calendar');
  await page.getByRole('main').getByRole('button', { name: /^11月8日（日）/ }).click();
  const row = page.getByRole('main').getByRole('link', { name: /Netflix/ });
  await expect(row.locator('span[aria-hidden="true"]').first()).toHaveText('N');
  await expect(row.locator('img')).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(favicon.calls()).toBe(0);
});
