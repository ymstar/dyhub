/**
 * 非域 Windows 上，全新 Chrome profile 的第一次启动会用空口令试一次交互式登录
 * （事件 4625），消耗账户锁定额度。复用同一 profile 目录即可避免。
 * 见 https://github.com/ymstar/dyhub/issues/17
 *
 * 这里不断言 Windows 安全日志（本机不是 Windows），只断言采集内核能让 Chrome
 * 把 profile 写进稳定目录，并且 close() 之后目录还在——换回临时目录就会失败。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserManager, findChrome } from './browser.js';

const chrome = process.env.DYHUB_CHROME || findChrome();

test(
  '关闭并再次启动后仍使用同一 Chrome profile 目录',
  { skip: chrome ? false : '未找到 Chrome', timeout: 90_000 },
  async () => {
    const root = mkdtempSync(join(tmpdir(), 'dyhub-browser-'));
    const prev = process.cwd();
    process.chdir(root);
    const managers: BrowserManager[] = [];
    try {
      const localState = join(root, 'data', 'browser-profile', 'Local State');

      const first = new BrowserManager({ executablePath: chrome, headless: true });
      managers.push(first);
      await first.init();
      assert.ok(existsSync(localState), '第一次启动应把 profile 写到 data/browser-profile');
      await first.close();
      assert.ok(existsSync(localState), '关闭浏览器不得删掉 profile，否则下次启动又是全新目录');

      const second = new BrowserManager({ executablePath: chrome, headless: true });
      managers.push(second);
      await second.init();
      assert.ok(existsSync(localState), '再次启动必须复用同一 profile，而不是另建临时目录');
      await second.close();
    } finally {
      for (const mgr of managers) {
        try {
          await mgr.close();
        } catch {
          /* 已关闭 */
        }
      }
      process.chdir(prev);
      rmSync(root, { recursive: true, force: true });
    }
  },
);
