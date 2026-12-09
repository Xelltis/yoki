// Discordのダイス（/dice）。BCDiceのコマンドを、Yokiの中のBCDiceで振る（bcdice.ts）。
//   /dice <コマンド> [システム]: 結果はチャンネルのみんなに見せる。頭にSを付けたシークレットダイスは、振ったことだけをみんなに、結果は本人にだけ見せる
//   /dice ヘルプ: そのチャンネルのゲームシステムで使えるコマンド（本人にだけ）
// ゲームシステムは、振るときに選んだもの ＞ そのチャンネルで覚えたもの ＞ グループで決めたもの（管理画面の「知らせ」） ＞ DiceBot。
// 振るときに選ぶと、そのチャンネル（スレッドも1つのチャンネル）で覚え、次からはそれで振る（dice_channels）。グループのものを選ぶと、覚えたものを消す。
// 使えるのは、このサーバーのグループのメンバーだけ（/yoki と同じ）。断るときと、振れなかったときは本人にだけ見せる
import type { Bindings } from '../env';
import { DEFAULT_SYSTEM, DICE_SYSTEMS, type DiceSystem, roll, systemHelp } from './bcdice';
import { DISCORD_API } from '../auth/oauth';
import { discordFetch } from './calls';
import { type CommandInteraction, commandUser, type GroupRow, isBanned, memberGroups, notMember } from './commands';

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
function findSystem(v: string): DiceSystem | undefined {
  const k = fold(v);
  return DICE_SYSTEMS.find((s) => fold(s.id) === k) ?? DICE_SYSTEMS.find((s) => fold(s.name) === k);
}

/**
 * 候補を探す字。foldに加えて、濁点・小さい字・長音・中黒・空白の違いを無くす
 * （BCDiceの読みは「そおとわあると」「しんくとうるふ」のように書いてあり、打つ字は「そーど」「くとぅるふ」なので）
 */
const loose = (s: string) =>
  fold(s).normalize('NFD').replace(/[\u3099\u309a]/g, '').replace(/[ぁぃぅぇぉっゃゅょゎ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 1)).replace(/[ー・\s]/g, '');
/** 候補を探すための、ゲームシステムごとのID・名前・読み（looseでそろえた字） */
const SEARCH = DICE_SYSTEMS.map((s) => [s.id, s.name, s.sortKey].map(loose));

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

/** 覚えたゲームシステムが、今のBCDiceに無いとき（BCDiceの更新で無くなったなど）の断り */
const gone = (s: System) => 'ゲームシステムが見つかりません: ' + s.name + '\n「システム」の欄で選び直してください。';

/** /dice を処理する */
export async function handleDice(env: Bindings, it: CommandInteraction, appBase: string, now: Date): Promise<DiceReply> {
  const only = (content: string): DiceReply => ({ content, ephemeral: true });
  if (!it.guild_id) return only('Discordサーバーの中で使ってください。');
  const db = env.DB;
  const userId = commandUser(it);
  if (await isBanned(db, userId)) return only('このアカウントでは使えません。');
  const groups = await memberGroups(db, it.guild_id, userId);
  if (!groups.length) return only(notMember(appBase));
  const command = optionText(it, 'command');
  if (!command) return only('コマンドを入れてください（2D6 や CC<=50 など）。');

  // ゲームシステム。選んだものは、一覧で名前に直す
  const g = groups[0]!;
  const saved = await channelSystem(db, g.id, it.channel_id ?? '');
  let system: System = saved ?? { id: g.dice_system || DEFAULT_SYSTEM, name: g.dice_system_name || DEFAULT_SYSTEM };
  const pickedRaw = optionText(it, 'system');
  let picked: System | null = null;
  if (pickedRaw) {
    const hit = findSystem(pickedRaw);
    if (!hit) return only('ゲームシステムが見つかりません: ' + pickedRaw + '\n候補から選んでください。');
    system = picked = { id: hit.id, name: hit.name };
  }
  /** ゲームシステムがあると分かったら、選んだものをチャンネルで覚え、添える一言を返す */
  const keep = () => (picked ? remember(db, g, it, saved, picked, now) : Promise.resolve(''));

  if (HELP.has(command.toLowerCase())) {
    const h = await systemHelp(system.id);
    if (!h) return only(gone(system));
    const note = await keep();
    return only(clip('🎲 ' + h.name + 'のコマンド（このチャンネルで振るゲームシステム）\n' + h.help, 2000 - note.length) + note);
  }

  const r = await roll(system.id, command);
  if (!r.ok) {
    if (r.reason === 'system') return only(gone(system));
    return only('そのコマンドは、' + system.name + 'では振れません: ' + command + '\n「/dice ヘルプ」で、使えるコマンドを見られます。' + (await keep()));
  }
  // DiceBot（汎用）でなければ、どのゲームシステムで振ったかを小さく添える。選んでチャンネルのものを変えたら、そのことも
  const label = system.id === DEFAULT_SYSTEM ? '' : '\n-# ' + system.name;
  const note = await keep();
  if (r.secret) return { content: '🎲 シークレットダイスを振りました' + label + note, ephemeral: false, secret: clip('🎲 ' + r.text, 2000 - label.length) + label };
  return { content: clip('🎲 ' + r.text, 2000 - label.length - note.length) + label + note, ephemeral: false };
}

/** ゲームシステムの候補（打ちかけの字を、ID・名前・読みに含むもの。25件まで） */
export function diceChoices(it: CommandInteraction): { name: string; value: string }[] {
  const k = loose(String(it.data?.options?.find((o) => o.focused)?.value ?? ''));
  const hit = k ? DICE_SYSTEMS.filter((_, i) => SEARCH[i]!.some((x) => x.includes(k))) : DICE_SYSTEMS;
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
