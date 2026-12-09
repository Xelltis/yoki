// Discordのダイス（/dice）: Yokiの中のBCDice（一覧・振る・ヘルプ）、振る・シークレット・ヘルプ・断り、チャンネルごとのゲームシステム、候補、受け口（すぐ返す・考え中）、グループのゲームシステム
// BCDiceは本物を動かす。目は乱数なので、結果の文は形で確かめる
import { env } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { DICE_SYSTEMS, roll, systemHelp } from '../../src/worker/discord/bcdice';
import type { CommandInteraction } from '../../src/worker/discord/commands';
import { diceChoices, diceTiming, followUp, handleDice } from '../../src/worker/discord/dice';
import type { Bindings } from '../../src/worker/env';
import { call, fail, GUILD, ok, setupGroup } from './helpers';

const SORA = '400000000000000011';
const BASE = 'https://yoki.test';
const E = env as unknown as Bindings;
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
/** 外への呼び出し（Discord）を差し替えて、200で答える。answerで、道ごとの返事を変えられる */
function fake(answer: Record<string, () => Response | Promise<Response>> = {}) {
  const seen: Seen[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input);
    seen.push({ url, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null });
    const hit = Object.keys(answer).find((k) => url.startsWith(k));
    return hit ? answer[hit]!() : Response.json({});
  });
  return seen;
}
/** /dice を、そのサーバーで、その人が打った */
const dice = (command: string, system?: string, user = SORA, channel = 'ch-1'): CommandInteraction => ({
  application_id: 'app', token: 'tok', guild_id: GUILD, channel_id: channel, channel: { id: channel, name: '卓-' + channel }, member: { user: { id: user } },
  data: { name: 'dice', options: [{ name: 'command', value: command }, ...(system === undefined ? [] : [{ name: 'system', value: system }])] },
});
/** 2D6を振った結果の文 */
const ROLL_2D6 = /^🎲 \(2D6\) ＞ \d+\[\d,\d\] ＞ \d+$/;
const CTHULHU = '新クトゥルフ神話TRPG';
const setGroupSystem = (id: string, name: string) => env.DB.prepare('UPDATE groups SET dice_system = ?1, dice_system_name = ?2 WHERE id = ?3').bind(id, name, G.id).run();

describe('Yokiの中のBCDice', () => {
  test('ゲームシステムの一覧は、DiceBotが先で、あとは読みの順', () => {
    expect(DICE_SYSTEMS.length).toBeGreaterThan(300);
    expect(DICE_SYSTEMS[0]).toEqual({ id: 'DiceBot', name: 'DiceBot', sortKey: expect.any(String) });
    const rest = DICE_SYSTEMS.slice(1).map((s) => s.sortKey);
    expect(rest).toEqual([...rest].sort());
    expect(DICE_SYSTEMS.find((s) => s.id === 'Cthulhu7th')!.name).toBe(CTHULHU);
  });

  test('振る: 結果・シークレット・ゲームシステムの表（日本語の文）。ゲームシステムが無い・コマンドが違うなら、そう返す', async () => {
    expect(await roll('DiceBot', '2d6')).toEqual({ ok: true, text: expect.stringMatching(/^\(2D6\) ＞ \d+\[\d,\d\] ＞ \d+$/), secret: false });
    expect(await roll('DiceBot', 's1d100')).toEqual({ ok: true, text: expect.stringMatching(/^\(1D100\) ＞ \d+$/), secret: true });
    expect((await roll('Cthulhu7th', 'CC<=50')) as { text: string }).toMatchObject({ ok: true, text: expect.stringMatching(/^\(1D100<=50\) ボーナス・ペナルティダイス\[0\] ＞ /) });
    expect((await roll('Insane', 'ST')) as { text: string }).toMatchObject({ ok: true, text: expect.stringMatching(/^シーン表\(\d+\) ＞ ./) });
    expect(await roll('Nope', '2d6')).toEqual({ ok: false, reason: 'system' });
    expect(await roll('DiceBot', 'こんにちは')).toEqual({ ok: false, reason: 'command' });
  });

  test('ヘルプ: 名前と、使えるコマンドの説明。無いIDならnull', async () => {
    expect(await systemHelp('Cthulhu7th')).toEqual({ name: CTHULHU, help: expect.stringContaining('CC') });
    expect(await systemHelp('Nope')).toBeNull();
  });
});

