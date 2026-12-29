// 日本語の検査に足した、英数字の前後の半角空白の見つけ方（tools/ja-space.mjs）
import { expect, test } from 'vitest';
import { spacedWords } from '../../tools/ja-space.mjs';

const at = (...lines) => spacedWords(lines.join('\n')).map((f) => f.line);

test('英数字の語の前後に空白があれば、行の番号で指摘する', () => {
  expect(at('ここからGoogleでログインします。', 'ここから Google でログインします。', '[手順](./a) のあとで Google を開く')).toEqual([2, 3]);
  expect(spacedWords('  - ここから Google でログイン')).toEqual([{ line: 1, snippet: '- ここから Google でログイン' }]);
});

test('残してよい空白と、見ない所', () => {
  expect(at('2026-10-05 10:00 に始まる', '◯ と △ を付ける', '名前 (2) のように', '次の `npm test` を動かす', '詳しくは [Discord](./discord) を見る')).toEqual([]);
  expect(at('---', 'title: この Yoki の説明', '---', '# この Yoki の説明', '| この Yoki の表 |', '> この Yoki の引用', '```', 'この Yoki のコード', '```', 'この Yoki の本文')).toEqual([10]);
});
