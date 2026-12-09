// lib/validation.ts の単体テスト（期待値は機能設計書「API共通仕様」と要件定義書「共通ルール」）
import { describe, expect, it } from 'vitest';
import {
  checkSubscriptionField,
  cleanText,
  duplicateKey,
  hasCardLikeNumber,
  hasHttpScheme,
  isHttpUrl,
  isSubscriptionId,
  validateSubscriptionCrossFields,
  validateSubscriptionFields,
} from '@/lib/validation';

const VALID = { serviceName: 'Netflix', price: 1590, billingCycle: 'monthly', firstBillingDate: '2026-10-08', billingDayMode: 'fixedDay', category: 'video' };

describe('部品', () => {
  it('hasCardLikeNumber：数字13桁以上（全角もそろえる。間に空白・ハイフン・ダッシュ・点・スラッシュ・下線が2つまで。C-24）', () => {
    expect(hasCardLikeNumber('4111111111111')).toBe(true); // 13桁
    expect(hasCardLikeNumber('411111111111')).toBe(false); // 12桁
    expect(hasCardLikeNumber('4111-1111-1111-1111')).toBe(true);
    expect(hasCardLikeNumber('4111 1111　1111 1111')).toBe(true);
    expect(hasCardLikeNumber('4111--1111-1111-1111')).toBe(true); // 間に2つまで（C-24）
    expect(hasCardLikeNumber('4111  1111  1111  1111')).toBe(true);
    expect(hasCardLikeNumber('4111---1111---1111---1111')).toBe(false); // 間に3つ
    expect(hasCardLikeNumber('1000円 2000円')).toBe(false);
    expect(hasCardLikeNumber('４１１１１１１１１１１１１')).toBe(true); // 全角数字もそろえて調べる（C-24）
    expect(hasCardLikeNumber('4111.1111.1111.1111')).toBe(true);
    expect(hasCardLikeNumber('4111/1111/1111/1111')).toBe(true);
    expect(hasCardLikeNumber('4111_1111_1111_1111')).toBe(true);
    expect(hasCardLikeNumber('4111−1111–1111―1111')).toBe(true); // マイナス記号・ダッシュ
    expect(hasCardLikeNumber('2025-12-01 2026-01-01')).toBe(false); // 日付は除いてから調べる（C-24）
    expect(hasCardLikeNumber('2025/12/01 2026/1/1')).toBe(false);
    expect(hasCardLikeNumber('090-1234-5678 0120-123-456')).toBe(false); // 0 で始まる電話番号も除く
    expect(hasCardLikeNumber('12345678901234567890123')).toBe(true); // 20桁以上も拒否
  });

  it('hasHttpScheme：http:// か https:// で始まるか（大文字小文字を区別しない）', () => {
    expect(hasHttpScheme('https://www.netflix.com')).toBe(true);
    expect(hasHttpScheme('HTTP://example.com')).toBe(true);
    expect(hasHttpScheme('javascript:alert(1)')).toBe(false);
    expect(hasHttpScheme('www.netflix.com')).toBe(false);
  });

  it('duplicateKey：前後の空白（全角を含む）を除き、英字だけを小文字にする', () => {
    expect(duplicateKey(' Netflix　')).toBe('netflix');
    expect(duplicateKey('netflix')).toBe(duplicateKey('Netflix '));
  });

  it('duplicateKey：全角と半角をそろえる（決まりの一覧 C-17）', () => {
    expect(duplicateKey('ＮＥＴＦＬＩＸ')).toBe('netflix');
    expect(duplicateKey('ｎｅｔｆｌｉｘ')).toBe('netflix');
    expect(duplicateKey('　Ｎｅｔｆｌｉｘ　')).toBe(duplicateKey('Netflix'));
    expect(duplicateKey('Ｕ－ＮＥＸＴ')).toBe(duplicateKey('U-NEXT'));
    expect(duplicateKey('ＤＡＺＮ２')).toBe('dazn2');
    expect(duplicateKey('ﾈｯﾄﾌﾘｯｸｽ')).toBe(duplicateKey('ネットフリックス'));
  });

  it('duplicateKey：見えない文字・途中の空白を除き、ダッシュをそろえる（C-24）', () => {
    expect(duplicateKey('Net flix')).toBe(duplicateKey('Netflix'));
    expect(duplicateKey('Net\u200Bflix')).toBe(duplicateKey('Netflix'));
    expect(duplicateKey('\u202ENetflix')).toBe(duplicateKey('Netflix'));
    expect(duplicateKey('U―NEXT')).toBe(duplicateKey('U-NEXT'));
    expect(duplicateKey('U−NEXT')).toBe(duplicateKey('U-NEXT'));
    expect(duplicateKey('Net\nflix')).toBe(duplicateKey('Netflix'));
  });

  it('cleanText：見えない文字を除き、制御文字を空白にする（multiline では改行とタブを残す。絵文字の接合子は残す。C-24）', () => {
    expect(cleanText('\u200B')).toBe('');
    expect(cleanText('A\u0000B')).toBe('A B');
    expect(cleanText('Net\nflix')).toBe('Net flix');
    expect(cleanText('\u202Etxet')).toBe('txet');
    expect(cleanText('\uFEFFNetflix\u2060')).toBe('Netflix');
    expect(cleanText('👨‍👩‍👧')).toBe('👨‍👩‍👧');
    expect(cleanText('1行目\n2行目\t終わり\u0007', true)).toBe('1行目\n2行目\t終わり');
  });

  it('isHttpUrl：http(s) で始まり、空白・制御文字が無く、URL として読めてホスト名がある（C-24）', () => {
    expect(isHttpUrl('https://www.netflix.com/jp')).toBe(true);
    expect(isHttpUrl('HTTPS://EXAMPLE.COM')).toBe(true);
    expect(isHttpUrl('https://例え.jp')).toBe(true);
    expect(isHttpUrl('https://')).toBe(false);
    expect(isHttpUrl('https:// ')).toBe(false);
    expect(isHttpUrl('https://exa mple.com')).toBe(false);
    expect(isHttpUrl('https://a.com\nb')).toBe(false);
    expect(isHttpUrl('https://a.com\u200B')).toBe(false);
    expect(isHttpUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpUrl('www.netflix.com')).toBe(false);
  });

  it('isSubscriptionId：英数字20文字', () => {
    expect(isSubscriptionId('abcdefghijKLMNOPQR12')).toBe(true);
    expect(isSubscriptionId('abc')).toBe(false);
    expect(isSubscriptionId('abcdefghijKLMNOPQR1_')).toBe(false);
    expect(isSubscriptionId(null)).toBe(false);
  });
});

