// 開発サーバー（vite.config.tsの設定）をこの場で立て、使い終わったら止める。e2e（smoke.js）と、サイトのスクリーンショット（website/tools/screenshots.js）が使う。
// D1は、手元のもの（.wrangler/state）の写しを使う。サンプルの作り直しや登録で、手元の開発のデータを変えないためと、書き込みを速くするため（tools/fast-tmp.ts）
import fs from 'node:fs';
import path from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';
import { fastTmp } from '../../tools/fast-tmp.ts';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** 手元のD1を、一時フォルダに写す（開発サーバーが動いていても、途中の状態は写らない）。返すのは、vite.config.tsのpersistStateに渡すフォルダ */
async function copyState() {
  const d1 = 'v3/d1/miniflare-D1DatabaseObject';
  const from = path.join(root, '.wrangler/state', d1), state = fastTmp('e2e');
  if (!fs.existsSync(from)) throw new Error('手元のD1がありません。先に npm run db:migrate:local を動かしてください');
  fs.mkdirSync(path.join(state, d1), { recursive: true });
  for (const f of fs.readdirSync(from).filter((x) => x.endsWith('.sqlite'))) {
    const db = new DatabaseSync(path.join(from, f), { readOnly: true });
    try { await backup(db, path.join(state, d1, f)); } finally { db.close(); }
  }
  return state;
}

/** 開発サーバーを立ててfn(サーバーのURL) を回す。終わったら（失敗しても）止める */
export async function withDevServer(fn) {
  process.env.YOKI_STATE_DIR = await copyState();
  const server = await createServer({ configFile: path.join(root, 'vite.config.ts'), logLevel: 'warn' });
  await server.listen();
  try {
    return await fn(server.resolvedUrls.local[0]);
  } finally {
    await server.close();
  }
}

/** 開発用ログインで、サンプルのグループに入る（pageはPlaywrightのページ） */
export async function devLogin(page, base, as = 'ひより') {
  await page.goto(base);
  await page.selectOption('#devAs', as);
  await Promise.all([page.waitForURL('**/g/sample/'), page.click('#devForm button')]);
  await page.waitForFunction('window.yoki && yoki.D && yoki.D.sessions && yoki.D.sessions.length > 0', null, { timeout: 30000 });
}
