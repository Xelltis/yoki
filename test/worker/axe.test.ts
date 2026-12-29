// ユドナリウムAxeとの連携: 運営者が置いたアドレスを確かめ、画面データに載せる。渡すのは画面（test/client/axe.test.ts）
import { env } from 'cloudflare:test';
import { expect, test, vi } from 'vitest';
import { app } from '../../src/worker/app';
import { axeBase, DEV_AXE_URL } from '../../src/worker/lib/axe';
import { ORIGIN, SID, setupGroup } from './helpers';

test('置いたアドレスのパスまでを使い、? と # から後ろは捨てる。httpsだけ（開発サーバーでは、手元のアドレスはhttpも）。読めなければ空', () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  expect(axeBase({ AXE_URL: 'https://example.com/axe/' })).toBe('https://example.com/axe/');
  expect(axeBase({ AXE_URL: 'https://example.com/axe/index.html?room=1#top' })).toBe('https://example.com/axe/index.html');
  expect(axeBase({ AXE_URL: 'https://axe.example' })).toBe('https://axe.example/');
  expect(axeBase({ AXE_URL: 'https://user:pass@axe.example/' })).toBe('https://axe.example/');
  expect(axeBase({ AXE_URL: 'http://localhost:4200' })).toBe('http://localhost:4200/');
  expect(axeBase({ AXE_URL: 'http://127.0.0.1:4201/axe/' })).toBe('http://127.0.0.1:4201/axe/');
  expect(axeBase({ AXE_URL: 'http://axe.example' })).toBe('');
  expect(axeBase({ AXE_URL: 'javascript:alert(1)' })).toBe('');
  expect(axeBase({ AXE_URL: 'axe.example' })).toBe('');
  expect(axeBase({ AXE_URL: '' })).toBe('');
  // 使えない値のことは、ログに1回だけ出す。値は出さない
  expect(warn.mock.calls).toEqual([['AXE_URLを使えません: https:// だけを使えます']]);
});

test('開発サーバーでは、置いていなければ手元のAxeを使う。本番では使わず、手元のhttpのアドレスも断る', () => {
  expect(axeBase({})).toBe(DEV_AXE_URL);
  vi.stubEnv('DEV', false);
  try {
    expect(axeBase({})).toBe('');
    expect(axeBase({ AXE_URL: 'http://localhost:4200/' })).toBe('');
    expect(axeBase({ AXE_URL: 'https://localhost:4200/' })).toBe('https://localhost:4200/');
  } finally {
    vi.unstubAllEnvs();
  }
});

test('画面データに、Axeのアドレスを載せる（置いていなければ空）', async () => {
  const { admin } = await setupGroup();
  const axeUrl = async (AXE_URL: string) => {
    const res = await app.request(
      ORIGIN + '/api/g/grp/getConsoleData',
      { method: 'POST', headers: { Origin: ORIGIN, 'Content-Type': 'application/json', Cookie: SID + '=' + admin }, body: '{}' },
      { ...env, AXE_URL },
    );
    return (await res.json<{ axeUrl: string }>()).axeUrl;
  };
  expect(await axeUrl('https://example.com/axe/')).toBe('https://example.com/axe/');
  expect(await axeUrl('')).toBe('');
});
