import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RECONNECT_SEND_INTERVAL_MS } from '../config';
import {
  createMemoryOutboxStorage,
  OutboxController,
  type OutboxItem,
} from './outbox';

describe('Task 6: Offline Outbox (messages, approvals, settings, 1/sec pacing)', () => {
  it('queues messages, approvals, and settings with clientIds and flushes at most 1 per RECONNECT_SEND_INTERVAL_MS', async () => {
    let clockMs = 10_000;
    const sleeps: number[] = [];
    const sentOrder: string[] = [];

    const controller = new OutboxController({
      storage: createMemoryOutboxStorage(),
      intervalMs: RECONNECT_SEND_INTERVAL_MS,
      nowFn: () => clockMs,
      sleepFn: async (ms) => {
        sleeps.push(ms);
        clockMs += ms;
      },
      isOnlineFn: () => true,
    });

    await controller.enqueueMessage({
      chatId: 'chat_1',
      request: {
        clientId: 'cid_m1',
        blocks: [{ type: 'text', text: 'Queued message' }],
      },
    });
    await controller.enqueueApproval(
      { approvalId: 'apr_1', decision: 'approved' },
      'cid_a1'
    );
    await controller.enqueueSetting(
      { kind: 'privacy', patch: { readReceipts: false } },
      'cid_s1'
    );

    const beforeFlush = await controller.list();
    assert.equal(beforeFlush.length, 3);
    assert.deepEqual(
      beforeFlush.map((i) => i.clientId),
      ['cid_m1', 'cid_a1', 'cid_s1']
    );

    const res = await controller.flush(async (item: OutboxItem) => {
      sentOrder.push(item.clientId);
      return { status: 'sent' };
    });

    assert.deepEqual(res.sent, ['cid_m1', 'cid_a1', 'cid_s1']);
    assert.equal(res.remaining, 0);
    assert.deepEqual(sentOrder, ['cid_m1', 'cid_a1', 'cid_s1']);
    // Second and third items each waited the full 1000ms reconnect pacing interval
    assert.deepEqual(sleeps, [RECONNECT_SEND_INTERVAL_MS, RECONNECT_SEND_INTERVAL_MS]);
  });

  it('does not flush while offline and preserves queued items until reconnect', async () => {
    let online = false;
    const controller = new OutboxController({
      storage: createMemoryOutboxStorage(),
      intervalMs: 1000,
      isOnlineFn: () => online,
      sleepFn: async () => {},
    });

    await controller.enqueueMessage({
      chatId: 'chat_1',
      request: {
        clientId: 'cid_offline_1',
        blocks: [{ type: 'text', text: 'Wait for wifi' }],
      },
    });

    const whileOffline = await controller.flush(async () => ({ status: 'sent' }));
    assert.equal(whileOffline.sent.length, 0);
    assert.equal(whileOffline.remaining, 1);

    online = true;
    const afterOnline = await controller.flush(async () => ({ status: 'sent' }));
    assert.deepEqual(afterOnline.sent, ['cid_offline_1']);
    assert.equal(afterOnline.remaining, 0);
  });

  it('re-queues items on retry result and drops items on permanent drop result', async () => {
    const controller = new OutboxController({
      storage: createMemoryOutboxStorage(),
      intervalMs: 0,
      sleepFn: async () => {},
      isOnlineFn: () => true,
    });

    await controller.enqueueMessage({
      chatId: 'chat_1',
      request: { clientId: 'cid_drop', blocks: [{ type: 'text', text: 'Invalid' }] },
    });
    await controller.enqueueMessage({
      chatId: 'chat_1',
      request: { clientId: 'cid_retry', blocks: [{ type: 'text', text: 'Retry me' }] },
    });

    const res = await controller.flush(async (item) => {
      if (item.clientId === 'cid_drop') return { status: 'drop', reason: 'validation_error' };
      return { status: 'retry', reason: 'rate_limited' };
    });

    assert.deepEqual(res.dropped, ['cid_drop']);
    assert.equal(res.sent.length, 0);
    assert.equal(res.remaining, 1);
    const remaining = await controller.list();
    assert.equal(remaining[0].clientId, 'cid_retry');
    assert.equal(remaining[0].status, 'queued');
    assert.equal(remaining[0].attempts, 1);
  });
});