describe('validateSubscriptionFields', () => {
  it('正しい本文は誤りが無く、省いた任意の項目に既定の値が入る。サービス名は前後の空白を除く', () => {
    const { values, errors } = validateSubscriptionFields({ ...VALID, serviceName: '  Netflix ' }, 'create');
    expect(errors).toEqual([]);
    expect(values).toMatchObject({ serviceName: 'Netflix', planName: null, trialEnabled: false, trialEndDate: null, subscriptionNotificationEnabled: true });
  });

  it('必須項目が無いときは、その項目の誤り（表の順）', () => {
    const { errors } = validateSubscriptionFields({}, 'create');
    expect(errors.map((e) => e.field)).toEqual(['serviceName', 'price', 'billingCycle', 'firstBillingDate', 'billingDayMode', 'category']);
    expect(errors.find((e) => e.field === 'category')?.message).toBe('カテゴリーを選んでください');
  });

  it('価格は 0〜10,000,000 の整数（小数・範囲外・文字列は誤り）', () => {
    for (const price of [-1, 10_000_001, 1.5, '100']) {
      const { errors } = validateSubscriptionFields({ ...VALID, price }, 'create');
      expect(errors).toEqual([{ field: 'price', code: 'VALIDATION_ERROR', message: '請求額は0〜10,000,000の整数で入力してください' }]);
    }
    expect(validateSubscriptionFields({ ...VALID, price: 0 }, 'create').errors).toEqual([]);
    expect(validateSubscriptionFields({ ...VALID, price: 10_000_000 }, 'create').errors).toEqual([]);
  });

  it('日付：文字列でない・null は VALIDATION_ERROR、空文字・不正・範囲外は INVALID_DATE（文はどちらも「正しい日付を選んでください」）', () => {
    expect(validateSubscriptionFields({ ...VALID, firstBillingDate: 20261008 }, 'create').errors[0]).toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(validateSubscriptionFields({ ...VALID, firstBillingDate: null }, 'create').errors[0]).toMatchObject({ code: 'VALIDATION_ERROR' });
    for (const date of ['', '2026-02-30', '1999-12-31', '2101-01-01', '2026/10/08']) {
      expect(validateSubscriptionFields({ ...VALID, firstBillingDate: date }, 'create').errors[0]).toEqual({
        field: 'firstBillingDate',
        code: 'INVALID_DATE',
        message: '正しい日付を選んでください',
      });
    }
  });

  it('1つの項目は、型 → 長さ → カード番号様の順で最初の1件だけ', () => {
    const long = '4111111111111' + 'あ'.repeat(80);
    expect(validateSubscriptionFields({ ...VALID, paymentMethod: long }, 'create').errors).toEqual([
      { field: 'paymentMethod', code: 'VALIDATION_ERROR', message: '支払方法は80文字以内で入力してください' },
    ]);
    expect(validateSubscriptionFields({ ...VALID, memo: 'カード 4111111111111' }, 'create').errors).toEqual([
      { field: 'memo', code: 'CARD_LIKE_VALUE', message: 'カード番号は入力できません' },
    ]);
  });

  it('文字数はコードポイントで数える（絵文字1つで1文字）', () => {
    expect(validateSubscriptionFields({ ...VALID, serviceName: '😀'.repeat(100) }, 'create').errors).toEqual([]);
    expect(validateSubscriptionFields({ ...VALID, serviceName: '😀'.repeat(101) }, 'create').errors[0].field).toBe('serviceName');
  });

  it('URL は http・https で始まる 2048 文字以内。null・空文字は null', () => {
    expect(validateSubscriptionFields({ ...VALID, cancelUrl: 'ftp://x' }, 'create').errors[0]).toMatchObject({
      field: 'cancelUrl',
      message: 'http:// か https:// から始まるURLを入力してください',
    });
    expect(validateSubscriptionFields({ ...VALID, websiteUrl: '' }, 'create').values.websiteUrl).toBeNull();
  });

  it('真偽値の項目に null や文字列を送ると誤り', () => {
    expect(validateSubscriptionFields({ ...VALID, trialEnabled: null }, 'create').errors[0]).toMatchObject({ field: 'trialEnabled', message: '入力内容を確認してください' });
    expect(validateSubscriptionFields({ ...VALID, subscriptionNotificationEnabled: 'true' }, 'create').errors[0].field).toBe('subscriptionNotificationEnabled');
  });

  it('update は送られた項目だけを調べる', () => {
    expect(validateSubscriptionFields({ price: 500 }, 'update')).toEqual({ values: { price: 500 }, errors: [] });
    expect(validateSubscriptionFields({ serviceName: null }, 'update').errors[0].field).toBe('serviceName');
  });
});

