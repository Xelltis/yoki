"""日本語と英数字のあいだの半角空白（「Google でログイン」「1 つ」）を見つける。

yomiyasu 3からこの規則が無くなったので、日本語の検査（tools/lint-ja.mjs）が一緒に見る。
どの行がコードかは、yomiyasuのMarkdownの読み取り（tools/yomiyasu/markdown_visibility.py）に任せる。

見ないもの:
  - コード
  - リンクと画面の部品（<Ui> など）の前後（読みやすいように空けてよい。中の文字は見る）
  - そのまま書いたURL（後ろの空白が、URLの終わりになる）
  - 画面にそのまま出ている文（NAMES）
  - 区切りの空白（「10月9日 21:00」の日付と時刻、「S012 灰色の図書館」の卓のIDと名前。後ろが「を開く」のような、よくある助詞なら指摘する）
先頭の設定（frontmatter）は見る（サイトのトップページの文は、全部そこにある）。

使い方: python3 tools/ja_space.py a.md b.md … （[[行の番号, 行], …] を、ファイルごとに並べたJSONを出す）
"""
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "yomiyasu"))
from markdown_visibility import analyze_markdown  # noqa: E402

JA = "[ぁ-んァ-ヶー一-龥々]"
SPACED = re.compile(f"{JA} +[A-Za-z0-9]|[A-Za-z0-9%] +{JA}")
SKIP = re.compile(
    r"`[^`]+`|https?://[^\s<>]+|<[^>]*>"
    r"|日 +\d{1,2}(?=[:時])|(?<![A-Za-z0-9])S\d{3,} (?!を|(?:から|まで|より|[にでとへ])[はもの](?![ぁ-ん])|(?:から|まで|より|[はがのにへとでもや])(?![ぁ-ん]))"
)


# 画面（ほかのサービスのものと、Yokiのもの）に、空白を入れて出ている文。「」で引いたときだけ見逃す。増えたら足す
NAMES = (
    "Git アカウント", "新しい GitHub 接続", "Redirect を追加", "Google API サービス: ユーザーデータに関するポリシー",
    "エラー 400: redirect_uri_mismatch", "エラー 403: access_denied", "キャンセル待ち 1番目",
)
# リンクは、文字だけを残す（前後の空白とは隣り合わせない）
LINK = re.compile(r"!?\[([^\]]*)\]\([^)]*\)")


def spaced(text):
    found = []
    for row in analyze_markdown(text)["lines"]:
        if row["kind"] == "code":
            continue
        # 太字の印は外して見る。見ないものは、日本語でも英数字でもない字に替える（消すと、前後の字が隣り合ってしまう）
        line = LINK.sub(r"◇\1◇", row["raw"].replace("*", ""))
        for name in NAMES:
            line = line.replace(f"「{name}」", "◇")
        if SPACED.search(SKIP.sub("◇", line)):
            found.append([row["line"], row["raw"].strip()])
    return found


if __name__ == "__main__":
    print(json.dumps([spaced(Path(name).read_text(encoding="utf-8")) for name in sys.argv[1:]]))
