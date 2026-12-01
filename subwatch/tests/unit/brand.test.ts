// components/ui.tsx の Brand（題の上や枠の中の「SubWatch」）の単体テスト
// 文字の大きさを渡したときは、既定の text-sm を付けない（両方付けると CSS の並び順で text-sm が勝ち、大きくならないため）
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Brand } from '@/components/ui';

function classOf(className?: string): string[] {
  const html = renderToStaticMarkup(createElement(Brand, { className }));
  return (/class="([^"]*)"/.exec(html)?.[1] ?? '').split(' ');
}

describe('Brand の文字の大きさ', () => {
  it('大きさを渡さなければ text-sm', () => {
    expect(classOf()).toContain('text-sm');
    expect(classOf('mb-1')).toEqual(expect.arrayContaining(['text-sm', 'mb-1']));
  });

  it.each(['text-2xl', 'text-center text-3xl', 'text-xs', 'text-base', 'text-lg', 'text-xl'])('「%s」を渡すと text-sm を付けない', (className) => {
    const classes = classOf(className);
    expect(classes).not.toContain('text-sm');
    for (const name of className.split(' ')) expect(classes).toContain(name);
  });

  it('文字の色（text-brand）や配置（text-center）は大きさとみなさない', () => {
    expect(classOf('text-center')).toContain('text-sm');
  });
});
