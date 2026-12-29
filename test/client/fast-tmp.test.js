// テストが使う一時フォルダ（tools/fast-tmp.ts）
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from 'vitest';

const tool = path.join(import.meta.dirname, '../../tools/fast-tmp.ts');
/** 別のプロセスで作り、終わったあとの様子を見る。placeは置き場所（TMPDIR）、bodyは作ったあと（dirに道が入る）にすること */
function run(place, body = '') {
  const code = `import { fastTmp } from ${JSON.stringify(tool)}; import fs from 'node:fs'; const dir = fastTmp('t'); fs.writeFileSync(dir + '/x', ''); console.log(dir); ${body}`;
  return spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', env: { ...process.env, TMPDIR: place } });
}

test('決めてある置き場所（TMPDIR）に作り、プロセスが終わると消える。落ちても消える', () => {
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'place-'));
  for (const body of ['', "throw new Error('落ちた')"]) {
    const made = run(place, body).stdout.trim();
    expect(path.dirname(made)).toBe(place);
    expect(fs.readdirSync(place)).toEqual([]);
  }
  fs.rmSync(place, { recursive: true });
});

test('強制終了で残ったものは、次に作るときに消す。動いているプロセスのものと、ほかの名前のものは残す', () => {
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'place-'));
  const left = run(place, "process.kill(process.pid, 'SIGKILL')").stdout.trim();
  expect(fs.existsSync(left)).toBe(true);
  const keep = ['yoki-t-' + process.pid + '-abc', 'yoki-other-999999999-abc', 'someone'];
  for (const f of keep) fs.mkdirSync(path.join(place, f));
  run(place);
  expect(fs.readdirSync(place).sort()).toEqual([...keep].sort());
  fs.rmSync(place, { recursive: true });
});

// 管理者（root）は何でも消せるので、確かめられない。Windowsには、この権限の決まりが無い
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('消せないものが残っていても、作れる', () => {
  const place = fs.mkdtempSync(path.join(os.tmpdir(), 'place-'));
  const stuck = path.join(place, 'yoki-t-999999999-abc');
  fs.mkdirSync(path.join(stuck, 'in'), { recursive: true });
  fs.chmodSync(stuck, 0o500);
  expect(run(place).stdout.trim()).toContain(place);
  expect(fs.existsSync(stuck)).toBe(true);
  fs.chmodSync(stuck, 0o700);
  fs.rmSync(place, { recursive: true });
});
