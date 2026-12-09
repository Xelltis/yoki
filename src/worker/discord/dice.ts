// Discordのダイス（/dice）。BCDiceのコマンドを、運営者が決めたBCDice-APIのサーバーで振る（bcdice.ts）。
//   /dice <コマンド> [システム]: 結果はチャンネルのみんなに見せる。頭にSを付けたシークレットダイスは、振ったことだけをみんなに、結果は本人にだけ見せる
//   /dice ヘルプ: そのチャンネルのゲームシステムで使えるコマンド（本人にだけ）
// ゲームシステムは、振るときに選んだもの ＞ そのチャンネルで覚えたもの ＞ グループで決めたもの（管理画面の「知らせ」） ＞ DiceBot。
// 振るときに選ぶと、そのチャンネル（スレッドも1つのチャンネル）で覚え、次からはそれで振る（dice_channels）。グループのものを選ぶと、覚えたものを消す。
// 使えるのは、このサーバーのグループのメンバーだけ（/yoki と同じ）。断るときと、振れなかったときは本人にだけ見せる
import type { Bindings } from '../env';
import { AppError, badRequest } from '../lib/errors';
import { cachedSystems, DEFAULT_SYSTEM, type DiceSystem, diceSystems, normalizeServerUrl, QUICK_TIMEOUT_MS, roll, serverUrl, serverVersion, systemHelp, BCDICE_URL_KEY } from './bcdice';
import { DISCORD_API } from '../auth/oauth';
import { discordFetch } from './calls';
import { type CommandInteraction, commandUser, type GroupRow, isBanned, memberGroups, notMember, setCommands } from './commands';
import { buttonsState, putMeta } from './interactions';

/**
 * 返事。contentは見せる文で、ephemeralなら本人にだけ見せる。
 * secretは、続けて本人にだけ見せる文（シークレットダイスの結果。contentには振ったことだけを書く）
 */
export type DiceReply = { content: string; ephemeral: boolean; secret?: string };

/**
 * 待つ時間。waitMsは、Discordにすぐ返すために結果を待つ長さ（Discordは3秒で打ち切る。過ぎたら「考え中」を返してあとで書き直す）。
 * followMs・retryMsは、すぐ返したあとで本人にだけ見せる文を送るまでと、送り直すまでの間（Discordが返事を受け取り終えるのを待つ）
 */
export const diceTiming = { waitMs: 2000, followMs: 300, retryMs: 1000 };

/** ヘルプを出すコマンド */
const HELP = new Set(['help', 'ヘルプ', '?', '？']);
/** 文をmax文字に収める（Discordの文は2000文字まで。添える一言のぶんを引いて渡す） */
const clip = (t: string, max: number) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
/** 選ぶ欄の文字（大文字と小文字・全角と半角・カタカナとひらがなをそろえる） */
const fold = (s: string) =>
  s.normalize('NFKC').toLowerCase().replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const option = (it: CommandInteraction, name: string) => it.data?.options?.find((o) => o.name === name);
const optionText = (it: CommandInteraction, name: string) => String(option(it, name)?.value ?? '').trim();

/** ゲームシステムを、IDか名前で探す（打ちかけでなく、そのものだけ） */
function findSystem(list: DiceSystem[], v: string): DiceSystem | undefined {
  const k = fold(v);
  return list.find((s) => fold(s.id) === k) ?? list.find((s) => fold(s.name) === k);
}

type System = { id: string; name: string };

/** そのチャンネルで覚えたゲームシステム（無ければnull） */
async function channelSystem(db: D1Database, groupId: string, channelId: string): Promise<System | null> {
  if (!channelId) return null;
  const r = await db.prepare('SELECT system, system_name FROM dice_channels WHERE group_id = ? AND channel_id = ?').bind(groupId, channelId).first<{ system: string; system_name: string }>();
  return r ? { id: r.system, name: r.system_name } : null;
}

/**
 * 振るときに選んだゲームシステムを、そのチャンネルで覚える（グループのものなら、覚えたものを消す）。
 * 変わらなければ何もしない。変えたら、返事に添える一言を返す
 */
