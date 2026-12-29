// 卓の準備の窓の「Axeで部屋を用意する」。運営者がAxeのアドレス（AXE_URL）を置いたYokiで、秘匿HOを読める人（GMと共同GM）にだけ出す
import { useState } from 'react';
import type { ConsoleData, ConsoleSession } from '../../../../shared/api';
import { Icon } from '../../../ui/Icon';
import { toast } from '../../../ui/toast';
import { type AxeResult, axeSession, handToAxe } from '../model/axe';

const FAILED: Record<Exclude<AxeResult, 'sent'>, string> = {
  blocked: 'Axeの窓を開けませんでした。ブラウザで、このページのポップアップを許可してから、もう一度押してください。',
  timeout: 'Axeから返事がありません。Axe v1.98.0以降が要ります。',
};

/** draftingは、HOの枠・割り当て・秘匿HOに、保存していない書きかけがあるか（渡すのは保存した中身なので、先に保存してもらう） */
export function AxeBox({ d, s, drafting }: { d: ConsoleData; s: ConsoleSession; drafting: boolean }) {
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState('');
  const open = () => {
    setFailed(''); setWaiting(true);
    handToAxe(window, d.axeUrl, (nonce) => axeSession(d, s, nonce), (result) => {
      setWaiting(false);
      if (result === 'sent') toast('Axeに卓を渡しました'); else setFailed(FAILED[result]);
    });
  };
  return (
    <div className="mt-16 grid gap-4" id="prepAxeBox">
      <button type="button" className="btn justify-self-start" id="prepAxe" disabled={drafting || waiting} aria-describedby="prepAxeHint" onClick={open}>
        <Icon name="open_in_new" size="sm" />Axeで部屋を用意する
      </button>
      <p className="hint m-0" id="prepAxeHint">
        {drafting ? '保存していないHOの書きかけがあります。先に保存してください。'
          : waiting ? 'Axeの返事を待っています。'
            : '卓の名前、日程、参加者とキャラクターの名前、HO（秘匿HOも）、キャラシのURLを渡します。'}
      </p>
      <div className="text-err-text empty:hidden" id="prepAxeMsg" role="alert">{failed}</div>
    </div>
  );
}
