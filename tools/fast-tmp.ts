// テスト（VitestとE2E）が使う、速い一時フォルダ。
// ローカルのD1（SQLite）は書くたびにディスクへの書き込みを待つので、ディスクに置くと時間の3割ほどが待ちになり、ほかの処理がディスクを使っているあいだは
// 何倍にも延びて、テストが時間切れになる。Linuxではメモリ上のフォルダ（/dev/shm）に置く。中身は全部で数十MB
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SHM = '/dev/shm';
/** これより空きが少なければ、メモリ上には置かない */
const FREE_MB = 512;

function base(): string {
  // 置き場所を決めて動かした人のものは変えない
  if (process.env.TMPDIR) return process.env.TMPDIR;
  if (process.platform !== 'linux') return os.tmpdir();
  try {
    fs.accessSync(SHM, fs.constants.W_OK);
    const s = fs.statfsSync(SHM);
    return s.bavail * s.bsize >= FREE_MB * 1024 * 1024 ? SHM : os.tmpdir();
  } catch {
    return os.tmpdir();
  }
}

function alive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; }
}

/** 消す。消せなくても進む（置き場所を分け合うほかの利用者のもの、子のプロセスがまだ書いているもの。残ったら、次に作るときにまた消す） */
function remove(dir: string): void {
  try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* 次に消す */ }
}

/** 一時フォルダを作る。このプロセスが終わると消える。強制終了で消し残したもの（持ち主のプロセスがもう無いもの）も、次に作るときに消す */
export function fastTmp(name: string): string {
  const dir = base(), prefix = 'yoki-' + name + '-';
  for (const f of fs.readdirSync(dir)) {
    const pid = f.startsWith(prefix) ? Number(f.slice(prefix.length).split('-')[0]) : 0;
    if (pid && !alive(pid)) remove(path.join(dir, f));
  }
  const made = fs.mkdtempSync(path.join(dir, prefix + process.pid + '-'));
  process.once('exit', () => { remove(made); });
  return made;
}