describe('validateSubscriptionCrossFields（項目の間）', () => {
  it('endOfMonth なのに請求日が月末日でない', () => {
    expect(validateSubscriptionCrossFields({ firstBillingDate: '2026-11-15', billingDayMode: 'endOfMonth', trialEnabled: false, trialEndDate: null })).toEqual([
      { field: 'billingDayMode', code: 'VALIDATION_ERROR', message: '『毎月末日』は請求日が月末日のときだけ選べます' },
    ]);
  });

  it('トライアル中で、最終無料日が無い・請求日以後。両方の誤りがあれば表の順で全部', () => {
    expect(validateSubscriptionCrossFields({ firstBillingDate: '2026-11-30', billingDayMode: 'fixedDay', trialEnabled: true, trialEndDate: null })[0].message).toBe(
      '最終無料日を入力してください',
    );
    expect(validateSubscriptionCrossFields({ firstBillingDate: '2026-11-30', billingDayMode: 'fixedDay', trialEnabled: true, trialEndDate: '2026-11-30' })[0].message).toBe(
      '最終無料日は請求日より前の日付を入力してください',
    );
    expect(
      validateSubscriptionCrossFields({ firstBillingDate: '2026-11-15', billingDayMode: 'endOfMonth', trialEnabled: true, trialEndDate: '2026-12-01' }).map((e) => e.field),
    ).toEqual(['billingDayMode', 'trialEndDate']);
  });
});

