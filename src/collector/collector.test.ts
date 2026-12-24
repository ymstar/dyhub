import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CollectorOptions, SessionLike } from './collector.js';

type CollectorCtor = (typeof import('./collector.js'))['Collector'];

const root = mkdtempSync(join(tmpdir(), 'dyhub-collector-'));
const originalCwd = process.cwd();
let Collector: CollectorCtor;
let accountId: string;

class FakeSession implements SessionLike {
  readonly roomId: string;
  readonly startedAt = Date.now();
  status = 'connecting';
  ended = false;
  frames = 0;
  stopCount = 0;
  constructor(roomId: string) {
    this.roomId = roomId;
  }
  stats() {
    return { wsCount: this.status === 'live' ? 1 : 0, frameCount: this.frames, msgCount: 0 };
  }
  async stop() {
    this.stopCount++;
    this.status = 'closed';
  }
  async waitForLive() {
    this.status = 'live';
    return true;
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) throw new Error('waitFor timeout');
    await sleep(5);
  }
}

before(async () => {
  // accountStore 在模块加载时按 cwd 决定 data 目录，先切到临时目录再动态导入
  process.chdir(root);
  const accountStore = await import('./accountStore.js');
  ({ Collector } = await import('./collector.js'));
  accountId = accountStore.createAccount('默认').id;
});

after(() => {
  process.chdir(originalCwd);
  rmSync(root, { recursive: true, force: true });
});

function makeCollector(sessions: FakeSession[], overrides: Partial<CollectorOptions> = {}) {
  return new Collector({
    createSession: (roomId) => {
      const session = new FakeSession(roomId);
      sessions.push(session);
      return session;
    },
    onMessage: () => {},
    pollIntervalMs: 5,
    reconnectDelayMs: 5,
    staleFrameTimeoutMs: 0,
    ...overrides,
  });
}

test('live 会话意外关闭后自动重连', { timeout: 10_000 }, async () => {
  const sessions: FakeSession[] = [];
  const collector = makeCollector(sessions);
  try {
    await collector.connect('100', { accountId });
    await waitFor(() => sessions.length === 1 && sessions[0].status === 'live');
    await sleep(20); // 等轮询把会话登记为 live

    sessions[0].status = 'closed';
    await waitFor(() => sessions.length === 2);
    assert.equal(sessions[0].stopCount > 0, true);
    assert.equal(sessions[1].roomId, '100');
    await waitFor(() => sessions[1].status === 'live');
  } finally {
    await collector.disconnectAll();
  }
});

test('live 会话长时间没有新帧会被判假死并重连', { timeout: 10_000 }, async () => {
  const sessions: FakeSession[] = [];
  const collector = makeCollector(sessions, { staleFrameTimeoutMs: 50 });
  try {
    await collector.connect('101', { accountId });
    await waitFor(() => sessions.length === 1 && sessions[0].status === 'live');
    await waitFor(() => sessions.length === 2);
    assert.equal(sessions[0].stopCount > 0, true);
    assert.equal(sessions[1].roomId, '101');
  } finally {
    await collector.disconnectAll();
  }
});

test('手动断开会取消排队中的自动重连', { timeout: 10_000 }, async () => {
  const sessions: FakeSession[] = [];
  const collector = makeCollector(sessions, { reconnectDelayMs: 120 });
  try {
    await collector.connect('102', { accountId });
    await waitFor(() => sessions.length === 1 && sessions[0].status === 'live');
    await sleep(20);
    sessions[0].status = 'closed';
    await sleep(20); // 等轮询安排重连
    await collector.disconnect('102');
    await sleep(180);
    assert.equal(sessions.length, 1);
  } finally {
    await collector.disconnectAll();
  }
});

test('已结束的会话不自动重连', { timeout: 10_000 }, async () => {
  const sessions: FakeSession[] = [];
  const collector = makeCollector(sessions);
  try {
    await collector.connect('103', { accountId });
    await waitFor(() => sessions.length === 1 && sessions[0].status === 'live');
    await sleep(20);
    sessions[0].ended = true;
    sessions[0].status = 'closed';
    await sleep(50);
    assert.equal(sessions.length, 1);
  } finally {
    await collector.disconnectAll();
  }
});
