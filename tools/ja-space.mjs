// 英数字の前後の半角空白（「ここから Google でログイン」）を見つける。yomiyasu 3からこの規則が無くなったので、日本語の検査（lint-ja.mjs）が一緒に見る。
// 英数字の語の前後の両方に空白があり、後ろがひらがなで続く所だけを指摘する（日付と時刻や、記号のあとの空白は、残してよいため）。
// 見出し・表・引用・画像・HTMLの行と、コード・リンクは見ない（リンクの前後は、読みやすいように空けてよい）

/** @returns {{ line: number, snippet: string }[]} */
export function spacedWords(text) {
  const lines = text.split('\n'), found = [];
  // 先頭の設定（frontmatter）は飛ばす
  const start = lines[0] === '---' ? lines.indexOf('---', 1) + 1 : 0;
  let code = false;
  for (let i = start; i < lines.length; i++) {
    const line = lines[i].trim();
    if (/^(```|~~~)/.test(line)) { code = !code; continue; }
    if (code || /^(#|>|\||!\[|\[!\[|<)/.test(line)) continue;
    const seen = line.replace(/`[^`]+`|\[[^\]]*\]\([^)]*\)/g, '');
    if (/[ぁ-んァ-ヶ一-龥]\s+[\w-]{2,}\s+[ぁ-ん]/.test(seen)) found.push({ line: i + 1, snippet: line });
  }
  return found;
}
