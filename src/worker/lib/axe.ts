// ユドナリウムAxe（オンラインセッションの卓のWebアプリ。以下Axe）との連携。運営者がWorkerのsecretのAXE_URLに、Axeのアドレスを置いたときだけ使う。
// 連携は画面だけ（卓の準備の窓のGMのボタンが、GMのブラウザの中で、開いたAxeの窓に卓の中身を渡す）。APIもログインの連携も無く、サーバーからは何も送らない。
// 渡す処理は画面（src/client/features/console/model/axe.ts）。ここでは、置かれたアドレスを確かめて整えるだけ

/** 開発サーバーで、AXE_URLを置いていないときに使う手元のAxe（Axeの開発サーバーの既定のポート） */
export const DEV_AXE_URL = 'http://localhost:4200/';

/** 使えないアドレスのことを、ログに出したか（要求のたびに出さない） */
let warned = false;
/** 値があるのに使えない。運営者がログで気づけるようにする（値は出さない） */
function unusable(why: string): string {
  if (!warned) console.warn('AXE_URLを使えません: ' + why);
  warned = true;
  return '';
}

/**
 * Axeのアドレス。置いていない・読めないときは空。下の階層（https://example.com/axe/）に置かれることがあるので、パスは残し、? と # から後ろは捨てる。
 * httpsだけを受け付ける（開発サーバーでは、手元のアドレスだけhttpも通す）
 */
export function axeBase(env: { AXE_URL?: string }): string {
  const raw = import.meta.env?.DEV && env.AXE_URL === undefined ? DEV_AXE_URL : env.AXE_URL;
  if (!raw) return '';
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return unusable('https:// から始まるアドレスではありません');
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(import.meta.env?.DEV && url.protocol === 'http:' && local)) return unusable('https:// だけを使えます');
  return url.origin + url.pathname;
}
