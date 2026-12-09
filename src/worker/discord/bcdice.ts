// BCDice（ダイスのコマンドを読んで振る部品）。Discordのダイス（/dice。dice.ts）とグループの設定が使う。
// BCDiceはYokiの中で動かす（bcdice-engine.ts）。外のサーバーは呼ばず、打ったコマンドもYokiの外へ出さない。
// BCDiceは読み込むだけで重いので、振るときに初めて読む。ゲームシステムの一覧（名前と読み）は軽いので、いつも持つ
import list from 'bcdice/lib/bcdice/game_system_list.json';
import type { WorkerLoader } from './bcdice-engine';

/** グループで決めていないときのゲームシステム（BCDiceの汎用のもの） */
export const DEFAULT_SYSTEM = 'DiceBot';

export type DiceSystem = { id: string; name: string; sortKey: string };
/** 振った結果。振れなければ、何がだめだったか（コマンド・ゲームシステム） */
export type RollResult = { ok: true; text: string; secret: boolean } | { ok: false; reason: 'command' | 'system' };

/** 読みの順（BCDiceの読みは重ならない） */
const byKey = list.gameSystems.map((g) => ({ id: g.id, name: g.name, sortKey: g.sortKey })).sort((a, b) => (a.sortKey < b.sortKey ? -1 : 1));
/** ゲームシステムの一覧。DiceBotを先に、あとは読みの順 */
export const DICE_SYSTEMS: DiceSystem[] = [...byKey.filter((s) => s.id === DEFAULT_SYSTEM), ...byKey.filter((s) => s.id !== DEFAULT_SYSTEM)];

type GameSystem = Awaited<ReturnType<WorkerLoader['dynamicLoad']>>;

const IDS = new Set(DICE_SYSTEMS.map((s) => s.id));
let engine: Promise<WorkerLoader> | undefined;
const loaded = new Map<string, Promise<GameSystem>>();

/** そのゲームシステム（読み込んだものは使い回す）。一覧に無いIDならnull。読めなければ投げる（受け口がログに残す） */
async function gameSystem(id: string): Promise<GameSystem | null> {
  if (!IDS.has(id)) return null;
  let p = loaded.get(id);
  if (!p) {
    engine ??= import('./bcdice-engine').then((m) => new m.WorkerLoader());
    p = engine.then((l) => l.dynamicLoad(id));
    loaded.set(id, p);
  }
  return p;
}

/** そのゲームシステムでコマンドを振る */
export async function roll(system: string, command: string): Promise<RollResult> {
  const gs = await gameSystem(system);
  if (!gs) return { ok: false, reason: 'system' };
  const r = gs.eval(command);
  return r ? { ok: true, text: r.text, secret: r.secret } : { ok: false, reason: 'command' };
}

/** ゲームシステムの名前と、使えるコマンドの説明。無いIDならnull */
export async function systemHelp(system: string): Promise<{ name: string; help: string } | null> {
  const gs = await gameSystem(system);
  return gs ? { name: gs.NAME, help: gs.HELP_MESSAGE } : null;
}