async function remember(db: D1Database, g: GroupRow, it: CommandInteraction, saved: System | null, picked: System, now: Date): Promise<string> {
  const channelId = it.channel_id ?? '';
  const groupSystem = g.dice_system || DEFAULT_SYSTEM;
  if (!channelId || picked.id === (saved ? saved.id : groupSystem)) return '';
  if (picked.id === groupSystem) {
    await db.prepare('DELETE FROM dice_channels WHERE group_id = ? AND channel_id = ?').bind(g.id, channelId).run();
    return '\n-# このチャンネルは、次からグループのゲームシステム（' + picked.name + '）で振ります';
  }
  await db
    .prepare(
      `INSERT INTO dice_channels (group_id, channel_id, channel_name, system, system_name, set_by, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT (group_id, channel_id) DO UPDATE SET channel_name = excluded.channel_name, system = excluded.system, system_name = excluded.system_name,
          set_by = excluded.set_by, updated_at = excluded.updated_at`,
    )
    .bind(g.id, channelId, it.channel?.name ?? '', picked.id, picked.name, g.name, now.toISOString())
    .run();
  return '\n-# このチャンネルは、次から' + picked.name + 'で振ります';
}

/** /dice を処理する */
export async function handleDice(env: Bindings, it: CommandInteraction, appBase: string, now: Date): Promise<DiceReply> {
  const only = (content: string): DiceReply => ({ content, ephemeral: true });
  if (!it.guild_id) return only('Discordサーバーの中で使ってください。');
  const db = env.DB;
  const userId = commandUser(it);
  if (await isBanned(db, userId)) return only('このアカウントでは使えません。');
  const groups = await memberGroups(db, it.guild_id, userId);
  if (!groups.length) return only(notMember(appBase));
  const base = await serverUrl(db);
  if (!base) return only('このYokiでは、ダイスを使えません（運営者がBCDiceのサーバーを決めていません）。');
  const command = optionText(it, 'command');
  if (!command) return only('コマンドを入れてください（2D6 や CC<=50 など）。');

  // ゲームシステム。選んだものは、控えた一覧で名前に直す（一覧が無ければIDとして使う）
  const g = groups[0]!;
  const saved = await channelSystem(db, g.id, it.channel_id ?? '');
  let system: System = saved ?? { id: g.dice_system || DEFAULT_SYSTEM, name: g.dice_system_name || DEFAULT_SYSTEM };
  const pickedRaw = optionText(it, 'system');
  let picked: System | null = null;
  if (pickedRaw) {
    const cache = await cachedSystems(db, base);
    const hit = cache ? findSystem(cache.list, pickedRaw) : { id: pickedRaw, name: pickedRaw };
    if (!hit) return only('ゲームシステムが見つかりません: ' + pickedRaw + '\n候補から選んでください。');
    system = picked = { id: hit.id, name: hit.name };
  }
  /** ゲームシステムがあると分かったら、選んだものをチャンネルで覚え、添える一言を返す */
  const keep = () => (picked ? remember(db, g, it, saved, picked, now) : Promise.resolve(''));

  if (HELP.has(command.toLowerCase())) {
    const h = await systemHelp(base, system.id);
    if (!h) return only('ゲームシステム「' + system.name + '」の説明を読めませんでした。少し待って、もう一度試してください。');
    const note = await keep();
    return only(clip('🎲 ' + h.name + 'のコマンド（このチャンネルで振るゲームシステム）\n' + (h.help || '説明はありません。'), 2000 - note.length) + note);
  }

  const r = await roll(base, system.id, command);
  if (!r.ok) {
    if (r.reason === 'command') return only('そのコマンドは、' + system.name + 'では振れません: ' + command + '\n「/dice ヘルプ」で、使えるコマンドを見られます。' + (await keep()));
    return only(
      r.reason === 'system' ? 'ゲームシステムが見つかりません: ' + system.id + '\n「システム」の欄で選び直してください。'
        : 'BCDiceのサーバーが答えませんでした。少し待って、もう一度振ってください。',
    );
  }
  // DiceBot（汎用）でなければ、どのゲームシステムで振ったかを小さく添える。選んでチャンネルのものを変えたら、そのことも
  const label = system.id === DEFAULT_SYSTEM ? '' : '\n-# ' + system.name;
  const note = await keep();
  if (r.secret) return { content: '🎲 シークレットダイスを振りました' + label + note, ephemeral: false, secret: clip('🎲 ' + r.text, 2000 - label.length) + label };
  return { content: clip('🎲 ' + r.text, 2000 - label.length - note.length) + label + note, ephemeral: false };
}

