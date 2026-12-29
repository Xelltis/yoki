// 日本語の文書の検査。yomiyasu（https://github.com/nanaism/yomiyasu）のyomiyasu_lint.pyとmarkdown_visibility.pyを、tools/yomiyasu/ に本家のまま置いて使う。
// 画面に出している名前で、指摘させない語は .yomiyasu-words/allow.txt に書く。
// 上げるときは、本家のscripts/の2つと、LICENSE・UNICODE-LICENSE.txtを写し、npm run noticesで断り書きを書き出し直す。
//   node tools/lint-ja.mjs            … Gitに入っているMarkdownを全部（README・CLAUDE.md・docs・サイトの本文）
//   node tools/lint-ja.mjs a.md b.md  … 渡したファイルだけ（lefthookがコミットするMarkdownを渡す）
// 英数字の前後の半角空白も見る（ja_space.py。yomiyasuの規則には無い）。
// 指摘（warn・error）が1件でもあれば止まる。info（読点・直訳語・「AではなくB」などの見直しの候補）は止めない。
// 同じ文末の続き（sentence_end_repetition）も止めない。止めると、「〜する仕組みです」のように文末だけを変えた、意味の取りにくい文が増えたため
// Python 3が要る（python3・python・py -3の順に探す）。無ければ、CIでは止まり、手元では断って飛ばす（CIが確かめる）
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const LINT = 'tools/yomiyasu/yomiyasu_lint.py';
const NOT_STOP = new Set(['sentence_end_repetition']);
/** 使い方と設置のページは手順書なので、箇条書きの割合を見ない（yomiyasuの種類「manual」） */
const typeOf = (file) => (/^website\/(guide|setup)\//.test(file) ? ['--doc-type', 'manual'] : []);
// ./ や絶対の道で渡されても、リポジトリの直下からの道にそろえる（下の決まりは道で見分ける）
const args = process.argv.slice(2).filter((f) => f.endsWith('.md')).map((f) => path.relative(process.cwd(), path.resolve(f)).split(path.sep).join('/'));
const files = (args.length ? args : execFileSync('git', ['ls-files', '*.md'], { encoding: 'utf8' }).split('\n'))
  .filter((f) => f && !f.startsWith('tools/yomiyasu/'));

/** Python 3を動かすコマンド。見つからなければnull */
function findPython() {
  for (const cmd of [['python3'], ['python'], ['py', '-3']]) {
    const r = spawnSync(cmd[0], [...cmd.slice(1), '--version'], { encoding: 'utf8' });
    if (!r.error && r.status === 0 && (r.stdout || r.stderr).trim().startsWith('Python 3.')) return cmd;
  }
  return null;
}

const python = findPython();
if (!python) {
  const msg = 'Python 3が見つかりません（日本語の検査のyomiyasuに要ります）。';
  if (process.env.CI) {
    console.error(msg);
    process.exit(2);
  }
  console.warn(msg + '日本語の検査を飛ばします。Python 3を入れると、手元でも確かめられます。');
  process.exit(0);
}

/** 1つのファイルの、止める指摘。-B: 読み込んだスクリプトの控え（__pycache__）をリポジトリに書かない */
async function lint(file) {
  const text = readFileSync(file, 'utf8');
  // 中身は標準入力で渡す（yomiyasuは、.github/ のように点で始まるフォルダのファイルを、名前で渡すと読まない）
  const run = promisify(execFile)(python[0], [...python.slice(1), '-B', LINT, '-', '--json', ...typeOf(file)], { maxBuffer: 64 * 1024 * 1024 });
  // 読み終わる前に止まったときは、下のawaitが理由（標準エラー）と一緒に知らせる
  run.child.stdin.on('error', () => {});
  run.child.stdin.end(text);
  const { stdout } = await run;
  return JSON.parse(stdout).findings.filter((f) => f.severity !== 'info' && !NOT_STOP.has(f.rule));
}

/** 全部のファイルの、英数字の前後の半角空白。断り書き（npm run noticesが書き出す）には英字の名前がそのまま入るので、見ない */
async function spaces() {
  const targets = files.filter((f) => f !== 'THIRD_PARTY_NOTICES.md');
  const { stdout } = await promisify(execFile)(python[0], [...python.slice(1), '-B', 'tools/ja_space.py', ...targets], { maxBuffer: 64 * 1024 * 1024 });
  return new Map(JSON.parse(stdout).map((found, i) => [targets[i], found.map(([line, snippet]) => ({ line, snippet, rule: 'halfwidth_space', message: '英数字の前後に半角空白があります。空けずに書いてください。' }))]));
}

// 1つに0.2秒ほどかかるので、並べて動かす（出すのはファイルの順）
const results = [];
let next = 0;
const [spaced] = await Promise.all([spaces(), ...Array.from({ length: Math.min(8, availableParallelism(), files.length) }, async () => {
  while (next < files.length) {
    const i = next++;
    results[i] = await lint(files[i]);
  }
})]).catch((e) => {
  console.error(e.stderr || String(e));
  process.exit(2);
});

let count = 0;
files.forEach((file, i) => {
  for (const f of [...results[i], ...spaced.get(file) ?? []].sort((a, b) => a.line - b.line)) {
    count++;
    console.log(`${file}:${f.line} [${f.rule}] ${f.message}\n  > ${f.snippet}`);
  }
});
if (count) {
  console.log(`\n日本語の検査（yomiyasu）: ${count}件の指摘があります。`);
  process.exit(1);
}
