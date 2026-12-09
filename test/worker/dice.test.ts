// Discordのダイス（/dice）: BCDice-APIのサーバーの呼び方、振る・シークレット・ヘルプ・断り、候補、受け口（すぐ返す・考え中）、運営者のサーバー、グループのゲームシステム
import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cachedSystems, diceSystems, normalizeServerUrl, roll, serverVersion, systemHelp } from '../../src/worker/discord/bcdice';
import { COMMANDS, type CommandInteraction, DICE_COMMAND } from '../../src/worker/discord/commands';
import { diceChoices, diceTiming, followUp, handleDice, setDiceServer } from '../../src/worker/discord/dice';
import type { Bindings } from '../../src/worker/env';
import { call, fail, GUILD, loginAs, ok, postJson, setupGroup } from './helpers';

const SORA = '400000000000000011';
const OP = { id: '400000000000000099', name: '運営' };
const BASE = 'https://yoki.test';
const BC = 'https://bcdice.example';
const E = env as unknown as Bindings;
const SYSTEMS = [
  { id: 'DiceBot', name: 'DiceBot', sort_key: '*たいすほつと' },
  { id: 'Cthulhu7th', name: '新クトゥルフ神話TRPG', sort_key: 'しんくとうるふしんわTRPG' },
  { id: 'SwordWorld2.5', name: 'ソード・ワールド2.5', sort_key: 'そおとわあると2.5' },
];
const timing = { ...diceTiming };
let G: Awaited<ReturnType<typeof setupGroup>>;
beforeEach(async () => {
  G = await setupGroup();
  Object.assign(diceTiming, { waitMs: 2000, followMs: 0, retryMs: 0 });
});
afterEach(() => {
  vi.restoreAllMocks();
  Object.assign(diceTiming, timing);
});

type Seen = { url: string; method: string; body: any };
/**
 * 外への呼び出しを差し替える。BCDice-APIのサーバー（BC）は、/v2/version・/v2/game_system・/v2/game_system/{id}・…/roll を答える。
 * Discordへの呼び出しは200で答える。answerで、道ごとの返事を変えられる
 */
function fake(answer: Record<string, () => Response | Promise<Response>> = {}) {
  const seen: Seen[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    seen.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    const u = new URL(url);
    const hit = Object.keys(answer).find((k) => url.startsWith(k));
    if (hit) return answer[hit]!();
    if (u.origin !== BC) return Response.json({ id: 'app-id', verify_key: 'ab'.repeat(32) });
    if (u.pathname === '/v2/version') return Response.json({ api: '3.0.0', bcdice: '3.17.0' });
    if (u.pathname === '/v2/game_system') return Response.json({ game_system: SYSTEMS });
    const m = /^\/v2\/game_system\/([^/]+)(\/roll)?$/.exec(u.pathname);
    const sys = SYSTEMS.find((s) => s.id === decodeURIComponent(m?.[1] ?? ''));
    if (!sys) return Response.json({ ok: false, reason: 'unsupported game system' }, { status: 400 });
    if (!m![2]) return Response.json({ ok: true, id: sys.id, name: sys.name, help_message: sys.id + 'のヘルプ' });
    const cmd = u.searchParams.get('command') ?? '';
    if (!/^s?\d*d\d+/i.test(cmd)) return Response.json({ ok: false, reason: 'unsupported command' }, { status: 400 });
    return Response.json({ ok: true, text: '(' + cmd.toUpperCase() + ') ＞ 7', secret: /^s/i.test(cmd) });
  });
  return seen;
}
const setServer = (url = BC) => env.DB.prepare("INSERT INTO meta (key, value) VALUES ('bcdice_url', ?1) ON CONFLICT (key) DO UPDATE SET value = excluded.value").bind(url).run();
/** /dice を、そのサーバーで、その人が打った */
const dice = (command: string, system?: string, user = SORA, channel = 'ch-1'): CommandInteraction => ({
  application_id: 'app', token: 'tok', guild_id: GUILD, channel_id: channel, channel: { id: channel, name: '卓-' + channel }, member: { user: { id: user } },
  data: { name: 'dice', options: [{ name: 'command', value: command }, ...(system === undefined ? [] : [{ name: 'system', value: system }])] },
});