/**
 * ゲームシステムの候補（打ちかけの字を、ID・名前・読みに含むもの。25件まで）。
 * 控えた一覧から出す（無いか古ければ、短く待って読む）。サーバーを決めていなければ出さない
 */
export async function diceChoices(env: Bindings, it: CommandInteraction, now: Date): Promise<{ name: string; value: string }[]> {
  const base = await serverUrl(env.DB);
  if (!base) return [];
  const list = (await diceSystems(env.DB, base, now, { timeout: QUICK_TIMEOUT_MS })) ?? [];
  const k = fold(String(it.data?.options?.find((o) => o.focused)?.value ?? '').trim());
  const hit = k ? list.filter((s) => [s.id, s.name, s.sortKey].some((x) => fold(x).includes(k))) : list;
  return hit.slice(0, 25).map((s) => ({ name: clip(s.name, 100), value: s.id }));
}

/**
 * 本人にだけ見せる文を、続けて送る（シークレットダイスの結果）。すぐ返した返事をDiscordが受け取り終えてから送るので、
 * 少し待ってから送り、断られたら2回まで送り直す
 */
export async function followUp(it: CommandInteraction, content: string, sleep: (ms: number) => Promise<void>): Promise<boolean> {
  for (let i = 0; i < 3; i++) {
    await sleep(i ? diceTiming.retryMs : diceTiming.followMs);
    const res = await discordFetch(DISCORD_API + '/webhooks/' + it.application_id + '/' + it.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, flags: 64, allowed_mentions: { parse: [] } }),
    });
    if (res.ok) return true;
  }
  return false;
}

/**
 * ダイスのサーバーを決める・外す（運営者）。決めるときは、BCDice-APIのサーバーか確かめ、ゲームシステムの一覧を読んで控える。
 * スラッシュコマンドを使っていれば、/dice を足す・外すために、コマンドを登録し直す
 */
export async function setDiceServer(env: Bindings, raw: string, origin: string, now: Date): Promise<string> {
  const db = env.DB;
  let head: string;
  if (!raw.trim()) {
    await putMeta(db, BCDICE_URL_KEY, '');
    head = 'ダイス（/dice）を止めました。';
  } else {
    const url = normalizeServerUrl(raw);
    if (!url) throw badRequest('BCDice-APIのサーバーのURLは、https:// で始まるURLで入れてください。');
    const version = await serverVersion(url);
    if (!version) throw badRequest('そのURLのBCDice-APIのサーバーが答えませんでした（' + url + '/v2/version）。URLを確かめてください。');
    const systems = await diceSystems(db, url, now, { fresh: true });
    if (!systems) throw badRequest('ゲームシステムの一覧を読めませんでした（' + url + '/v2/game_system）。時間をおいて、もう一度入れてください。');
    await putMeta(db, BCDICE_URL_KEY, url);
    head = 'ダイスのサーバーを ' + url + ' にしました（BCDice ' + version + '。ゲームシステム' + systems.length + '個）。';
  }
  if (!(await buttonsState(db)).commands) return head + (raw.trim() ? 'スラッシュコマンドを使うと、/dice を使えます。' : '');
  try {
    await setCommands(env, true, origin);
    return head + 'Discordのコマンドを登録し直しました。';
  } catch (e) {
    if (e instanceof AppError) return head + 'Discordのコマンドを登録し直せませんでした（' + e.message + '）。「スラッシュコマンド」を入れ直してください。';
    throw e;
  }
}
