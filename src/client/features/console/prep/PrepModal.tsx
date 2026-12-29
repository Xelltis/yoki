// 卓の準備の窓: HOの枠（公開HO）・割り当て・秘匿HO・HOの希望・キャラシの提出と締め切り。
// 見えるもの・書けるものは人で変わる。GMは枠・割り当て・秘匿HO・知らせ、参加者は自分の秘匿HO・希望・キャラシ、管理者は枠と締め切り。
// 秘匿HOはサーバーが、GMと割り当てた本人の分だけを画面データに入れる（ここでは隠さない）
import { useState } from 'react';
import { type ConsoleData, type ConsoleSession, PREP_MAX, type RpcName, type RpcResult } from '../../../../shared/api';
import { field, fieldLabel, fieldNote } from '../../../ui/fields';
import { Icon } from '../../../ui/Icon';
import { Modal } from '../../../ui/Modal';
import { formActions, wideBar, wideBarTitle } from '../../../ui/modalParts';
import { useStore } from '../../../ui/store';
import { toast } from '../../../ui/toast';
import { discordSend, failToast } from '../api/discord';
import { useConsole, useData } from '../context';
import { fmtJa } from '../model/dates';
import { byId, me } from '../model/model';
import { hookFor } from '../model/notify';
import { personChip } from '../styles';
import { gmsOf, isGm as gmIncludes } from '../../../../shared/gm';
import { AxeBox } from './AxeBox';

/** 準備の様子（カードに出す短い文）。HOもキャラシの締め切りも無ければ空 */
export function prepSummary(d: ConsoleData, s: ConsoleSession): string {
  const p = s.prep;
  if (!p.slots.length && !p.sheetDue) return '';
  const players = playersOf(d, s);
  const sheets = players.filter((n) => p.sheets[n]).length;
  return ['準備', p.slots.length ? 'HO ' + p.slots.filter((x) => x.assigned).length + '/' + p.slots.length + 'を割り当て' : '',
    'キャラシ ' + sheets + '/' + players.length, p.sheetDue ? '締め切り ' + fmtJa(p.sheetDue) : ''].filter(Boolean).join('・');
}

/** HOを割り当てられ、キャラシを出すPL（参加者のうちメンバーの人） */
function playersOf(d: ConsoleData, s: ConsoleSession): string[] {
  return s.members.filter((n) => d.members.some((m) => m.name === n));
}

type SlotDraft = { pos: number; label: string; summary: string };

