-- Discordのダイス（/dice）。dice_system はグループで振るゲームシステム（BCDiceのID。空ならDiceBot）、
-- dice_system_name は画面に出す名前（選んだときに、BCDice-APIのサーバーの一覧から控えたもの）
ALTER TABLE groups ADD COLUMN dice_system TEXT NOT NULL DEFAULT '';
ALTER TABLE groups ADD COLUMN dice_system_name TEXT NOT NULL DEFAULT '';

-- チャンネルごとのゲームシステム。Discordで /dice の「システム」を選んで振ると、そのチャンネル（スレッドも1つのチャンネル）で覚える。
-- 無いチャンネルはグループのもの。channel_name・set_by は画面に出す、選んだときのチャンネルの名前と、選んだメンバーの名前
CREATE TABLE dice_channels (
  group_id TEXT NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  channel_name TEXT NOT NULL DEFAULT '',
  system TEXT NOT NULL,
  system_name TEXT NOT NULL,
  set_by TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (group_id, channel_id)
);
