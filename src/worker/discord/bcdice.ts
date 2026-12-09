// BCDice-API（ダイスを振る外のサーバー）を呼ぶ。Discordのダイス（/dice。dice.ts）とグループの設定が使う。
// サーバーは、運営者が運営の管理画面で決める（metaのbcdice_url。公開のサーバーの一覧は https://github.com/bcdice/bcdice-api-servers ）。
// 送るのは、ゲームシステムのIDと、打ったコマンドの文だけ（だれが振ったかは送らない）。
// ゲームシステムの一覧は、metaに控えて1日使い回す（打つたびに出す候補のために、外のサーバーを呼ばないため）
import { putMeta } from './interactions';

/** metaの鍵。BCDice-APIのサーバーのURL（空ならダイスを使わない） */
export const BCDICE_URL_KEY = 'bcdice_url';
/** metaの鍵。ゲームシステムの一覧の控え（{ url, at, list } のJSON） */
export const BCDICE_SYSTEMS_KEY = 'bcdice_systems';
/** グループで決めていないときのゲームシステム（BCDiceの汎用のもの） */
export const DEFAULT_SYSTEM = 'DiceBot';
/** 一覧を読み直すまでの時間 */
const SYSTEMS_TTL_MS = 24 * 3600_000;
/** 返事を待つ時間（ふだん）。打つたびの候補は、Discordが3秒で打ち切るので短くする */
const TIMEOUT_MS = 8000;
export const QUICK_TIMEOUT_MS = 2000;

export type DiceSystem = { id: string; name: string; sortKey: string };
type SystemsCache = { url: string; at: number; list: DiceSystem[] };
/** 振った結果。うまくいかなければ、何がだめだったか（コマンド・ゲームシステム・サーバー） */
export type RollResult = { ok: true; text: string; secret: boolean } | { ok: false; reason: 'command' | 'system' | 'server' };

/** サーバーのURLを整える。https で、ユーザー名・クエリ・# の無いもの。末尾の / は外す。だめならnull */
export function normalizeServerUrl(raw: string): string | null {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return null;
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** 運営者が決めたサーバーのURL（決めていなければ空） */
export async function serverUrl(db: D1Database): Promise<string> {
  return (await db.prepare('SELECT value FROM meta WHERE key = ?').bind(BCDICE_URL_KEY).first<string>('value')) ?? '';
}

/** サーバーを呼ぶ。JSONでなければbodyはnull。つながらない・待ちきれないときは投げる */
async function get(base: string, path: string, timeout = TIMEOUT_MS): Promise<{ status: number; body: Record<string, unknown> | null }> {
  const res = await fetch(base + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(timeout) });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, body };
}

/** サーバーのBCDiceのバージョン（/v2/version）。BCDice-APIのサーバーでなければnull */
export async function serverVersion(base: string): Promise<string | null> {
  try {
    const r = await get(base, '/v2/version');
    return r.status === 200 && typeof r.body?.bcdice === 'string' ? r.body.bcdice : null;
  } catch {
    return null;
  }
}

async function fetchSystems(base: string, timeout: number): Promise<DiceSystem[] | null> {
  try {
    const r = await get(base, '/v2/game_system', timeout);
    const list = r.body?.game_system;
    if (r.status !== 200 || !Array.isArray(list)) return null;
    return (list as Record<string, unknown>[])
      .filter((x) => typeof x?.id === 'string' && typeof x.name === 'string')
      .map((x) => ({ id: x.id as string, name: x.name as string, sortKey: typeof x.sort_key === 'string' ? x.sort_key : '' }));
  } catch {
    return null;
  }
}

/** 控えたゲームシステムの一覧（そのサーバーのもの。古くても使う）。無ければnull */
export async function cachedSystems(db: D1Database, base: string): Promise<{ at: number; list: DiceSystem[] } | null> {
  const raw = await db.prepare('SELECT value FROM meta WHERE key = ?').bind(BCDICE_SYSTEMS_KEY).first<string>('value');
  let c: SystemsCache | null = null;
  try { c = raw ? (JSON.parse(raw) as SystemsCache) : null; } catch { c = null; }
  return c && c.url === base && Array.isArray(c.list) ? c : null;
}

/**
 * ゲームシステムの一覧。控えが無いか、1日より古いか、freshなら読み直して控える。
 * 読めなければ控えを使う（控えも無ければnull）。timeoutは返事を待つ時間
 */
export async function diceSystems(db: D1Database, base: string, now: Date, opt: { fresh?: boolean; timeout?: number } = {}): Promise<DiceSystem[] | null> {
  const c = await cachedSystems(db, base);
  if (c && !opt.fresh && now.getTime() - c.at < SYSTEMS_TTL_MS) return c.list;
  const list = await fetchSystems(base, opt.timeout ?? TIMEOUT_MS);
  if (!list) return c ? c.list : null;
  await putMeta(db, BCDICE_SYSTEMS_KEY, JSON.stringify({ url: base, at: now.getTime(), list } satisfies SystemsCache));
  return list;
}

/** そのゲームシステムでコマンドを振る */
export async function roll(base: string, system: string, command: string): Promise<RollResult> {
  try {
    const r = await get(base, '/v2/game_system/' + encodeURIComponent(system) + '/roll?command=' + encodeURIComponent(command));
    if (r.status === 200 && r.body?.ok === true && typeof r.body.text === 'string') return { ok: true, text: r.body.text, secret: r.body.secret === true };
    if (r.status === 400) return { ok: false, reason: r.body?.reason === 'unsupported game system' ? 'system' : 'command' };
    return { ok: false, reason: 'server' };
  } catch {
    return { ok: false, reason: 'server' };
  }
}

/** ゲームシステムの名前と、使えるコマンドの説明（/v2/game_system/{id}）。読めなければnull */
export async function systemHelp(base: string, system: string): Promise<{ name: string; help: string } | null> {
  try {
    const r = await get(base, '/v2/game_system/' + encodeURIComponent(system));
    if (r.status !== 200 || typeof r.body?.name !== 'string') return null;
    return { name: r.body.name, help: typeof r.body.help_message === 'string' ? r.body.help_message : '' };
  } catch {
    return null;
  }
}
