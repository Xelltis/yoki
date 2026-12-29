// 卓の準備の窓の「Axeで部屋を用意する」。運営者がAxeのアドレス（AXE_URL）を置いたYokiで、秘匿HOを読める人（GMと共同GM）にだけ出す
import { useRef, useState } from 'react';
import type { ConsoleData, ConsoleSession } from '../../../../shared/api';
import { Icon } from '../../../ui/Icon';
import { toast } from '../../../ui/toast';
import { useConsole } from '../context';
import { axeSessionNow, handToAxe } from '../model/axe';

const TEXT = {
  hint: '卓の名前、日程、参加者とキャラクターの名前、HO（秘匿HOも）、キャラシのURLを渡します。',
  drafting: '保存していないHOの書きかけがあります。先に保存してください。',
  waiting: 'Axeの返事を待っています。',
  slow: 'Axeからまだ返事がありません。Axe v1.98.0以降が要ります。Axeの読み込みに時間がかかっているだけなら、このままお待ちください。',
  blocked: 'Axeの窓を開けませんでした。ブラウザで、このページのポップアップを許可してから、もう一度押してください。',
  timeout: 'Axeから返事がありません。Axe v1.98.0以降が要ります。',
  unread: 'Axeには渡していません。開いたAxeの窓を閉じてください。',
};

/** draftingは、HOの枠・割り当て・秘匿HOに、保存していない書きかけがあるか（渡すのは保存した中身なので、先に保存してもらう） */
export function AxeBox({ d, s, drafting }: { d: ConsoleData; s: ConsoleSession; drafting: boolean }) {
  const { sync } = useConsole();
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState('');
  /** 前に押した分を待つのをやめる（なかなか返事が来ず、押し直したとき） */
  const cancel = useRef(() => {});
  const open = () => {
    cancel.current();
    setFailed(''); setWaiting(true);
    // 渡す中身は、画面のデータでなくサーバーから読み直す（窓を開いているあいだは自動で読み直さず、ほかのGMの変更が入らないため）
    cancel.current = handToAxe(window, d.axeUrl, async (nonce) => axeSessionNow(await sync.call<ConsoleData>('getConsoleData'), s.id, nonce), {
      slow: () => { setWaiting(false); setFailed(TEXT.slow); },
      done: (result, reason) => {
        setWaiting(false);
        setFailed(result === 'sent' ? '' : reason + TEXT[result]);
        if (result === 'sent') toast('Axeに卓を渡しました');
      },
    });
  };
  return (
    <div className="mt-16 grid gap-4" id="prepAxeBox">
      <button type="button" className="btn justify-self-start" id="prepAxe" disabled={drafting || waiting} aria-describedby="prepAxeHint" onClick={open}>
        <Icon name="open_in_new" size="sm" />Axeで部屋を用意する
      </button>
      <p className="hint m-0" id="prepAxeHint">{drafting ? TEXT.drafting : waiting ? TEXT.waiting : TEXT.hint}</p>
      <div className="text-err-text empty:hidden" id="prepAxeMsg" role="alert">{failed}</div>
    </div>
  );
}