describe('BCDice-APIのサーバー', () => {
  test('URLはhttpsで、ユーザー名・クエリ・# の無いもの。末尾の / は外す', () => {
    expect(normalizeServerUrl(' https://bcdice.example/ ')).toBe(BC);
    expect(normalizeServerUrl('https://example.com/bcdice/api//')).toBe('https://example.com/bcdice/api');
    for (const bad of ['http://bcdice.example', 'https://bcdice.example/?a=1', 'https://bcdice.example/#x', 'https://u:p@bcdice.example', 'bcdice', '']) {
      expect(normalizeServerUrl(bad)).toBeNull();
    }
  });

  test('バージョン: BCDice-APIのサーバーでなければ、答えなければnull', async () => {
    fake({ 'https://other.example/v2/version': () => new Response('not json'), 'https://down.example': () => { throw new Error('down'); } });
    expect(await serverVersion(BC)).toBe('3.17.0');
    expect(await serverVersion('https://other.example')).toBeNull();
    expect(await serverVersion('https://down.example')).toBeNull();
  });

  test('ゲームシステムの一覧は控えて1日使い回す。古ければ読み直し、読めなければ控えを使う。ほかのサーバーの控えは使わない', async () => {
    let down = false;
    const seen = fake({ [BC + '/v2/game_system']: () => (down ? new Response('', { status: 503 }) : Response.json({ game_system: [...SYSTEMS, { id: 'NoKey', name: '読みなし' }, { id: 1 }] })) });
    const t0 = new Date('2026-12-01T00:00:00Z');
    const list = await diceSystems(env.DB, BC, t0);
    expect(list!.map((s) => s.id)).toEqual(['DiceBot', 'Cthulhu7th', 'SwordWorld2.5', 'NoKey']);
    expect(list![3]!.sortKey).toBe('');
    await diceSystems(env.DB, BC, new Date(t0.getTime() + 3600_000));
    expect(seen).toHaveLength(1);
    // 1日たった・freshなら読み直す。読めなければ控え
    await diceSystems(env.DB, BC, new Date(t0.getTime() + 25 * 3600_000));
    await diceSystems(env.DB, BC, t0, { fresh: true });
    expect(seen).toHaveLength(3);
    down = true;
    expect((await diceSystems(env.DB, BC, t0, { fresh: true }))!.length).toBe(4);
    // ほかのサーバーの控えは使わず、読めなければnull
    expect(await cachedSystems(env.DB, 'https://other.example')).toBeNull();
    expect(await diceSystems(env.DB, BC + '/x', t0)).toBeNull();
    // 壊れた控えは無いものとする。一覧の形でなければ読めない
    await env.DB.prepare("UPDATE meta SET value = '{' WHERE key = 'bcdice_systems'").run();
    expect(await cachedSystems(env.DB, BC)).toBeNull();
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system']: () => Response.json({ list: [] }), 'https://down.example': () => { throw new Error('down'); } });
    expect(await diceSystems(env.DB, BC, t0)).toBeNull();
    expect(await diceSystems(env.DB, 'https://down.example', t0)).toBeNull();
  });

  test('振る: 結果・シークレット。ゲームシステムが無い・コマンドが違う・サーバーが答えない', async () => {
    fake({ 'https://down.example': () => { throw new Error('down'); }, 'https://busy.example': () => new Response('busy', { status: 500 }) });
    expect(await roll(BC, 'DiceBot', '2d6')).toEqual({ ok: true, text: '(2D6) ＞ 7', secret: false });
    expect(await roll(BC, 'DiceBot', 's1d100')).toEqual({ ok: true, text: '(S1D100) ＞ 7', secret: true });
    expect(await roll(BC, 'Nope', '2d6')).toEqual({ ok: false, reason: 'system' });
    expect(await roll(BC, 'DiceBot', 'こんにちは')).toEqual({ ok: false, reason: 'command' });
    expect(await roll('https://busy.example', 'DiceBot', '2d6')).toEqual({ ok: false, reason: 'server' });
    expect(await roll('https://down.example', 'DiceBot', '2d6')).toEqual({ ok: false, reason: 'server' });
  });

  test('ヘルプ: 名前と説明。説明が無ければ空。読めなければnull', async () => {
    fake({ [BC + '/v2/game_system/Empty']: () => Response.json({ ok: true, name: '空' }), 'https://down.example': () => { throw new Error('down'); } });
    expect(await systemHelp(BC, 'Cthulhu7th')).toEqual({ name: '新クトゥルフ神話TRPG', help: 'Cthulhu7thのヘルプ' });
    expect(await systemHelp(BC, 'Empty')).toEqual({ name: '空', help: '' });
    expect(await systemHelp(BC, 'Nope')).toBeNull();
    expect(await systemHelp('https://down.example', 'DiceBot')).toBeNull();
  });
});

