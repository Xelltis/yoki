// ユドナリウムAxeに卓の中身を渡す（卓の準備の窓のGMのボタン。prep/AxeBox.tsx）。
// 秘匿HOも渡すので、中身はURLに載せない（アドレス欄・履歴・サーバーの記録に残るため）。URLには1回だけの合言葉だけを載せ、開いた窓から
// 合言葉の付いた返事が来たら、その窓へpostMessageで1回だけ送る。Yokiのページに Cross-Origin-Opener-Policy を付けると渡せなくなる。
// 形（v1）はAxeと約束している。欄を増やすだけならvは1のまま（Axeは知らない欄を読まない）。意味を変えるときはvを上げ、Axeも同時に直す
import { type ConsoleData, type ConsoleSession, PREP_MAX } from '../../../../shared/api';
import { gmsOf, isGm } from '../../../../shared/gm';
import { byId, me } from './model';

/** これだけ待っても返事が無ければ、まだ来ないことを知らせる（待つのは続ける。Axeの読み込みに時間がかかることがあるため） */
export const AXE_SLOW_MS = 15_000;
/** 返事を待つのをやめるまでの時間 */
export const AXE_WAIT_MS = 120_000;
/** Axeの窓が閉じられたかを見る間隔 */
const AXE_LOOK_MS = 1000;

/** Axeに渡す卓。人は、Yokiの画面に出している名前で渡す（DiscordのIDは渡さない） */
export type AxeSession = {
  type: 'yoki:session';
  v: 1;
  nonce: string;
  group: { name: string; url: string };
  session: {
    id: string; name: string; system: string;
    /** 日付はYYYY-MM-DD、時刻はHH:MM。決まっていなければ空 */
    date: string; start: string; end: string; zone: 'Asia/Tokyo';
    gms: string[]; members: string[]; watch: string[];
  };
  slots: { pos: number; label: string; summary: string; secret: string; assigned: string }[];
  /** 参加者が出したキャラシ */
  sheets: { member: string; pc: string; url: string }[];
};

/** 送った・窓を開けなかった（ポップアップの許可が無い）・返事が来なかった・渡す中身を読めなかった・送る前にAxeの窓が閉じられた（Axeのページが Cross-Origin-Opener-Policy を付けて、つながりが切れたときも） */
export type AxeResult = 'sent' | 'blocked' | 'timeout' | 'unread' | 'closed';

/** 渡す卓を作る。行けなくなった人も、参加者のまま入れる（印は渡さない。Axeと決めた） */
export function axeSession(d: ConsoleData, s: ConsoleSession, nonce: string): AxeSession {
  return {
    type: 'yoki:session', v: 1, nonce,
    group: { name: d.title, url: d.appUrl },
    session: {
      id: s.id, name: s.name, system: d.scenarios.find((x) => x.id === s.scenarioId)?.system ?? '',
      date: s.date, start: s.start, end: s.end, zone: 'Asia/Tokyo',
      gms: gmsOf(s), members: s.members, watch: s.watch,
    },
    slots: s.prep.slots.slice(0, PREP_MAX.slots).map((x) => ({ pos: x.pos, label: x.label, summary: x.summary, secret: x.secret ?? '', assigned: x.assigned })),
    sheets: s.members.flatMap((member) => {
      const sheet = s.prep.sheets[member];
      return sheet?.url ? [{ member, pc: sheet.pc, url: sheet.url }] : [];
    }),
  };
}

/**
 * 渡す直前に読み直した画面データから、渡す卓を作る。渡せなければ、理由（画面に出す文）を投げる。
 * axeUrlは、開いた窓のアドレス。運営者がAxeのアドレスを替えた・消したあとの古い画面から、前のAxeへ渡さない。
 * 名前がGMと同じでも秘匿HOを読めない人がいる（グループから外れ、同じ名前で入り直した人）。空の秘匿HOを渡して済んだことにしない
 */