describe('/dice の処理', () => {
  const run = (it: CommandInteraction) => handleDice(E, it, BASE, new Date());
  const only = (content: string) => ({ content, ephemeral: true });

  test('サーバーの外・締め出した人・メンバーでない人・コマンドが空なら、本人にだけ断る', async () => {
    expect(await run({ ...dice('2d6'), guild_id: undefined })).toEqual(only('Discordサーバーの中で使ってください。'));
    expect(await run(dice('2d6', undefined, '400000000000000077'))).toEqual(only('このサーバーのYokiのグループに、まだ入っていません。Yokiでグループを開いてから使ってください: https://yoki.test/'));
    expect(await run(dice('  '))).toEqual(only('コマンドを入れてください（2D6 や CC<=50 など）。'));
    expect(await run({ ...dice('2d6'), data: { name: 'dice' } })).toEqual(only('コマンドを入れてください（2D6 や CC<=50 など）。'));
    await env.DB.prepare("UPDATE users SET banned_at = 'x' WHERE id = ?").bind(SORA).run();
    expect(await run(dice('2d6'))).toEqual(only('このアカウントでは使えません。'));
  });

  test('振った結果はみんなに見せる。DiceBotでなければゲームシステムを添える。シークレットダイスは結果を本人にだけ', async () => {
    const plain = await run(dice('2d6'));
    expect(plain).toEqual({ content: expect.stringMatching(ROLL_2D6), ephemeral: false });
    await setGroupSystem('Cthulhu7th', CTHULHU);
    expect(await run(dice('cc<=50'))).toEqual({ content: expect.stringMatching(/^🎲 \(1D100<=50\) .+\n-# 新クトゥルフ神話TRPG$/), ephemeral: false });
    expect(await run(dice('S1d100'))).toEqual({
      content: '🎲 シークレットダイスを振りました\n-# 新クトゥルフ神話TRPG', ephemeral: false, secret: expect.stringMatching(/^🎲 \(1D100\) ＞ \d+\n-# 新クトゥルフ神話TRPG$/),
    });
    // 長い結果は2000文字に収める
    const long = await run(dice('200D100+200D100+200D100+200D100'));
    expect(long.content).toHaveLength(2000);
    expect(long.content.endsWith('…\n-# 新クトゥルフ神話TRPG')).toBe(true);
  });

  test('振るときにゲームシステムを選べる（IDか名前。大文字と小文字・全角と半角をそろえる。一覧に無ければ断る）', async () => {
    // 選び方だけを見るので、チャンネルの分からない形で打つ（覚えない）
    const pick = async (system: string) => (await run({ ...dice('2d6', system), channel_id: undefined })).content;
    expect(await pick('Cthulhu7th')).toMatch(/^🎲 \(2D6\) .+\n-# 新クトゥルフ神話TRPG$/);
    expect(await pick('cthulhu7th')).toMatch(/\n-# 新クトゥルフ神話TRPG$/);
    expect(await pick('ｿｰﾄﾞ・ワールド2.5')).toMatch(/\n-# ソード・ワールド2.5$/);
    expect(await pick('DiceBot')).toMatch(ROLL_2D6);
    expect(await run(dice('2d6', 'クトゥルフ'))).toEqual(only('ゲームシステムが見つかりません: クトゥルフ\n候補から選んでください。'));
  });

  test('ヘルプは本人にだけ。振れなければ、本人にだけ理由を返す。覚えたゲームシステムが今のBCDiceに無ければ、選び直してもらう', async () => {
    const help = (await systemHelp('DiceBot'))!.help;
    expect(await run(dice('ヘルプ'))).toEqual(only('🎲 DiceBotのコマンド（このチャンネルで振るゲームシステム）\n' + help));
    expect(await run(dice('?'))).toEqual(await run(dice('HELP')));
    expect(await run(dice('こんにちは'))).toEqual(only('そのコマンドは、DiceBotでは振れません: こんにちは\n「/dice ヘルプ」で、使えるコマンドを見られます。'));
    // 長い説明は2000文字に収める
    expect((await run(dice('help', 'SwordWorld2.5'))).content.length).toBeLessThanOrEqual(2000);
    await setGroupSystem('Gone', '消えたシステム');
    const gone = only('ゲームシステムが見つかりません: 消えたシステム\n「システム」の欄で選び直してください。');
    expect(await run(dice('2d6', undefined, SORA, 'ch-2'))).toEqual(gone);
    expect(await run(dice('ヘルプ', undefined, SORA, 'ch-2'))).toEqual(gone);
  });

  test('振るときに選ぶと、そのチャンネルで覚えて次からそれで振る。グループのものを選ぶと覚えたものを消す。ほかのチャンネルは変わらない', async () => {
    const rows = async () => (await env.DB.prepare('SELECT channel_id, channel_name, system, system_name, set_by FROM dice_channels').all()).results;
    /** 1行目（振った結果）を除いた、添える行 */
    const notes = async (it: CommandInteraction) => (await run(it)).content.split('\n').slice(1);
    expect(await notes(dice('2d6', 'Cthulhu7th'))).toEqual(['-# 新クトゥルフ神話TRPG', '-# このチャンネルは、次から新クトゥルフ神話TRPGで振ります']);
    expect(await rows()).toEqual([{ channel_id: 'ch-1', channel_name: '卓-ch-1', system: 'Cthulhu7th', system_name: CTHULHU, set_by: 'ソラ' }]);
    // 次からは選ばなくてもそれで振る。同じものを選んでも、何も言わない。ほかのチャンネルはグループのもの
    expect(await notes(dice('2d6'))).toEqual(['-# 新クトゥルフ神話TRPG']);
    expect(await notes(dice('2d6', 'Cthulhu7th'))).toEqual(['-# 新クトゥルフ神話TRPG']);
    expect(await notes(dice('2d6', undefined, SORA, 'ch-2'))).toEqual([]);
    // 選び直すと上書き。シークレットダイスでは、一言はみんなに見える側に付ける
    expect(await run(dice('s2d6', 'SwordWorld2.5'))).toEqual({
      content: '🎲 シークレットダイスを振りました\n-# ソード・ワールド2.5\n-# このチャンネルは、次からソード・ワールド2.5で振ります', ephemeral: false,
      secret: expect.stringMatching(/^🎲 \(2D6\) ＞ \d+\[\d,\d\] ＞ \d+\n-# ソード・ワールド2.5$/),
    });
    // コマンドが違っても、ゲームシステムはあるので覚える。ヘルプでも
    expect(await run(dice('こんにちは', 'Cthulhu7th'))).toEqual(only('そのコマンドは、新クトゥルフ神話TRPGでは振れません: こんにちは\n「/dice ヘルプ」で、使えるコマンドを見られます。\n-# このチャンネルは、次から新クトゥルフ神話TRPGで振ります'));
    const help = await run(dice('ヘルプ', 'SwordWorld2.5'));
    expect(help.content.startsWith('🎲 ソード・ワールド2.5のコマンド（このチャンネルで振るゲームシステム）\n')).toBe(true);
    expect(help.content.endsWith('\n-# このチャンネルは、次からソード・ワールド2.5で振ります')).toBe(true);
    // グループのもの（ここではDiceBot）を選ぶと、覚えたものを消す
    expect(await notes(dice('2d6', 'DiceBot'))).toEqual(['-# このチャンネルは、次からグループのゲームシステム（DiceBot）で振ります']);
    expect(await rows()).toEqual([]);
    // チャンネルが分からなければ覚えない。名前が無ければ空
    expect(await notes({ ...dice('2d6', 'Cthulhu7th'), channel_id: undefined })).toEqual(['-# 新クトゥルフ神話TRPG']);
    await run({ ...dice('2d6', 'Cthulhu7th'), channel: undefined });
    expect(await rows()).toEqual([{ channel_id: 'ch-1', channel_name: '', system: 'Cthulhu7th', system_name: CTHULHU, set_by: 'ソラ' }]);
    // グループで決めたものがあれば、それを選ぶと消す
    await setGroupSystem('SwordWorld2.5', 'ソード・ワールド2.5');
    expect(await notes(dice('2d6', 'SwordWorld2.5'))).toEqual(['-# ソード・ワールド2.5', '-# このチャンネルは、次からグループのゲームシステム（ソード・ワールド2.5）で振ります']);
    expect(await rows()).toEqual([]);
  });

  test('ゲームシステムの候補: 打ちかけの字をID・名前・読みに含むもの（カタカナとひらがな・全角と半角・濁点・小さい字・長音をそろえる）。25件まで', () => {
    const focus = (v: string): CommandInteraction => ({ ...dice(''), data: { name: 'dice', options: [{ name: 'command', value: '' }, { name: 'system', value: v, focused: true }] } });
    const names = (v: string) => diceChoices(focus(v)).map((c) => c.value);
    expect(names('')).toEqual(DICE_SYSTEMS.slice(0, 25).map((s) => s.id));
    expect(names('くとぅるふ')).toContain('Cthulhu7th');
    expect(names('ｸﾄｩﾙﾌ')).toEqual(names('くとぅるふ'));
    expect(names('ｿｰﾄﾞ')).toContain('SwordWorld2.5');
    expect(names('そおと')).toContain('SwordWorld2.5');
    expect(names('そーど')).toContain('SwordWorld2.5');
    expect(names('しんくとぅるふ')).toContain('Cthulhu7th');
    expect(names(' SWORDWORLD2.5 ')[0]).toBe('SwordWorld2.5');
    expect(names('ありえないなまえ')).toEqual([]);
    expect(diceChoices({ ...dice(''), data: { name: 'dice' } })).toHaveLength(25);
    expect(diceChoices(focus('くとぅるふ')).find((c) => c.value === 'Cthulhu7th')).toEqual({ name: CTHULHU, value: 'Cthulhu7th' });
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
  const SECRET = /^🎲 \(2D6\) ＞ \d+\[\d,\d\] ＞ \d+$/;

  test('すぐ出た結果はそのまま返す（みんなに見える）。断りは本人にだけ。シークレットダイスの結果は、続けて本人にだけ送る', async () => {
    const post = await keys();
    const seen = fake();
    expect(await post({ type: 2, ...dice('2d6') })).toEqual({ type: 4, data: { content: expect.stringMatching(ROLL_2D6), allowed_mentions: { parse: [] } } });
    expect(await post({ type: 2, ...dice('こんにちは') })).toMatchObject({ type: 4, data: { flags: 64 } });
    expect(await post({ type: 2, ...dice('s2d6') })).toEqual({ type: 4, data: { content: '🎲 シークレットダイスを振りました', allowed_mentions: { parse: [] } } });
    expect(discord(seen)).toEqual([{ m: 'POST /webhooks/app/tok', body: { content: expect.stringMatching(SECRET), flags: 64, allowed_mentions: { parse: [] } } }]);
  });

  test('待ちきれなければ、みんなに見える「考え中」を返し、結果で書き直す（シークレットダイスは続けて本人にだけ）', async () => {
    const post = await keys();
    const seen = fake();
    // チャンネルのゲームシステムを読むのが、待つ時間より遅い
    const prepare = env.DB.prepare.bind(env.DB);
    vi.spyOn(env.DB, 'prepare').mockImplementation((sql: string) => {
      const st = prepare(sql);
      if (!sql.includes('FROM dice_channels')) return st;
      const bind = st.bind.bind(st);
      return Object.assign(st, {
        bind: (...args: unknown[]) => {
          const b = bind(...args);
          const first = b.first.bind(b);
          return Object.assign(b, { first: async () => { await new Promise((r) => setTimeout(r, 60)); return first(); } });
        },
      });
    });
    diceTiming.waitMs = 10;
    expect(await post({ type: 2, ...dice('s2d6') })).toEqual({ type: 5 });
    expect(discord(seen)).toEqual([
      { m: 'PATCH /webhooks/app/tok/messages/@original', body: { content: '🎲 シークレットダイスを振りました', allowed_mentions: { parse: [] } } },
      { m: 'POST /webhooks/app/tok', body: { content: expect.stringMatching(SECRET), flags: 64, allowed_mentions: { parse: [] } } },
    ]);
  });

  test('処理がしくじったら、本人にだけそう返す', async () => {
    const post = await keys();
    fake();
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
    const it = { type: 4, ...dice(''), data: { name: 'dice', options: [{ name: 'command', value: '' }, { name: 'system', value: 'しんくとぅるふ', focused: true }] } };
    expect(await post(it)).toEqual({ type: 8, data: { choices: expect.arrayContaining([{ name: CTHULHU, value: 'Cthulhu7th' }]) } });
    await env.DB.prepare("UPDATE meta SET value = '0' WHERE key = 'discord_commands'").run();
    expect(await post({ type: 2, ...dice('2d6') })).toMatchObject({ type: 4, data: { content: 'いまはDiscordから操作できません。Yokiの画面から操作してください。', flags: 64 } });
    // ダイスの道でないもの（ほかのtype）は、今までどおり
    await env.DB.prepare("UPDATE meta SET value = '1' WHERE key = 'discord_commands'").run();
    expect(await post({ type: 3, ...dice('2d6') })).toMatchObject({ type: 4, data: { flags: 64 } });
  });
});

describe('グループのゲームシステム', () => {
  test('グループの管理者がゲームシステムを選ぶ。名前は一覧から控える。DiceBotか空なら決めないに戻す。一覧に無ければ断る', async () => {
    expect(await ok(G.admin, G.id, 'getDiceSystems')).toEqual({ ok: true, systems: DICE_SYSTEMS.map(({ id, name }) => ({ id, name })), channels: [] });
    expect((await fail(G.sora, G.id, 'getDiceSystems')).status).toBe(403);
    const r = await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' });
    expect(r.message).toBe('保存しました: ダイスのゲームシステムを「新クトゥルフ神話TRPG」に');
    expect(r.data.settings.diceSystem).toEqual({ id: 'Cthulhu7th', name: CTHULHU });
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'DiceBot' })).data.settings.diceSystem).toEqual({ id: '', name: '' });
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceSystem: '' })).message).toBe('保存しました: ダイスのゲームシステムをDiceBotに');
    expect((await fail(G.admin, G.id, 'saveConsoleSettings', { diceSystem: 'Nope' })).error).toBe('そのゲームシステムはありません: Nope');
    expect((await fail(G.sora, G.id, 'saveConsoleSettings', { diceSystem: 'Cthulhu7th' })).status).toBe(403);
  });

  test('チャンネルごとに覚えたものを、新しい順に見られる。管理者はグループのものに戻せる（名前が無ければIDで出す）', async () => {
    await handleDice(E, dice('2d6', 'Cthulhu7th'), BASE, new Date('2026-12-01T00:00:00Z'));
    await handleDice(E, { ...dice('2d6', 'SwordWorld2.5', SORA, 'ch-2'), channel: undefined }, BASE, new Date('2026-12-02T00:00:00Z'));
    expect((await ok(G.admin, G.id, 'getDiceSystems')).channels).toEqual([
      { channelId: 'ch-2', channelName: '', systemId: 'SwordWorld2.5', systemName: 'ソード・ワールド2.5', setBy: 'ソラ', updatedAt: '2026-12-02T00:00:00.000Z' },
      { channelId: 'ch-1', channelName: '卓-ch-1', systemId: 'Cthulhu7th', systemName: CTHULHU, setBy: 'ソラ', updatedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-1' })).message).toBe('保存しました: #卓-ch-1のダイスのゲームシステムをグループのものに');
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-2' })).message).toBe('保存しました: チャンネル（ch-2）のダイスのゲームシステムをグループのものに');
    expect((await ok(G.admin, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-2' })).message).toBe('変更はありません。');
    expect((await ok(G.admin, G.id, 'getDiceSystems')).channels).toEqual([]);
    expect((await fail(G.sora, G.id, 'saveConsoleSettings', { diceChannelReset: 'ch-1' })).status).toBe(403);
    // グループを消すと、覚えたものも消える
    await handleDice(E, dice('2d6', 'Cthulhu7th'), BASE, new Date());
    await env.DB.prepare('DELETE FROM groups WHERE id = ?').bind(G.id).run();
    expect((await env.DB.prepare('SELECT count(*) AS n FROM dice_channels').first<{ n: number }>('n'))).toBe(0);
  });
});