describe('/dice の処理', () => {
  const run = (it: CommandInteraction) => handleDice(E, it, BASE, new Date());
  const only = (content: string) => ({ content, ephemeral: true });

  test('サーバーの外・締め出した人・メンバーでない人・サーバーを決めていない・コマンドが空なら、本人にだけ断る', async () => {
    fake();
    expect(await run({ ...dice('2d6'), guild_id: undefined })).toEqual(only('Discordサーバーの中で使ってください。'));
    expect(await run(dice('2d6', undefined, '400000000000000077'))).toEqual(only('このサーバーのYokiのグループに、まだ入っていません。Yokiでグループを開いてから使ってください: https://yoki.test/'));
    expect(await run(dice('2d6'))).toEqual(only('このYokiでは、ダイスを使えません（運営者がBCDiceのサーバーを決めていません）。'));
    await setServer();
    expect(await run(dice('  '))).toEqual(only('コマンドを入れてください（2D6 や CC<=50 など）。'));
    expect(await run({ ...dice('2d6'), data: { name: 'dice' } })).toEqual(only('コマンドを入れてください（2D6 や CC<=50 など）。'));
    await env.DB.prepare("UPDATE users SET banned_at = 'x' WHERE id = ?").bind(SORA).run();
    expect(await run(dice('2d6'))).toEqual(only('このアカウントでは使えません。'));
  });

  test('振った結果はみんなに見せる。DiceBotでなければゲームシステムを添える。シークレットダイスは結果を本人にだけ', async () => {
    const seen = fake();
    await setServer();
    expect(await run(dice('2d6'))).toEqual({ content: '🎲 (2D6) ＞ 7', ephemeral: false });
    // 送るのはゲームシステムとコマンドだけ
    expect(seen.at(-1)!.url).toBe(BC + '/v2/game_system/DiceBot/roll?command=2d6');
    await env.DB.prepare("UPDATE groups SET dice_system = 'Cthulhu7th', dice_system_name = '新クトゥルフ神話TRPG' WHERE id = ?").bind(G.id).run();
    expect(await run(dice('1d100'))).toEqual({ content: '🎲 (1D100) ＞ 7\n-# 新クトゥルフ神話TRPG', ephemeral: false });
    expect(await run(dice('S1d100'))).toEqual({ content: '🎲 シークレットダイスを振りました\n-# 新クトゥルフ神話TRPG', ephemeral: false, secret: '🎲 (S1D100) ＞ 7\n-# 新クトゥルフ神話TRPG' });
    // 長い結果は2000文字に収める
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system/Cthulhu7th/roll']: () => Response.json({ ok: true, text: 'x'.repeat(3000), secret: false }) });
    const long = await run(dice('2d6'));
    expect(long.content).toHaveLength(2000);
    expect(long.content.endsWith('…\n-# 新クトゥルフ神話TRPG')).toBe(true);
  });

  test('振るときにゲームシステムを選べる（IDか名前。控えの一覧に無ければ断る。控えが無ければIDのまま）', async () => {
    const seen = fake();
    await setServer();
    // 選び方だけを見るので、チャンネルの分からない形で打つ（覚えない）
    const pick = (system: string) => run({ ...dice('2d6', system), channel_id: undefined });
    expect(await pick('Cthulhu7th')).toEqual({ content: '🎲 (2D6) ＞ 7\n-# Cthulhu7th', ephemeral: false });
    expect(seen.at(-1)!.url).toBe(BC + '/v2/game_system/Cthulhu7th/roll?command=2d6');
    await diceSystems(env.DB, BC, new Date());
    expect(await pick('cthulhu7th')).toEqual({ content: '🎲 (2D6) ＞ 7\n-# 新クトゥルフ神話TRPG', ephemeral: false });
    expect(await pick('ｿｰﾄﾞ・ワールド2.5')).toEqual({ content: '🎲 (2D6) ＞ 7\n-# ソード・ワールド2.5', ephemeral: false });
    expect(await pick('DiceBot')).toEqual({ content: '🎲 (2D6) ＞ 7', ephemeral: false });
    expect(await pick('クトゥルフ')).toEqual(only('ゲームシステムが見つかりません: クトゥルフ\n候補から選んでください。'));
  });

  test('ヘルプは本人にだけ。振れなければ、本人にだけ理由を返す', async () => {
    fake({ [BC + '/v2/game_system/Busy/roll']: () => new Response('', { status: 502 }) });
    await setServer();
    expect(await run(dice('ヘルプ'))).toEqual(only('🎲 DiceBotのコマンド（このチャンネルで振るゲームシステム）\nDiceBotのヘルプ'));
    expect(await run(dice('HELP', 'Nope'))).toEqual(only('ゲームシステム「Nope」の説明を読めませんでした。少し待って、もう一度試してください。'));
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system/DiceBot']: () => Response.json({ ok: true, name: 'DiceBot', help_message: '' }) });
    expect(await run(dice('?'))).toEqual(only('🎲 DiceBotのコマンド（このチャンネルで振るゲームシステム）\n説明はありません。'));
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system/Busy/roll']: () => new Response('', { status: 502 }) });
    expect(await run(dice('こんにちは'))).toEqual(only('そのコマンドは、DiceBotでは振れません: こんにちは\n「/dice ヘルプ」で、使えるコマンドを見られます。'));
    expect(await run(dice('2d6', 'Nope'))).toEqual(only('ゲームシステムが見つかりません: Nope\n「システム」の欄で選び直してください。'));
    expect(await run(dice('2d6', 'Busy'))).toEqual(only('BCDiceのサーバーが答えませんでした。少し待って、もう一度振ってください。'));
  });

  test('振るときに選ぶと、そのチャンネルで覚えて次からそれで振る。グループのものを選ぶと覚えたものを消す。ほかのチャンネルは変わらない', async () => {
    fake();
    await setServer();
    await diceSystems(env.DB, BC, new Date());
    const rows = async () => (await env.DB.prepare('SELECT channel_id, channel_name, system, system_name, set_by FROM dice_channels').all()).results;
    expect(await run(dice('2d6', 'Cthulhu7th'))).toEqual({ content: '🎲 (2D6) ＞ 7\n-# 新クトゥルフ神話TRPG\n-# このチャンネルは、次から新クトゥルフ神話TRPGで振ります', ephemeral: false });
    expect(await rows()).toEqual([{ channel_id: 'ch-1', channel_name: '卓-ch-1', system: 'Cthulhu7th', system_name: '新クトゥルフ神話TRPG', set_by: 'ソラ' }]);
    // 次からは選ばなくてもそれで振る。同じものを選んでも、何も言わない。ほかのチャンネルはグループのもの
    expect(await run(dice('2d6'))).toEqual({ content: '🎲 (2D6) ＞ 7\n-# 新クトゥルフ神話TRPG', ephemeral: false });
    expect(await run(dice('2d6', 'Cthulhu7th'))).toEqual({ content: '🎲 (2D6) ＞ 7\n-# 新クトゥルフ神話TRPG', ephemeral: false });
    expect(await run(dice('2d6', undefined, SORA, 'ch-2'))).toEqual({ content: '🎲 (2D6) ＞ 7', ephemeral: false });
    // 選び直すと上書き。シークレットダイスでは、一言はみんなに見える側に付ける
    expect(await run(dice('s2d6', 'SwordWorld2.5'))).toEqual({
      content: '🎲 シークレットダイスを振りました\n-# ソード・ワールド2.5\n-# このチャンネルは、次からソード・ワールド2.5で振ります', ephemeral: false, secret: '🎲 (S2D6) ＞ 7\n-# ソード・ワールド2.5',
    });
    // コマンドが違っても、ゲームシステムはあるので覚える。ヘルプでも
    expect(await run(dice('こんにちは', 'Cthulhu7th'))).toEqual(only('そのコマンドは、新クトゥルフ神話TRPGでは振れません: こんにちは\n「/dice ヘルプ」で、使えるコマンドを見られます。\n-# このチャンネルは、次から新クトゥルフ神話TRPGで振ります'));
    expect(await run(dice('ヘルプ', 'SwordWorld2.5'))).toEqual(only('🎲 ソード・ワールド2.5のコマンド（このチャンネルで振るゲームシステム）\nSwordWorld2.5のヘルプ\n-# このチャンネルは、次からソード・ワールド2.5で振ります'));
    // グループのもの（ここではDiceBot）を選ぶと、覚えたものを消す
    expect(await run(dice('2d6', 'DiceBot'))).toEqual({ content: '🎲 (2D6) ＞ 7\n-# このチャンネルは、次からグループのゲームシステム（DiceBot）で振ります', ephemeral: false });
    expect(await rows()).toEqual([]);
    // チャンネルが分からなければ覚えない。名前が無ければ空
    expect(await run({ ...dice('2d6', 'Cthulhu7th'), channel_id: undefined })).toEqual({ content: '🎲 (2D6) ＞ 7\n-# 新クトゥルフ神話TRPG', ephemeral: false });
    await run({ ...dice('2d6', 'Cthulhu7th'), channel: undefined });
    expect(await rows()).toEqual([{ channel_id: 'ch-1', channel_name: '', system: 'Cthulhu7th', system_name: '新クトゥルフ神話TRPG', set_by: 'ソラ' }]);
    // サーバーに無いゲームシステム・答えないときは覚えない
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system/SwordWorld2.5/roll']: () => new Response('', { status: 502 }) });
    await run(dice('2d6', 'SwordWorld2.5'));
    expect((await rows())[0]).toMatchObject({ system: 'Cthulhu7th' });
    // グループで決めたものがあれば、それを選ぶと消す
    await env.DB.prepare("UPDATE groups SET dice_system = 'SwordWorld2.5', dice_system_name = 'ソード・ワールド2.5' WHERE id = ?").bind(G.id).run();
    vi.restoreAllMocks();
    fake();
    expect((await run(dice('2d6', 'SwordWorld2.5'))).content).toBe('🎲 (2D6) ＞ 7\n-# ソード・ワールド2.5\n-# このチャンネルは、次からグループのゲームシステム（ソード・ワールド2.5）で振ります');
    expect(await rows()).toEqual([]);
  });

  test('ゲームシステムの候補: 打ちかけの字をID・名前・読みに含むもの（カタカナとひらがな・全角と半角をそろえる）。サーバーが無ければ出さない', async () => {
    fake();
    const focus = (v: string): CommandInteraction => ({ ...dice(''), data: { name: 'dice', options: [{ name: 'command', value: '' }, { name: 'system', value: v, focused: true }] } });
    const names = async (v: string) => (await diceChoices(E, focus(v), new Date())).map((c) => c.value);
    expect(await names('')).toEqual([]);
    await setServer();
    expect(await names('')).toEqual(['DiceBot', 'Cthulhu7th', 'SwordWorld2.5']);
    expect(await names('くとぅるふ')).toEqual(['Cthulhu7th']);
    expect(await names('ｿｰﾄﾞ')).toEqual(['SwordWorld2.5']);
    expect(await names('そおと')).toEqual(['SwordWorld2.5']);
    expect(await names('SWORD')).toEqual(['SwordWorld2.5']);
    expect(await diceChoices(E, { ...dice(''), data: { name: 'dice' } }, new Date())).toHaveLength(3);
    // 候補は25件まで、名前は100文字まで
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system']: () => Response.json({ game_system: Array.from({ length: 30 }, (_, i) => ({ id: 'S' + i, name: 'あ'.repeat(120), sort_key: '' })) }) });
    const many = await diceChoices(E, focus(''), new Date(Date.now() + 2 * 86400_000));
    expect(many).toHaveLength(25);
    expect(many[0]!.name).toHaveLength(100);
    // 一覧を読めなければ出さない
    await env.DB.prepare("DELETE FROM meta WHERE key = 'bcdice_systems'").run();
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system']: () => new Response('', { status: 500 }) });
    expect(await names('')).toEqual([]);
  });

  test('本人にだけ見せる文は、少し待って送り、断られたら2回まで送り直す', async () => {
    let n = 0;
    const seen = fake({ 'https://discord.com/': () => new Response('{}', { status: ++n < 3 ? 404 : 200 }) });
    Object.assign(diceTiming, { followMs: 5, retryMs: 7 });
    const sleep = vi.fn(async (_ms: number) => {});
    expect(await followUp(dice('s2d6'), '秘密', sleep)).toBe(true);
    expect(seen.map((s) => s.method + ' ' + s.url)).toEqual(Array(3).fill('POST https://discord.com/api/v10/webhooks/app/tok'));
    expect(seen[0]!.body).toEqual({ content: '秘密', flags: 64, allowed_mentions: { parse: [] } });
    expect(sleep.mock.calls.map((c) => c[0])).toEqual([5, 7, 7]);
    n = -10;
    expect(await followUp(dice('s2d6'), '秘密', sleep)).toBe(false);
  });
});

