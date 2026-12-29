// 日本語と英数字のあいだの半角空白（「Google でログイン」「1 つ」）を見つける。yomiyasu 3からこの規則が無くなったので、日本語の検査（lint-ja.mjs）が一緒に見る。
// 見ないもの: コード、リンクと画面の部品（<Ui> など。前後は読みやすいように空けてよい）、「」で引いた名前（ほかのサービスの画面の「Git アカウント」など）、
// 区切りの空白（「10月9日 21:00」の日付と時刻、「S012 灰色の図書館」の卓のIDと名前。後ろが「を開く」のような、よくある助詞なら指摘する）
const JA = '[ぁ-んァ-ヶー一-龥々]';
const SPACED = new RegExp(`${JA} +[A-Za-z0-9]|[A-Za-z0-9%] +${JA}`);
const SKIP = /`[^`]+`|!?\[[^\]]*\]\([^)]*\)|「[^」]*」|<(\w+)[^>]*>.*?<\/\1>|<[^>]*>|日 +\d{1,2}(?=[:時])|\bS\d{3,} (?!を|(?:から|まで|より|[はがのにへとでもや])(?![ぁ-ん]))/g;

/** @returns {{ line: number, snippet: string }[]} */
export function spacedWords(text) {
  const lines = text.split('\n'), found = [];
  /** 開いているコードの囲み。markは印（``` など。同じ字で同じ長さ以上の印だけの行で閉じる）、quotedは引用の中か（引用が終われば、囲みも終わる） */
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim(), quoted = line.startsWith('>');
    if (fence?.quoted && !quoted) fence = null;
    // 始まりは、引用と箇条書きの印を外して見る。囲みの中では、その囲みを包む引用の印だけを外す（ほかはコードの中身）
    const lead = !fence ? /^(?:>\s?|[-*+]\s+|\d+[.)]\s+)+/ : fence.quoted ? /^(?:>\s?)+/ : /^/;
    const mark = /^(`{3,}(?=[^`]*$)|~{3,})(.*)$/.exec(line.replace(lead, ''));
    if (fence) { if (mark && mark[1].startsWith(fence.mark) && !mark[2]) fence = null; continue; }
    if (mark) { fence = { mark: mark[1], quoted }; continue; }
    // 見ないものは、日本語でも英数字でもない字に替える（消すと、前後の字が隣り合ってしまう）。太字の印は外して見る
    if (SPACED.test(line.replace(SKIP, '◇').replace(/\*+/g, ''))) found.push({ line: i + 1, snippet: line });
  }
  return found;
}