export function PrepModal() {
  const d = useData();
  const { ui, sync } = useConsole();
  const { prep: req } = useStore(ui);
  const [handled, setHandled] = useState(0);
  const [id, setId] = useState('');
  /** 書きかけのHOの枠（GMと管理者）。nullなら画面データのまま。締め切りとは分けて持つ（締め切りだけを変えたときに、ほかのGMが足したHOを消さないように） */
  const [draft, setDraft] = useState<SlotDraft[] | null>(null);
  /** 書きかけのキャラシの締め切り。nullなら画面データのまま */
  const [dueDraft, setDueDraft] = useState<string | null>(null);
  const [assign, setAssign] = useState<Record<number, string> | null>(null);
  const [secrets, setSecrets] = useState<Record<number, string>>({});
  const [sheet, setSheet] = useState<{ url: string; pc: string } | null>(null);
  /** 返事を待っている操作（「卓のID 操作」）。窓を開き直しても残し、ほかの卓のボタンは止めない */
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState('');
  if (req && req.seq !== handled) {
    setHandled(req.seq);
    setId(req.id); setDraft(null); setDueDraft(null); setAssign(null); setSecrets({}); setSheet(null); setMsg('');
  }
  const s = byId(d, id);
  const close = () => { ui.set((x) => ({ ...x, prep: null })); };
  if (!s) return <Modal id="prepModal" open={false} onClose={close}><div /></Modal>;

  const mine = me(d);
  const p = s.prep;
  // GMか共同GM（メンバー）だけが秘匿HOを読み書きできる
  const memberGm = gmsOf(s).some((n) => d.members.some((m) => m.name === n));
  const isGm = gmIncludes(s, mine) && d.members.some((m) => m.name === mine);
  const canFrame = isGm || d.isAdmin;
  const canAssign = isGm || (d.isAdmin && !memberGm);
  const players = playersOf(d, s);
  const isPlayer = players.indexOf(mine) >= 0;
  // 無くなったHO（自分かほかのGMが消した）の書きかけは捨てる。残すと、保存が断られたり、同じ番号で足し直したHOに出たりする
  const gone = (pos: string) => !p.slots.some((x) => x.pos === +pos);
  const kept = <T,>(m: Record<number, T>) => Object.fromEntries(Object.entries(m).filter(([pos]) => !gone(pos))) as Record<number, T>;
  if (assign && Object.keys(assign).some(gone)) { const n = kept(assign); setAssign(Object.keys(n).length ? n : null); }
  if (Object.keys(secrets).some(gone)) {
    if (Object.entries(secrets).some(([pos, text]) => gone(pos) && text.trim())) setMsg('HOが消されたので、保存していない秘匿HOの書きかけを片付けました。');
    setSecrets(kept(secrets));
  }
  const slots = draft ?? p.slots.map((x) => ({ pos: x.pos, label: x.label, summary: x.summary }));
  const due = dueDraft ?? p.sheetDue;
  const assigned = (pos: number) => (assign && pos in assign ? assign[pos]! : p.slots.find((x) => x.pos === pos)?.assigned ?? '');
  const myHopes = [1, 2].map((rank) => p.slots.find((x) => x.hopes[mine] === rank)?.pos ?? 0);
  const mySheet = p.sheets[mine];
  const sheetNow = sheet ?? { url: mySheet?.url ?? '', pc: mySheet?.pc ?? '' };

  // HOの枠・割り当て・秘匿HOに、保存した中身と違う書きかけがあるか（元に戻したものと、キャラシの締め切りは数えない）
  const drafting = slots.length !== p.slots.length
    || slots.some((x, i) => { const now = p.slots[i]!; return x.pos !== now.pos || x.label !== now.label || x.summary !== now.summary; })
    || p.slots.some((x) => assigned(x.pos) !== x.assigned || (x.pos in secrets && secrets[x.pos] !== (x.secret ?? '')));

  const isBusy = (key: string) => !!busy[s.id + ' ' + key];
  const mark = (key: string, on: boolean) => { setBusy((cur) => ({ ...cur, [s.id + ' ' + key]: on })); };
  const run = (key: string, fn: RpcName, form: Record<string, unknown>, done?: () => void) => {
    mark(key, true); setMsg('');
    // 返事を待つあいだに窓を閉じたり別の卓を開いたりしたら、今の窓の書きかけには触らない
    const same = () => ui.get().prep?.id === s.id;
    sync.write<RpcResult>(fn, { id: s.id, ...form }).then((res) => { mark(key, false); toast(res.message); if (same()) done?.(); }, (e: Error) => { mark(key, false); if (same()) setMsg(e.message); else toast(e.message); });
  };
  const addSlot = () => {
    // 保存してある番号は、消した枠のものでも使わない。使い回すと、消したHOの秘匿HO・割り当て・希望が、新しいHOに残る（サーバーは番号で書き換える）
    const used = new Set([...slots, ...p.slots].map((x) => x.pos)), next = Math.max(0, ...used) + 1;
    const pos = next <= PREP_MAX.slots ? next : Array.from({ length: PREP_MAX.slots }, (_, i) => i + 1).find((n) => !used.has(n));
    if (!pos) { setMsg('消したHOを先に保存してから、足してください。'); return; }
    let n = slots.length + 1;
    while (slots.some((x) => x.label === 'HO' + n)) n++;
    // 保存すると番号の順に並ぶので、書きかけもその順にする
    setDraft(slots.concat({ pos, label: 'HO' + n, summary: '' }).sort((a, b) => a.pos - b.pos));
  };
  const notify = () => {
    mark('notify', true);
    void discordSend(sync, { kind: 'prep', id: s.id, me: mine }, () => {}).then(({ ok, r }) => { mark('notify', false); toast(ok ? 'Discordに準備を知らせました' : failToast(r)); });
  };

  return (
    <Modal id="prepModal" open={!!req} onClose={close}>
      <div className="box wide" role="dialog" aria-modal="true" aria-labelledby="prepTitle" tabIndex={-1} data-id={s.id}>
        <div className={wideBar}>
          <h2 className={wideBarTitle} id="prepTitle"><Icon name="checklist" size="sm" />{'「' + s.name + '」の準備'}</h2>
          <button type="button" className="btn small ml-auto" id="prepClose" onClick={close}><Icon name="close" size="sm" />閉じる</button>
        </div>
        <p className="hint">{prepSummary(d, s) || 'まだHOもキャラシの締め切りもありません。' + (canFrame ? '下で決めてください。' : 'GMが決めると、ここに出ます。')}</p>

        {/* 自分の秘匿HO（割り当てられた人） */}
        {p.slots.filter((x) => x.assigned === mine && x.secret).map((x) => (
          <div className="card mt-8 border-accent-line bg-accent-soft" id="mySecret" key={x.pos}>
            <h3 className="mt-0"><Icon name="lock" size="sm" />{'あなたの秘匿HO（' + x.label + '）'}</h3>
            <p className="m-0 text-14 whitespace-pre-wrap">{x.secret}</p>
            <p className="hint mb-0">GMとあなただけが読めます。ほかの人に話さないでください。</p>
          </div>
        ))}

        <h3 className="mt-16 mb-4 text-15">HO</h3>
        {canFrame ? (
          // 保存中は触れない（返事が来ると書きかけを片付けるので、そのあいだに打った文が消えるため）
          <fieldset id="prepSlots" className="m-0 grid min-w-0 gap-8 border-0 p-0" disabled={isBusy('save')}>
            {slots.map((x, i) => (
              <div className="grid gap-6 rounded-md border border-line p-10" key={x.pos} data-slot={x.pos}>
                <div className="flex items-center gap-8">
                  <input type="text" className="w-[10em]" aria-label="HOの名前" maxLength={PREP_MAX.label} value={x.label}
                    onChange={(ev) => setDraft(slots.map((y, j) => (j === i ? { ...y, label: ev.target.value } : y)))} />
                  <span className="hint">{p.slots.find((y) => y.pos === x.pos)?.hasSecret ? '🔒秘匿HOあり' : ''}</span>
                  <button type="button" className="btn small ml-auto" title="このHOを消す" onClick={() => setDraft(slots.filter((_, j) => j !== i))}><Icon name="delete" size="sm" />消す</button>
                </div>
                <textarea aria-label={x.label + 'の公開HO'} placeholder="公開HO（全員に見せる紹介）" maxLength={PREP_MAX.summary} value={x.summary}
                  onChange={(ev) => setDraft(slots.map((y, j) => (j === i ? { ...y, summary: ev.target.value } : y)))} />
              </div>
            ))}
            <div className="flex flex-wrap items-end gap-8">
              <button type="button" className="btn small" id="prepAddSlot" disabled={slots.length >= PREP_MAX.slots} onClick={addSlot}><Icon name="add" size="sm" />HOを足す</button>
              <div>
                <label className={fieldLabel + ' mt-0'} htmlFor="prepDue">キャラシの締め切り <small className={fieldNote}>前日に、まだの人へDiscordで催促</small></label>
                <input type="date" id="prepDue" value={due} onChange={(ev) => setDueDraft(ev.target.value)} />
              </div>
              <button type="button" className="btn primary ml-auto" id="prepSave" disabled={!draft && dueDraft === null}
                onClick={() => run('save', 'savePrep', { slots: draft ?? undefined, sheetDue: dueDraft ?? undefined }, () => { setDraft(null); setDueDraft(null); })}>HOと締め切りを保存</button>
            </div>
          </fieldset>
        ) : (
          <ul className="m-0 grid list-none gap-6 p-0" id="prepSlots">
            {p.slots.map((x) => (
              <li className="rounded-md border border-line p-10" key={x.pos} data-slot={x.pos}>
                <b>{x.label}</b>{x.assigned && <span className={personChip(false, false) + ' ml-8'}>{x.assigned}</span>}{x.hasSecret && <span className="hint ml-8">🔒秘匿HOあり</span>}
                {x.summary && <p className="mt-4 mb-0 text-13 whitespace-pre-wrap">{x.summary}</p>}
              </li>
            ))}
            {!p.slots.length && <li className="hint">HOはありません。</li>}
          </ul>
        )}

        {/* 割り当てと秘匿HO（GM。メンバーのGMがいない卓は管理者が割り当てる） */}
        {canAssign && p.slots.length > 0 && (
          <div className="mt-16" id="prepAssign">
            <h3 className="mb-4 text-15">割り当て{isGm ? 'と秘匿HO' : ''}</h3>
            <p className="hint mt-0">{isGm ? '秘匿HOは、あなたと割り当てた人だけが読めます（管理者にも見えません）。' : 'この卓にはメンバーのGMがいないので、管理者が割り当てます。'}</p>
            {p.slots.map((x) => (
              <div className="mt-8 rounded-md border border-line p-10" key={x.pos} data-assign={x.pos}>
                <div className="flex flex-wrap items-center gap-8">
                  <b className="min-w-[6em]">{x.label}</b>
                  <select className="w-auto" aria-label={x.label + 'を割り当てる人'} disabled={isBusy('assign')} value={assigned(x.pos)} onChange={(ev) => setAssign({ ...assign, [x.pos]: ev.target.value })}>
                    <option value="">（未定）</option>
                    {players.map((n) => <option value={n} key={n}>{n + (x.hopes[n] ? '（第' + x.hopes[n] + '希望）' : '')}</option>)}
                  </select>
                </div>
                {isGm && (
                  <div className="mt-8 flex flex-wrap items-start gap-8">
                    <textarea className="min-w-0 flex-1" aria-label={x.label + 'の秘匿HO'} placeholder="秘匿HO（割り当てた人だけが読む）" maxLength={PREP_MAX.secret} disabled={isBusy('secret' + x.pos)}
                      value={x.pos in secrets ? secrets[x.pos] : x.secret ?? ''} onChange={(ev) => setSecrets({ ...secrets, [x.pos]: ev.target.value })} />
                    <button type="button" className="btn small" data-secret-save={x.pos} disabled={!(x.pos in secrets) || isBusy('secret' + x.pos)}
                      onClick={() => run('secret' + x.pos, 'saveSlotSecret', { pos: x.pos, secret: secrets[x.pos] }, () => setSecrets((cur) => { const n = { ...cur }; delete n[x.pos]; return n; }))}>
                      <Icon name="lock" size="sm" />秘匿HOを保存
                    </button>
                  </div>
                )}
              </div>
            ))}
            <div className="btns">
              <button type="button" className="btn primary" id="prepAssignSave" disabled={!assign || isBusy('assign')} onClick={() => run('assign', 'assignSlots', { assign }, () => setAssign(null))}>割り当てを保存</button>
            </div>
          </div>
        )}

        {/* HOの希望（参加者） */}
        {isPlayer && p.slots.length > 0 && (
          <div className="mt-16" id="prepHope">
            <h3 className="mb-4 text-15">HOの希望</h3>
            <div className="flex flex-wrap items-center gap-8">
              {[0, 1].map((i) => (
                <label className="m-0 flex items-center gap-6 font-normal" key={i}>{'第' + (i + 1) + '希望'}
                  <select className="w-auto" id={'hope' + (i + 1)} value={myHopes[i]} onChange={(ev) => {
                    const next = myHopes.slice();
                    next[i] = Number(ev.target.value);
                    run('hope', 'setSlotHope', { name: mine, hopes: next.filter(Boolean).filter((v, j, a) => a.indexOf(v) === j) });
                  }}>
                    <option value={0}>（なし）</option>
                    {p.slots.map((x) => <option value={x.pos} key={x.pos}>{x.label}</option>)}
                  </select>
                </label>
              ))}
            </div>
          </div>
        )}

        {/* キャラシ */}
        <div className="mt-16" id="prepSheets">
          <h3 className="mb-4 text-15">キャラシ{p.sheetDue ? <small className="hint ml-8">{'締め切り ' + fmtJa(p.sheetDue)}</small> : null}</h3>
          <ul className="m-0 grid list-none gap-4 p-0">
            {players.map((n) => {
              const sh = p.sheets[n];
              return (
                <li className="flex flex-wrap items-center gap-8 text-13" key={n} data-sheet-of={n}>
                  <span className="min-w-[8em] font-semibold">{n}</span>
                  {sh ? <a href={sh.url} target="_blank" rel="noopener noreferrer"><Icon name="open_in_new" size="sm" />{sh.pc || 'キャラシ'}</a> : <span className="hint">まだ</span>}
                  {sh && d.isAdmin && n !== mine && (
                    <button type="button" className="btn small" onClick={() => run('withdraw' + n, 'submitSheet', { name: n, url: '' })}>取り下げる</button>
                  )}
                </li>
              );
            })}
            {!players.length && <li className="hint">参加者（メンバー）がいません。</li>}
          </ul>
          {(isPlayer || isGm) && (
            <div className="mt-10 grid gap-6" id="mySheet">
              <label className={fieldLabel + ' mb-0'} htmlFor="sheetUrl">あなたのキャラシ <small className={fieldNote}>キャラクター保管所などのURL</small></label>
              <input type="url" className={field} id="sheetUrl" maxLength={PREP_MAX.url} placeholder="https://…" disabled={isBusy('sheet')} value={sheetNow.url} onChange={(ev) => setSheet({ ...sheetNow, url: ev.target.value })} />
              <input type="text" className={field} id="sheetPc" maxLength={PREP_MAX.pc} placeholder="キャラクターの名前（なくてもよい）" aria-label="キャラクターの名前" disabled={isBusy('sheet')} value={sheetNow.pc} onChange={(ev) => setSheet({ ...sheetNow, pc: ev.target.value })} />
              <div className="btns mt-0">
                <button type="button" className="btn primary" id="sheetSave" disabled={!sheet || !sheetNow.url.trim() || isBusy('sheet')} onClick={() => run('sheet', 'submitSheet', { name: mine, ...sheetNow }, () => setSheet(null))}>キャラシを出す</button>
                {mySheet && <button type="button" className="btn" id="sheetWithdraw" disabled={isBusy('sheet')} onClick={() => run('sheet', 'submitSheet', { name: mine, url: '' }, () => setSheet(null))}>取り下げる</button>}
              </div>
            </div>
          )}
        </div>

        {/* ユドナリウムAxeに卓を渡す（運営者がAxeのアドレスを置いたYokiだけ。秘匿HOも渡すので、管理者というだけの人には出さない） */}
        {req && isGm && d.axeUrl && <AxeBox key={s.id} d={d} s={s} drafting={drafting} saving={isBusy('save') || isBusy('assign') || p.slots.some((x) => isBusy('secret' + x.pos))} />}

        <div className={formActions}>
          <div className="btns mt-0">
            {canFrame && (
              <button type="button" className="btn" id="prepNotify" disabled={!hookFor(d, s.series) || (!p.slots.length && !p.sheetDue) || isBusy('notify')}
                title={hookFor(d, s.series) ? 'HOの割り当てと締め切りをDiscordに知らせる（秘匿HOは載せない）' : 'チャンネル未設定'} onClick={notify}>
                <Icon name="notifications" size="sm" />Discordに知らせる
              </button>
            )}
            <button type="button" className="btn ml-auto" onClick={close}>閉じる</button>
          </div>
          <div className="mt-6 text-err-text empty:hidden" id="prepMsg" role="alert">{msg}</div>
        </div>
      </div>
    </Modal>
  );
}
