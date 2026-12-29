// 卓の準備の窓の「Axeで部屋を用意する」。運営者がAxeのアドレス（AXE_URL）を置いたYokiで、秘匿HOを読める人（GMと共同GM）にだけ出す
import { useEffect, useRef, useState } from 'react';
import type { ConsoleData, ConsoleSession } from '../../../../shared/api';
import { Icon } from '../../../ui/Icon';
import { toast } from '../../../ui/toast';
import { useConsole } from '../context';
import { axeSessionNow, handToAxe } from '../model/axe';

const TEXT = {
  hint: 'グループと卓の名前、卓の番号、グループのページのアドレス、システム、日程、GM・参加者・見学の人とキャラクターの名前、HO（秘匿HOも）、キャラシのURLを渡します。',
  drafting: '保存していないHOの書きかけがあります。先に保存してください。',
  saving: 'HOを保存しています。',
  waiting: 'Axeの返事を待っています。この窓を閉じると、渡すのをやめます。',
  reading: 'Axeから返事が来ました。渡す内容を読んでいます。この窓を閉じると、渡すのをやめます。',
  sent: 'Axeに卓を送りました。Axeの画面で確かめてください。もう一度押すと、新しい窓で開きます。',
  slow: 'Axeからまだ返事がありません。Axeにログインの画面が出ているなら、ログインしてから、ここでもう一度押してください。Axe v1.98.0以降が要ります。Axeの読み込みに時間がかかっているだけなら、この窓を開いたまま待ってください。押し直すと、卓は新しく開くAxeの窓にだけ渡ります。',
  blocked: 'Axeの窓を開けませんでした。ブラウザで、このページのポップアップを許可してから、もう一度押してください。',
  timeout: 'Axeから返事がありません。Axeにログインが要るなら、ログインしてから、もう一度押してください。Axe v1.98.0以降が要ります。続くときは、Yokiの運営者に、Axeのアドレスの設定を確かめてもらってください。押し直すと、卓は新しく開くAxeの窓にだけ渡ります。',
  unread: 'Axeには渡していません。開いたAxeの窓を閉じてください。',
  closed: 'Axeの窓が閉じられたか、Axeとのつながりが切れたので、渡していません。',
};

/** draftingは、HOの枠・割り当て・秘匿HOに、保存していない書きかけがあるか（渡すのは保存した中身なので、先に保存してもらう）。savingは、それらの保存の返事を待っているか（失敗すると、前の中身を渡してしまうので待つ） */
export function AxeBox({ d, s, drafting, saving }: { d: ConsoleData; s: ConsoleSession; drafting: boolean; saving: boolean }) {
  const { sync } = useConsole();
  /** waitingは返事を待っている、slowはなかなか来ないがまだ待っている（押し直せる）、readingは返事が来て中身を読んでいる、sentは送った、'' は何もしていない */
  const [state, setState] = useState<'' | 'waiting' | 'slow' | 'reading' | 'sent'>('');
  const [failed, setFailed] = useState('');
  // HOを変え始めたら、「送りました」を消す（送ったのは、変える前の中身なので）
  if (state === 'sent' && (drafting || saving)) setState('');
  // 書きかけがあって渡さなかった文は、保存したら消す
  if (!drafting && failed.startsWith(TEXT.drafting)) setFailed('');
  /** 前に押した分を待つのをやめる（なかなか返事が来ず、押し直したとき） */
  const cancel = useRef(() => {});
  // 準備の窓を閉じた・別の卓に移った（この部品が外れる）ら、待つのをやめる。見ていないうちに秘匿HOを渡さないように
  useEffect(() => () => { cancel.current(); }, []);
  /** 今、書きかけがあるか（待っているあいだに書き始めることがあるので、渡す直前にも見る） */
  const draftingNow = useRef(drafting);
  useEffect(() => { draftingNow.current = drafting; }, [drafting]);
  /** 渡す中身。画面のデータでなくサーバーから読み直す（窓を開いているあいだは自動で読み直さず、ほかのGMの変更が入らないため）。保存の返事待ちがあれば、済んでから読む */
  const read = async (nonce: string, axeUrl: string) => {
    const now = await sync.latest();
    if (draftingNow.current) throw new Error(TEXT.drafting);
    return axeSessionNow(now, s.id, nonce, axeUrl);
  };
  const open = () => {
    cancel.current();
    setFailed(''); setState('waiting');
    const { axeUrl } = d;
    cancel.current = handToAxe(window, axeUrl, (nonce) => read(nonce, axeUrl), {
      slow: () => { setState('slow'); setFailed(TEXT.slow); },
      heard: () => { setState('reading'); setFailed(''); },
      done: (result, reason) => {
        // 送ったことは、文でも残す（吹き出しは、Axeの窓が前に出ているあいだに消えるため）
        setState(result === 'sent' ? 'sent' : '');
        setFailed(result === 'sent' ? '' : reason + TEXT[result]);
        // Axeが受け取ったかは分からない（受け取りの返事は約束に無い）ので、渡したとは言い切らない
        if (result === 'sent') toast('Axeに卓を送りました。Axeの画面で確かめてください');
      },
    });
  };
  return (
    <div className="mt-16 grid gap-4" id="prepAxeBox">
      <button type="button" className="btn justify-self-start" id="prepAxe" disabled={drafting || saving || state === 'waiting' || state === 'reading'} aria-describedby="prepAxeHint" onClick={open}>
        <Icon name="open_in_new" size="sm" />Axeで部屋を用意する
      </button>
      <p className="hint m-0" id="prepAxeHint">{saving ? TEXT.saving : drafting ? TEXT.drafting : state === 'slow' ? TEXT.waiting : state ? TEXT[state] : TEXT.hint}</p>
      <div className="text-err-text empty:hidden" id="prepAxeMsg" role="alert">{failed}</div>
    </div>
  );
}