describe('受け口', () => {
  const toHex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  /** 署名の鍵を作り、Public Keyと「コマンドを受ける」をmetaに入れる */
  async function keys(commands = true) {
    const kp = (await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify'])) as CryptoKeyPair;
    const pub = toHex((await crypto.subtle.exportKey('raw', kp.publicKey)) as ArrayBuffer);
    await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('discord_verify_key', ?1), ('discord_commands', ?2)").bind(pub, commands ? '1' : '0').run();
    return async (body: object) => {
      const text = JSON.stringify(body), ts = '1700000000';
      const headers = { 'Content-Type': 'application/json', 'X-Signature-Ed25519': toHex(await crypto.subtle.sign('Ed25519', kp.privateKey, new TextEncoder().encode(ts + text))), 'X-Signature-Timestamp': ts };
      return (await call('/api/discord/interactions', { method: 'POST', headers, body: text })).json();
    };
  }
  const discord = (seen: Seen[]) => seen.filter((s) => s.url.startsWith('https://discord.com/')).map((s) => ({ m: s.method + ' ' + s.url.replace('https://discord.com/api/v10', ''), body: s.body }));

  test('すぐ出た結果はそのまま返す（みんなに見える）。断りは本人にだけ。シークレットダイスの結果は、続けて本人にだけ送る', async () => {
    const post = await keys();
    const seen = fake();
    await setServer();
    expect(await post({ type: 2, ...dice('2d6') })).toEqual({ type: 4, data: { content: '🎲 (2D6) ＞ 7', allowed_mentions: { parse: [] } } });
    expect(await post({ type: 2, ...dice('こんにちは') })).toMatchObject({ type: 4, data: { flags: 64 } });
    expect(await post({ type: 2, ...dice('s2d6') })).toEqual({ type: 4, data: { content: '🎲 シークレットダイスを振りました', allowed_mentions: { parse: [] } } });
    expect(discord(seen)).toEqual([{ m: 'POST /webhooks/app/tok', body: { content: '🎲 (S2D6) ＞ 7', flags: 64, allowed_mentions: { parse: [] } } }]);
  });

  test('待ちきれなければ、みんなに見える「考え中」を返し、結果で書き直す（シークレットダイスは続けて本人にだけ）', async () => {
    const post = await keys();
    // サーバーの返事が、待つ時間より遅い
    const seen = fake({ [BC + '/v2/game_system/DiceBot/roll']: async () => {
      await new Promise((r) => setTimeout(r, 60));
      return Response.json({ ok: true, text: '(S2D6) ＞ 7', secret: true });
    } });
    await setServer();
    diceTiming.waitMs = 10;
    expect(await post({ type: 2, ...dice('s2d6') })).toEqual({ type: 5 });
    expect(discord(seen)).toEqual([
      { m: 'PATCH /webhooks/app/tok/messages/@original', body: { content: '🎲 シークレットダイスを振りました', allowed_mentions: { parse: [] } } },
      { m: 'POST /webhooks/app/tok', body: { content: '🎲 (S2D6) ＞ 7', flags: 64, allowed_mentions: { parse: [] } } },
    ]);
  });

  test('処理がしくじったら、本人にだけそう返す', async () => {
    const post = await keys();
    fake();
    await setServer();
    // 締め出しの確かめで読めない
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      if (sql.includes('banned_at')) throw new Error('db');
      return prepare(sql);
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await post({ type: 2, ...dice('2d6') })).toEqual({ type: 4, data: { content: 'うまくいきませんでした。少し待って、もう一度振ってください。', allowed_mentions: { parse: [] }, flags: 64 } });
  });

  test('ゲームシステムの候補を返す。コマンドを止めていれば、ダイスも断る', async () => {
    const post = await keys();
    fake();
    await setServer();
    const it = { type: 4, ...dice(''), data: { name: 'dice', options: [{ name: 'command', value: '' }, { name: 'system', value: 'くとぅ', focused: true }] } };
    expect(await post(it)).toEqual({ type: 8, data: { choices: [{ name: '新クトゥルフ神話TRPG', value: 'Cthulhu7th' }] } });
    await env.DB.prepare("UPDATE meta SET value = '0' WHERE key = 'discord_commands'").run();
    expect(await post({ type: 2, ...dice('2d6') })).toMatchObject({ type: 4, data: { content: 'いまはDiscordから操作できません。Yokiの画面から操作してください。', flags: 64 } });
    // ダイスの道でないもの（ほかのtype）は、今までどおり
    await env.DB.prepare("UPDATE meta SET value = '1' WHERE key = 'discord_commands'").run();
    expect(await post({ type: 3, ...dice('2d6') })).toMatchObject({ type: 4, data: { flags: 64 } });
  });
});

