import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Page, CDPSession } from 'playwright-core';
import { LiveSession } from './liveSession.js';

function makeSession() {
  const page = new EventEmitter() as EventEmitter & { content?: () => Promise<string>; close?: () => Promise<void> };
  const cdp = new EventEmitter();
  const errors: string[] = [];
  const session = new LiveSession('100', page as unknown as Page, cdp as unknown as CDPSession, {
    onMessage: () => {},
    onError: (err) => errors.push(err.message),
  });
  return { page, cdp, session, errors };
}

test('采集页面崩溃后会话立即关闭并上报错误', async () => {
  const { page, cdp, session, errors } = makeSession();
  page.emit('crash');
  assert.equal(session.status, 'closed');
  assert.equal(session.ended, false);
  assert.match(errors[0] ?? '', /采集页面崩溃/);

  // 崩溃后迟到的推送帧不能把状态翻回 live，close / crash 事件也不能重复上报
  const pushFrame = Buffer.from([0x3a, 0x03, 0x6d, 0x73, 0x67]).toString('base64');
  cdp.emit('Network.webSocketFrameReceived', { requestId: '1', response: { payloadData: pushFrame } });
  page.emit('close');
  page.emit('crash');
  assert.equal(session.status, 'closed');
  assert.equal(errors.length, 1);
  await session.stop();
});

test('已结束的直播间标记为终态，不触发自动重连', async () => {
  const { page, session } = makeSession();
  page.content = async () => '"roomStore":{"roomInfo":{"room":{"id_str":"1","status":4}}}';
  page.close = async () => {};
  const ok = await session.waitForLive(100);
  assert.equal(ok, false);
  assert.equal(session.status, 'closed');
  assert.equal(session.ended, true);
});

test('主动 stop 不会上报为崩溃', async () => {
  const { page, session, errors } = makeSession();
  page.close = async () => {};
  await session.stop();
  page.emit('crash');
  assert.equal(errors.length, 0);
  assert.equal(session.status, 'closed');
});