export function axeSessionNow(d: ConsoleData, id: string, nonce: string, axeUrl: string): AxeSession {
  if (d.axeUrl !== axeUrl) throw new Error('運営者がAxeのアドレスを変えました。画面を読み込み直してください。');
  const s = byId(d, id);
  if (!s || !isGm(s, me(d))) throw new Error('卓が消されたか、あなたがこの卓のGMではなくなりました。');
  if (s.prep.slots.some((x) => x.hasSecret && x.secret === null)) throw new Error('この卓に、あなたが読めない秘匿HOがあります。');
  return axeSession(d, s, nonce);
}

/** 開くAxeのURL。卓の中身は載せない */
export function axeOpenUrl(axeUrl: string, origin: string, nonce: string): string {
  return axeUrl + '#from-yoki?' + new URLSearchParams({ v: '1', o: origin, n: nonce }).toString();
}

function isReady(data: unknown, nonce: string): boolean {
  const m = data as { type?: unknown; v?: unknown; nonce?: unknown } | null;
  return !!m && m.type === 'axe:ready' && m.v === 1 && m.nonce === nonce;
}

/** 使うwindowの口（テストで差し替える） */
type Host = Pick<Window, 'open' | 'addEventListener' | 'removeEventListener' | 'setTimeout' | 'clearTimeout' | 'setInterval' | 'clearInterval'> & { location: { origin: string } };

/**
 * Axeを新しいタブで開き、返事が来たら、卓の中身をreadで読んで渡す。押した処理の中で、そのまま呼ぶ（待ってから呼ぶと、ブラウザが窓を止める）。
 * 読むのを返事のあとにするのは、画面のデータには、ほかのGMの変更などが入っていないことがあるため。
 * 返事は、Axeのorigin・開いた窓・合言葉の3つがそろったものだけを受け、ほかは黙って捨てる。
 * 返すのは、待つのをやめる関数（押し直したときと、準備の窓を閉じたときに使う。closeがtrueなら、卓を送っていない窓も閉じる。呼んだあとは、何も渡さず、onも呼ばない）
 */
export function handToAxe(
  host: Host, axeUrl: string, read: (nonce: string) => Promise<AxeSession>,
  /** slowは返事がなかなか来ないとき（まだ待っている）、heardは返事が来て中身を読み始めたとき、doneは終わったときに1回だけ。reasonはunreadの理由 */
  on: { slow: () => void; heard: () => void; done: (result: AxeResult, reason: string) => void },
): (close?: boolean) => void {
  const nonce = crypto.randomUUID();
  const axeOrigin = new URL(axeUrl).origin;
  // noopenerを付けると、窓をつかめず渡せない
  const win = host.open(axeOpenUrl(axeUrl, host.location.origin, nonce), '_blank');
  if (!win) { on.done('blocked', ''); return () => {}; }
  let over = false, sent = false;
  /** 返事を待つのをやめる（窓が閉じられたかは、送るまで見る） */
  const deaf = () => { host.removeEventListener('message', hear); host.clearTimeout(slow); host.clearTimeout(limit); };
  const stop = () => { deaf(); host.clearInterval(look); };
  const end = (result: AxeResult, reason = '') => { if (!over) { over = true; stop(); on.done(result, reason); } };
  const hear = (ev: MessageEvent) => {
    if (ev.origin !== axeOrigin || ev.source !== win || !isReady(ev.data, nonce)) return;
    deaf();
    on.heard();
    read(nonce).then((message) => {
      if (over) return;
      // 閉じた窓へのpostMessageは、失敗しても分からない
      if (win.closed) { end('closed'); return; }
      win.postMessage(message, axeOrigin);
      sent = true;
      end('sent');
    }, (e: unknown) => { end('unread', e instanceof Error ? e.message : String(e)); });
  };
  const slow = host.setTimeout(on.slow, AXE_SLOW_MS);
  const limit = host.setTimeout(() => { end('timeout'); }, AXE_WAIT_MS);
  const look = host.setInterval(() => { if (win.closed) end('closed'); }, AXE_LOOK_MS);
  host.addEventListener('message', hear);
  return (close = false) => {
    over = true;
    stop();
    if (close && !sent) win.close();
  };
}
