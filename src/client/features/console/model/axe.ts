// ユドナリウムAxeに卓の中身を渡す（卓の準備の窓のGMのボタン。prep/AxeBox.tsx）。
// 秘匿HOも渡すので、中身はURLに載せない（アドレス欄・履歴・サーバーの記録に残るため）。URLには1回だけの合言葉だけを載せ、開いた窓から
// 合言葉の付いた返事が来たら、その窓へpostMessageで1回だけ送る。Yokiのページに Cross-Origin-Opener-Policy を付けると渡せなくなる。
// 形（v1）はAxeと約束している。欄を増やすだけならvは1のまま（Axeは知らない欄を読まない）。意味を変えるときはvを上げ、Axeも同時に直す
import { type ConsoleData, type ConsoleSession, PREP_MAX } from '../../../../shared/api';
import { gmsOf } from '../../../../shared/gm';

/** Axeの返事を待つ時間 */
export const AXE_WAIT_MS = 15_000;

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

/** 渡した・窓を開けなかった（ポップアップの許可が無い）・返事が来なかった・渡す中身を読めなかった */
export type AxeResult = 'sent' | 'blocked' | 'timeout' | 'unread';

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

/** 開くAxeのURL。卓の中身は載せない */
export function axeOpenUrl(axeUrl: string, origin: string, nonce: string): string {
  return axeUrl + '#from-yoki?' + new URLSearchParams({ v: '1', o: origin, n: nonce }).toString();
}

function isReady(data: unknown, nonce: string): boolean {
  const m = data as { type?: unknown; v?: unknown; nonce?: unknown } | null;
  return !!m && m.type === 'axe:ready' && m.v === 1 && m.nonce === nonce;
}

/** 使うwindowの口（テストで差し替える） */
type Host = Pick<Window, 'open' | 'addEventListener' | 'removeEventListener' | 'setTimeout' | 'clearTimeout'> & { location: { origin: string } };

/**
 * Axeを新しいタブで開き、返事が来たら卓を渡す。押した処理の中で、そのまま呼ぶ（待ってから呼ぶと、ブラウザが窓を止める）。
 * 渡す中身は、窓を開いてからreadで読む（画面のデータは、ほかのGMの変更などが入っていないことがあるため）。doneを呼ぶのは1回だけ。返事は、Axeのorigin・開いた窓・合言葉の3つがそろったものだけを受け、ほかは黙って捨てる
 */
export function handToAxe(host: Host, axeUrl: string, read: (nonce: string) => Promise<AxeSession>, done: (result: AxeResult) => void): void {
  const nonce = crypto.randomUUID();
  const axeOrigin = new URL(axeUrl).origin;
  // noopenerを付けると、窓をつかめず渡せない
  const win = host.open(axeOpenUrl(axeUrl, host.location.origin, nonce), '_blank');
  if (!win) { done('blocked'); return; }
  let over = false;
  const stop = () => { host.removeEventListener('message', hear); host.clearTimeout(timer); };
  const end = (result: AxeResult) => { if (!over) { over = true; stop(); done(result); } };
  const hear = (ev: MessageEvent) => {
    if (ev.origin !== axeOrigin || ev.source !== win || !isReady(ev.data, nonce)) return;
    stop();
    void message.then((m) => {
      if (!m || over) return;
      win.postMessage(m, axeOrigin);
      end('sent');
    });
  };
  const timer = host.setTimeout(() => { end('timeout'); }, AXE_WAIT_MS);
  host.addEventListener('message', hear);
  const message = read(nonce).catch(() => { end('unread'); return null; });
}