describe('変な入力の検査（12/9 の精査。C-24）', () => {
  it('サービス名：見えない文字だけは「サービス名を入力してください」。制御文字は空白にし、向きを変える文字は除いて保存する', () => {
    expect(checkSubscriptionField('serviceName', '\u200B')).toMatchObject({ ok: false, error: { field: 'serviceName', message: 'サービス名を入力してください' } });
    expect(checkSubscriptionField('serviceName', '\u200B\uFEFF\u2060')).toMatchObject({ ok: false });
    expect(checkSubscriptionField('serviceName', 'Net\nflix')).toEqual({ ok: true, value: 'Net flix' });
    expect(checkSubscriptionField('serviceName', 'A\u0000B')).toEqual({ ok: true, value: 'A B' });
    expect(checkSubscriptionField('serviceName', '\u202Exilften')).toEqual({ ok: true, value: 'xilften' });
    expect(checkSubscriptionField('serviceName', '👨‍👩‍👧‍👦')).toEqual({ ok: true, value: '👨‍👩‍👧‍👦' });
  });

  it('サービス名・プラン名のカード番号様の数字は 400 CARD_LIKE_VALUE', () => {
    expect(checkSubscriptionField('serviceName', '4111 1111 1111 1111')).toMatchObject({ ok: false, error: { code: 'CARD_LIKE_VALUE', message: 'カード番号は入力できません' } });
    expect(checkSubscriptionField('planName', '4111111111111111')).toMatchObject({ ok: false, error: { code: 'CARD_LIKE_VALUE' } });
    expect(checkSubscriptionField('serviceName', 'DAZN 2025')).toMatchObject({ ok: true });
  });

  it('メモ・支払方法：全角・点区切りのカード番号は拒否。並んだ日付・電話番号は通す', () => {
    expect(checkSubscriptionField('memo', '４１１１ １１１１ １１１１ １１１１')).toMatchObject({ ok: false, error: { code: 'CARD_LIKE_VALUE' } });
    expect(checkSubscriptionField('paymentMethod', '4111.1111.1111.1111')).toMatchObject({ ok: false, error: { code: 'CARD_LIKE_VALUE' } });
    expect(checkSubscriptionField('memo', '契約 2025-12-01 2026-01-01')).toEqual({ ok: true, value: '契約 2025-12-01 2026-01-01' });
    expect(checkSubscriptionField('memo', '連絡先 090-1234-5678 0120-123-456')).toMatchObject({ ok: true });
  });

  it('任意の文字：空白だけ・見えない文字だけは null。メモの改行は残す', () => {
    expect(checkSubscriptionField('planName', '   ')).toEqual({ ok: true, value: null });
    expect(checkSubscriptionField('paymentMethod', '\u200B')).toEqual({ ok: true, value: null });
    expect(checkSubscriptionField('memo', '\n\n')).toEqual({ ok: true, value: null });
    expect(checkSubscriptionField('memo', '1行目\n2行目')).toEqual({ ok: true, value: '1行目\n2行目' });
    expect(checkSubscriptionField('planName', ' プレミアム ')).toEqual({ ok: true, value: ' プレミアム ' }); // 前後の空白は取り除かない（B63）
  });

  it('URL：「https://」だけ・空白入りは「http:// か https:// から始まるURLを入力してください」', () => {
    for (const url of ['https://', 'https://exa mple.com', 'https://a.com\nb']) {
      expect(checkSubscriptionField('websiteUrl', url)).toMatchObject({ ok: false, error: { message: 'http:// か https:// から始まるURLを入力してください' } });
    }
    expect(checkSubscriptionField('cancelUrl', 'https://www.netflix.com/cancelplan')).toMatchObject({ ok: true });
  });
});

