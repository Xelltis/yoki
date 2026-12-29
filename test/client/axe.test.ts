// ユドナリウムAxeに卓を渡す（src/client/features/console/model/axe.ts）。秘匿HOを渡すので、渡す相手の確かめを1つずつ見る。形（v1）はAxeと約束している
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { ConsoleData, ConsoleSession } from '../../src/shared/api';
import { AXE_SLOW_MS, AXE_WAIT_MS, axeOpenUrl, axeSession, axeSessionNow, handToAxe } from '../../src/client/features/console/model/axe';

const AXE = 'https://example.com/axe/';
const AXE_ORIGIN = 'https://example.com';
const YOKI = 'https://yoki.example';

const slot = (pos: number, o = {}) => ({ pos, label: 'HO' + pos, summary: '', assigned: '', secret: '', hasSecret: false, hopes: { ソラ: 1 }, ...o });
const session = {
  id: 'S012', name: '灰色の図書館', gm: 'レン', coGms: ['ミナト'], members: ['ソラ', 'こまち', 'ゲスト'], watch: ['ユズ'],
  date: '2027-01-10', start: '21:00', end: '23:30', scenarioId: '2', memo: 'メモ', place: '',
  prep: {
    sheetDue: '',
    slots: [slot(1, { summary: '司書', secret: '地下の鍵を持っている', hasSecret: true, assigned: 'こまち' }), slot(3, { secret: null })],
    sheets: {
      ソラ: { url: 'https://charasheet.example/1', pc: '早瀬', at: '2026/12/29', outcome: '' },
      こまち: { url: '', pc: 'URLの無いPC', at: '', outcome: '生還' },
      レン: { url: 'https://charasheet.example/gm', pc: 'GMの控え', at: '', outcome: '' },
    },
  },
} as unknown as ConsoleSession;
const data = {
  title: 'テストの卓', appUrl: YOKI + '/g/abc/', scenarios: [{ id: '1', system: 'ほか' }, { id: '2', system: 'クトゥルフ神話TRPG' }],
  axeUrl: AXE, me: { name: 'レン' }, sessions: [session], members: [{ name: 'ソラ', discordId: '400000000000000011' }],
} as unknown as ConsoleData;

test('渡す中身。名前は画面のまま。決まっていない所は空。DiscordのID・希望・メモは入れない', () => {
  const m = axeSession(data, session, 'n1');
  expect(m).toEqual({
    type: 'yoki:session', v: 1, nonce: 'n1',
    group: { name: 'テストの卓', url: YOKI + '/g/abc/' },
    session: {
      id: 'S012', name: '灰色の図書館', system: 'クトゥルフ神話TRPG', date: '2027-01-10', start: '21:00', end: '23:30', zone: 'Asia/Tokyo',
      gms: ['レン', 'ミナト'], members: ['ソラ', 'こまち', 'ゲスト'], watch: ['ユズ'],
    },
    slots: [
      { pos: 1, label: 'HO1', summary: '司書', secret: '地下の鍵を持っている', assigned: 'こまち' },
      { pos: 3, label: 'HO3', summary: '', secret: '', assigned: '' },
    ],
    // 参加者が出したものだけ。URLの無いもの（終わった卓のPCの名前だけ）と、GMのものは入れない
    sheets: [{ member: 'ソラ', pc: '早瀬', url: 'https://charasheet.example/1' }],
  });
  expect(JSON.stringify(m)).not.toMatch(/400000000000000011|メモ/);
  expect(axeSession(data, { ...session, scenarioId: '' }, 'n1').session.system).toBe('');
});

test('渡す直前に読み直した卓から作る。卓が無い・GMでない・読めない秘匿HOがあるときは、理由を投げる', () => {
  expect(axeSessionNow(data, 'S012', 'n1', AXE)).toEqual(axeSession(data, session, 'n1'));
  // 運営者がアドレスを替えた・消した
  for (const axeUrl of ['', 'https://other.example/']) expect(() => axeSessionNow({ ...data, axeUrl }, 'S012', 'n1', AXE)).toThrow('Axeのアドレスを変えました');
  const as = (name: string) => ({ ...data, me: { ...data.me, name } });
  expect(axeSessionNow(as('ミナト'), 'S012', 'n1', AXE).session.id).toBe('S012');   // 共同GM
  expect(() => axeSessionNow(as('ソラ'), 'S012', 'n1', AXE)).toThrow('GMではなくなりました');
  expect(() => axeSessionNow(data, 'S099', 'n1', AXE)).toThrow('卓が消されたか');
  const hidden = { ...session, prep: { ...session.prep, slots: [slot(1, { secret: null, hasSecret: true })] } } as ConsoleSession;
  expect(() => axeSessionNow({ ...data, sessions: [hidden] }, 'S012', 'n1', AXE)).toThrow('読めない秘匿HO');
});

