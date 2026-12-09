-- ダイス（/dice）は、Yokiの中のBCDiceで振るようにした。外のBCDice-APIのサーバーのURLと、そのゲームシステムの一覧の控えは使わないので消す
DELETE FROM meta WHERE key IN ('bcdice_url', 'bcdice_systems');
