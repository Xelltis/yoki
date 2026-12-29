// 日本語の検査に足した、日本語と英数字のあいだの半角空白の見つけ方（tools/ja-space.mjs）
import { expect, test } from 'vitest';
import { spacedWords } from '../../tools/ja-space.mjs';

const at = (...lines) => spacedWords(lines.join('\n')).map((f) => f.line);

test('空白があれば、行の番号で指摘する。1文字の数字・行の頭・点を含む語・後ろが漢字の語・見出し・表も見る', () => {
  expect(at('Googleでログインします。', 'ここから Google でログイン', 'Google でログイン', 'この 1 つを使う', 'ここから v1.98.0 を使う', 'Google 連携を使う', '## Yoki の使い方', '| 1 つ | 2 |', '**Yoki** は使う', '100% を保つ', 'S012 を開く', 'S001から S012 まで')).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  expect(spacedWords('  - Google でログイン')).toEqual([{ line: 1, snippet: '- Google でログイン' }]);
});

test('先頭の設定（frontmatter）も見る。サイトのトップページの文は、全部そこにある', () => {
  expect(at('---', 'title: Yoki', '    details: Google でログインできます。', '---', '本文')).toEqual([3]);
});

test('残してよい空白と、見ない所', () => {
  expect(at('2026-10-05 10:00に始まる', '◯ と △ を付ける', '「名前 (2)」のように', '次の `npm test` を動かす', '詳しくは [Discord](./discord) を見る', '右上の <Ui icon="add">Botを招く</Ui> を押す', '「Git アカウント」を開く', '10月9日 21:00に始まる', '10月9日 21時に始まる', 'S012 灰色の図書館を開く', 'S012 はじまりの館を開く', 'S012 からくり館')).toEqual([]);
  expect(at('```', 'この Yoki のコード', '```', 'この Yoki の本文')).toEqual([4]);
  // 1行で閉じるコードは、囲みの始まりではない
  expect(at('```js foo``` の本文', 'Google でログイン')).toEqual([2]);
  expect(at('> ```', '> この Yoki のコード', '> ```', '> この Yoki の本文')).toEqual([4]);
  expect(at('- ```js', '  この Yoki のコード', '  ```', 'この Yoki の本文')).toEqual([4]);
  expect(at('> ```', '> この Yoki のコード', '', 'この Yoki の本文')).toEqual([4]);
  expect(at('```md', '- ```', '> ```', 'この Yoki のコード', '```', 'この Yoki の本文')).toEqual([6]);
  // 囲みの中の、別の囲みの印では閉じない
  expect(at('````', '```js', 'この Yoki のコード', '```', 'この Yoki のコード', '````', 'この Yoki の本文')).toEqual([7]);
  expect(at('~~~', '```', 'この Yoki のコード', '~~~', 'この Yoki の本文')).toEqual([5]);
});