test('HOは12個まで', () => {
  const many = { ...session, prep: { ...session.prep, slots: Array.from({ length: 14 }, (_, i) => slot(i + 1)) } } as ConsoleSession;
  expect(axeSession(data, many, 'n').slots.map((x) => x.pos)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
});

test('開くURL。下の階層のパスを残し、合言葉とYokiのoriginだけを # の後ろに載せる', () => {
  expect(axeOpenUrl(AXE, YOKI, 'n1')).toBe('https://example.com/axe/#from-yoki?v=1&o=https%3A%2F%2Fyoki.example&n=n1');
});

/** 押してから返事を受けるまでの、windowの代わり。readは、渡す中身を読む処理（ふだんはすぐ読める） */
function press(opened = true, read: (nonce: string) => Promise<ReturnType<typeof axeSession>> = (nonce) => Promise.resolve(axeSession(data, session, nonce))) {
  const sent: { message: unknown; to: string }[] = [];
  const results: string[] = [];
  const hears = new Set<(ev: unknown) => void>();
  const win = { closed: false, close: vi.fn(), postMessage: (message: unknown, to: string) => { sent.push({ message, to }); } };
  const open = vi.fn((_url: string, _target: string) => (opened ? win : null));
  const host = {
    open, location: { origin: YOKI },
    addEventListener: (_: string, f: (ev: unknown) => void) => { hears.add(f); },
    removeEventListener: (_: string, f: (ev: unknown) => void) => { hears.delete(f); },
    setTimeout: (f: () => void, ms: number) => setTimeout(f, ms), clearTimeout: (t: ReturnType<typeof setTimeout>) => { clearTimeout(t); },
    setInterval: (f: () => void, ms: number) => setInterval(f, ms), clearInterval: (t: ReturnType<typeof setInterval>) => { clearInterval(t); },
  };
  const cancel = handToAxe(host as unknown as Parameters<typeof handToAxe>[0], AXE, read, { slow: () => { results.push('slow'); }, heard: () => { results.push('heard'); }, done: (r, reason) => { results.push(r + reason); } });
  const nonce = new URLSearchParams(open.mock.calls[0]![0].split('#from-yoki?')[1]).get('n')!;
  const ready = { type: 'axe:ready', v: 1, nonce };
  return {
    sent, results, hears, win, open, nonce, ready, cancel,
    hear: (ev: { origin?: string; source?: unknown; data?: unknown }) => { for (const f of hears) f({ origin: AXE_ORIGIN, source: win, data: ready, ...ev }); },
  };
}

/** あとから読み終わる（失敗する）中身 */
function deferred() {
  let resolve!: (m: ReturnType<typeof axeSession>) => void, reject!: (e: Error) => void;
  const promise = new Promise<ReturnType<typeof axeSession>>((ok, ng) => { resolve = ok; reject = ng; });
  return { promise, resolve, reject };
}
/** 待っている処理を進める（時計は進めない） */
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('返事が来たら、Axeのoriginに限って1回だけ渡す。2回届いても、送るのは1回', async () => {
  const p = press();
  expect(p.open.mock.calls[0]![1]).toBe('_blank');
  expect(p.open.mock.calls[0]).toHaveLength(2);
  expect(p.sent).toEqual([]);
  p.hear({}); p.hear({});
  await flush();
  expect(p.sent).toEqual([{ message: axeSession(data, session, p.nonce), to: AXE_ORIGIN }]);
  vi.advanceTimersByTime(AXE_WAIT_MS * 2);
  expect(p.results).toEqual(['heard', 'sent']);
  expect(p.hears.size).toBe(0);
});

test('開くURLに、名前もHOも載せない。合言葉は押すたびに変わる', () => {
  const a = press(), b = press();
  const url = decodeURIComponent(a.open.mock.calls[0]![0]);
  expect(url).toBe(AXE + '#from-yoki?v=1&o=' + YOKI + '&n=' + a.nonce);
  expect(a.nonce).not.toBe(b.nonce);
});

test('origin・窓・合言葉・種類・バージョンのどれかが違えば、何も渡さずに待ち続ける', async () => {
  const p = press();
  p.hear({ origin: 'https://evil.example' });
  p.hear({ origin: 'http://example.com' });
  p.hear({ source: { postMessage: () => { throw new Error('ほかの窓に送った'); } } });
  p.hear({ source: null });
  for (const data of [{ ...p.ready, nonce: 'ちがう' }, { ...p.ready, nonce: undefined }, { ...p.ready, type: 'axe:hello' }, { ...p.ready, v: 2 }, null, undefined, 'axe:ready']) {
    p.hear({ data });
    await flush();
    // 画面のほかの部品や拡張機能からの知らせでも、落ちない
    expect(p.sent).toEqual([]);
  }
  expect(p.results).toEqual([]);
  p.hear({});
  await flush();
  expect(p.sent).toHaveLength(1);
});

test('15秒返事が無ければ知らせて、待ち続ける。遅れて届いた返事にも渡す', async () => {
  const p = press();
  vi.advanceTimersByTime(AXE_SLOW_MS - 1);
  expect(p.results).toEqual([]);
  vi.advanceTimersByTime(1);
  expect(p.results).toEqual(['slow']);
  p.hear({});
  await flush();
  expect(p.sent).toHaveLength(1);
  vi.advanceTimersByTime(AXE_WAIT_MS);
  expect(p.results).toEqual(['slow', 'heard', 'sent']);
});

test('2分返事が無ければやめる。そのあとに届いても渡さない', async () => {
  const p = press();
  vi.advanceTimersByTime(AXE_WAIT_MS);
  expect(p.results).toEqual(['slow', 'timeout']);
  expect(p.hears.size).toBe(0);
  p.hear({});
  await flush();
  expect(p.sent).toEqual([]);
});

test('待つのをやめたら、返事が来ても渡さず、何も知らせない。読んでいる途中でも同じ', async () => {
  const a = press();
  a.cancel();
  a.hear({});
  const wait = deferred();
  const b = press(true, () => wait.promise);
  b.hear({});
  b.cancel();
  wait.resolve(axeSession(data, session, b.nonce));
  await vi.advanceTimersByTimeAsync(AXE_WAIT_MS);
  expect([a.sent, a.results, a.hears.size]).toEqual([[], [], 0]);
  expect([b.sent, b.results, b.hears.size]).toEqual([[], ['heard'], 0]);
  expect([a.win.close.mock.calls.length, b.win.close.mock.calls.length]).toEqual([0, 0]);
  // 押し直したときは、待っていた窓を閉じる。送り終えた窓は閉じない
  const c = press();
  c.cancel(true);
  expect(c.win.close).toHaveBeenCalledTimes(1);
  const e = press();
  e.hear({}); await flush();
  e.cancel(true);
  expect([e.sent.length, e.win.close.mock.calls.length]).toEqual([1, 0]);
  // 返事が来ないまま終わった窓も、押し直したら閉じる
  const g = press();
  vi.advanceTimersByTime(AXE_WAIT_MS);
  g.cancel(true);
  expect([g.results, g.win.close.mock.calls.length]).toEqual([['slow', 'timeout'], 1]);
});

test('窓を開けなければ、待たずに知らせる。渡す中身も読まない', () => {
  const read = vi.fn(() => Promise.reject(new Error('読んだ')));
  const p = press(false, read);
  expect(read).not.toHaveBeenCalled();
  expect(p.results).toEqual(['blocked']);
  expect(p.hears.size).toBe(0);
  vi.advanceTimersByTime(AXE_WAIT_MS);
  expect(p.results).toEqual(['blocked']);
});

test('渡す中身は、返事が来てから読む。読むのに時間がかかっても、1回だけ渡す', async () => {
  const wait = deferred();
  const read = vi.fn(() => wait.promise);
  const p = press(true, read);
  await flush();
  expect(read).not.toHaveBeenCalled();
  p.hear({}); p.hear({});
  await vi.advanceTimersByTimeAsync(AXE_WAIT_MS);
  expect([read.mock.calls.length, p.sent, p.results]).toEqual([1, [], ['heard']]);
  wait.resolve(axeSession(data, { ...session, name: '読み直した名前' }, p.nonce));
  await flush();
  expect(p.sent).toHaveLength(1);
  expect(p.sent[0]!.message).toMatchObject({ nonce: p.nonce, session: { name: '読み直した名前' } });
  expect(p.results).toEqual(['heard', 'sent']);
});

test('渡す中身を読めなければ、何も渡さずに理由を知らせる', async () => {
  const p = press(true, () => Promise.reject(new Error('通信できませんでした。')));
  p.hear({});
  await vi.advanceTimersByTimeAsync(AXE_WAIT_MS);
  expect([p.sent, p.results, p.hears.size]).toEqual([[], ['heard', 'unread通信できませんでした。'], 0]);
});

test('返事の前にAxeの窓が閉じられたら、待つのをやめて知らせる', () => {
  const p = press();
  vi.advanceTimersByTime(3000);
  expect(p.results).toEqual([]);
  p.win.closed = true;
  vi.advanceTimersByTime(1000);
  expect([p.results, p.hears.size, vi.getTimerCount()]).toEqual([['closed'], 0, 0]);
});

test('送る前にAxeの窓が閉じられたら、送ったことにしない', async () => {
  const p = press();
  p.hear({});
  p.win.closed = true;
  await flush();
  expect([p.sent, p.results]).toEqual([[], ['heard', 'closed']]);
});

test('中身を読んでいるあいだにAxeの窓が閉じられたら、読み終わるのを待たずに知らせる', async () => {
  const wait = deferred();
  const p = press(true, () => wait.promise);
  p.hear({});
  p.win.closed = true;
  vi.advanceTimersByTime(1000);
  expect(p.results).toEqual(['heard', 'closed']);
  wait.resolve(axeSession(data, session, p.nonce));
  await flush();
  expect([p.sent, p.results.length, vi.getTimerCount()]).toEqual([[], 2, 0]);
});