describe('運営者のサーバーと、グループのゲームシステム', () => {
  test('運営者がサーバーを決めると、確かめて一覧を控え、コマンドを使っていれば /dice も登録し直す。外すと /dice を外す。運営者でなければ403', async () => {
    const seen = fake();
    const op = await loginAs(OP, []);
    const set = async (url: string) => (await (await postJson('/api/admin/bcdice', { url }, op)).json()) as { message?: string; error?: string };
    expect(await set('http://bcdice.example')).toEqual({ error: 'BCDice-APIのサーバーのURLは、https:// で始まるURLで入れてください。' });
    expect(await set(BC + '/')).toEqual({ ok: true, message: 'ダイスのサーバーを https://bcdice.example にしました（BCDice 3.17.0。ゲームシステム3個）。スラッシュコマンドを使うと、/dice を使えます。' });
    expect(((await (await call('/api/admin/overview', { sid: op })).json()) as { bcdiceUrl: string }).bcdiceUrl).toBe(BC);
    // コマンドを使っているときは、登録し直す
    await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('discord_commands', '1')").run();
    expect((await set(BC)).message).toBe('ダイスのサーバーを https://bcdice.example にしました（BCDice 3.17.0。ゲームシステム3個）。Discordのコマンドを登録し直しました。');
    expect(seen.filter((s) => s.method === 'PUT').at(-1)!.body).toEqual([...COMMANDS, DICE_COMMAND]);
    expect((await set('')).message).toBe('ダイス（/dice）を止めました。Discordのコマンドを登録し直しました。');
    expect(seen.filter((s) => s.method === 'PUT').at(-1)!.body).toEqual(COMMANDS);
    await env.DB.prepare("UPDATE meta SET value = '0' WHERE key = 'discord_commands'").run();
    expect((await set('')).message).toBe('ダイス（/dice）を止めました。');
    expect((await postJson('/api/admin/bcdice', { url: BC }, G.admin)).status).toBe(403);
  });

  test('BCDice-APIのサーバーでない・一覧を読めない・コマンドを登録し直せないときは、そう返す', async () => {
    fake({
      'https://other.example': () => new Response('not found', { status: 404 }),
      [BC + '/v2/game_system']: () => new Response('', { status: 500 }),
    });
    await expect(setDiceServer(E, 'https://other.example', BASE, new Date())).rejects.toThrow('そのURLのBCDice-APIのサーバーが答えませんでした（https://other.example/v2/version）。URLを確かめてください。');
    await expect(setDiceServer(E, BC, BASE, new Date())).rejects.toThrow('ゲームシステムの一覧を読めませんでした（https://bcdice.example/v2/game_system）。時間をおいて、もう一度入れてください。');
    vi.restoreAllMocks();
    fake({ 'https://discord.com/api/v10/applications/app-id/commands': () => new Response('{}', { status: 500 }) });
    await env.DB.prepare("INSERT INTO meta (key, value) VALUES ('discord_commands', '1')").run();
    expect(await setDiceServer(E, BC, BASE, new Date())).toBe('ダイスのサーバーを https://bcdice.example にしました（BCDice 3.17.0。ゲームシステム3個）。Discordのコマンドを登録し直せませんでした（Discordがコマンドを受け付けませんでした（HTTP 500）。）。「スラッシュコマンド」を入れ直してください。');
    vi.restoreAllMocks();
    fake({ 'https://discord.com/api/v10/applications/app-id/commands': () => { throw new Error('通信が切れた'); } });
    await expect(setDiceServer(E, BC, BASE, new Date())).rejects.toThrow('通信が切れた');
  });

  test('スラッシュコマンドを入れるとき、サーバーを決めていれば /dice も登録する', async () => {
    const seen = fake();
    await setServer();
    const op = await loginAs(OP, []);
    const res = (await (await postJson('/api/admin/discord-commands', { on: true }, op)).json()) as { message: string };
    expect(res.message).toBe('スラッシュコマンド（/yoki）を使えるようにしました。Discordで「/yoki 予定」「/yoki 空き」と打つと、本人にだけ返事が出ます。「/dice」でダイスも振れます。');
    expect(seen.find((s) => s.method === 'PUT')!.body).toEqual([...COMMANDS, DICE_COMMAND]);
  });

  test('グループの管理者がゲームシステムを選ぶ。名前は一覧から控える。DiceBotか空なら決めないに戻す。一覧に無い・サーバーが無い・読めなければ断る', async () => {
    fake();
    expect(await ok(G.admin, G.id, 'getDiceSystems')).toEqual({ ok: true, ready: false, failed: false, systems: [], channels: [] });
    expect((await fail(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' })).error).toBe('このYokiでは、ダイスを使えません（運営者がBCDiceのサーバーを決めていません）。');
    await setServer();
    expect((await ok(G.admin, G.id, 'getDiceSystems')).systems).toEqual(SYSTEMS.map(({ id, name }) => ({ id, name })));
    expect((await fail(G.sora, G.id, 'getDiceSystems')).status).toBe(403);
    const r = await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' });
    expect(r.message).toBe('保存しました: ダイスのゲームシステムを「新クトゥルフ神話TRPG」に');
    expect(r.data.settings.diceSystem).toEqual({ id: 'Cthulhu7th', name: '新クトゥルフ神話TRPG' });
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'DiceBot' })).data.settings.diceSystem).toEqual({ id: '', name: '' });
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: '' })).message).toBe('保存しました: ダイスのゲームシステムをDiceBotに');
    expect((await fail(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Nope' })).error).toBe('そのゲームシステムはありません: Nope');
    expect((await fail(G.sora, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' })).status).toBe(403);
    // 一覧を読めない（控えも無い）
    await env.DB.prepare("DELETE FROM meta WHERE key = 'bcdice_systems'").run();
    vi.restoreAllMocks();
    fake({ [BC + '/v2/game_system']: () => new Response('', { status: 500 }) });
    expect(await ok(G.admin, G.id, 'getDiceSystems')).toEqual({ ok: true, ready: true, failed: true, systems: [], channels: [] });
    expect((await fail(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' })).error).toBe('ゲームシステムの一覧を読めませんでした。時間をおいて、もう一度選んでください。');
  });

  test('チャンネルごとに覚えたものを、新しい順に見られる。管理者はグループのものに戻せる（名前が無ければIDで出す）', async () => {
    fake();
    await setServer();
    await diceSystems(env.DB, BC, new Date());
    await handleDice(E, dice('2d6', 'Cthulhu7th'), BASE, new Date('2026-12-01T00:00:00Z'));
    await handleDice(E, { ...dice('2d6', 'SwordWorld2.5', SORA, 'ch-2'), channel: undefined }, BASE, new Date('2026-12-02T00:00:00Z'));
    expect((await ok(G.admin, G.id, 'getDiceSystems')).channels).toEqual([
      { channelId: 'ch-2', channelName: '', systemId: 'SwordWorld2.5', systemName: 'ソード・ワールド2.5', setBy: 'ソラ', updatedAt: '2026-12-02T00:00:00.000Z' },
      { channelId: 'ch-1', channelName: '卓-ch-1', systemId: 'Cthulhu7th', systemName: '新クトゥルフ神話TRPG', setBy: 'ソラ', updatedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    // サーバーを外しても、覚えたものは見える
    await setServer('');
    expect((await ok(G.admin, G.id, 'getDiceSystems')).channels).toHaveLength(2);
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-1' })).message).toBe('保存しました: #卓-ch-1のダイスのゲームシステムをグループのものに');
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-2' })).message).toBe('保存しました: チャンネル（ch-2）のダイスのゲームシステムをグループのものに');
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-2' })).message).toBe('変更はありません。');
    expect((await ok(G.admin, G.id, 'getDiceSystems')).channels).toEqual([]);
    expect((await fail(G.sora, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-1' })).status).toBe(403);
    // グループを消すと、覚えたものも消える
    await setServer();
    await handleDice(E, dice('2d6', 'Cthulhu7th'), BASE, new Date());
    await env.DB.prepare('DELETE FROM groups WHERE id = ?').bind(G.id).run();
    expect((await env.DB.prepare('SELECT count(*) AS n FROM dice_channels').first<{ n: number }>('n'))).toBe(0);
  });
});
