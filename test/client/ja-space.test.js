// 日本語の検査に足した、日本語と英数字のあいだの半角空白の見つけ方（tools/ja_space.py）。Python 3が無い手元では飛ばす（CIにはある）
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

const python = ['python3', 'python'].find((c) => (spawnSync(c, ['--version'], { encoding: 'utf8' }).stdout ?? '').startsWith('Python 3.'));
const script = path.join(import.meta.dirname, '../../tools/ja_space.py');

/** 文書ごとの、指摘された行の番号 */
function check(...docs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ja-space-'));
  try {
    const files = docs.map((lines, i) => { const f = path.join(dir, i + '.md'); fs.writeFileSync(f, lines.join('\n')); return f; });
    const r = spawnSync(python, ['-B', script, ...files], { encoding: 'utf8' });
    expect(r.stderr).toBe('');
    return JSON.parse(r.stdout).map((found) => found.map(([line]) => line));
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
}

test.skipIf(!python)('日本語と英数字のあいだの空白を、行の番号で指摘する', () => {
  expect(check(
    ['Googleでログインします。', 'ここから Google でログイン', 'この 1 つを使う', 'ここから v1.98.0 を使う', 'Google 連携を使う', '', '## Yoki の使い方', '', '**Yoki** は使う', '', '100% を保つ', '', 'S012 を開く', '', 'S001から S012 まで', '', 'S012 には秘匿HOがある'],
    ['---', 'details: Google でログインできます。', '---', '', '| この 1 つ | 2 |', '|---|---|', '', '> この Yoki の引用', '', '[Google でログイン](./a)', '', '次は <b>Google でログイン</b> です', '', '「Google でログイン」を押す'],
  )).toEqual([[2, 3, 4, 5, 7, 9, 11, 13, 15, 17], [2, 5, 8, 10, 12, 14]]);
});

test.skipIf(!python)('残してよい空白と、コードは指摘しない', () => {
  expect(check(
    ['2026-10-05 10:00に始まる', '◯ と △ を付ける', '次の `npm test` を動かす', '詳しくは [Discord](./discord) を見る', '右上の <Ui icon="add">Botを招く</Ui> を押す', 'https://example.com/a を開く', '「Git アカウント」を開く', '10月9日 21:00に始まる', 'S012 灰色の図書館を開く', '卓のS012 灰色の図書館を開く', 'S012 はじまりの館を開く', '**S012** 灰色の図書館を開く', '**10月9日** 21:00に始まる'],
    ['```md', '- ```', 'この Yoki のコード', '```', '', 'この Yoki の本文'],
    ['- ```js', '  この Yoki のコード', '  ```', '', '> - ```js', '>   この Yoki のコード', '>   ```', '>', '> この Yoki の本文'],
  )).toEqual([[], [6], [9]]);
});
