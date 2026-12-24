import { EventEmitter } from 'node:events';
import type { Pool } from 'pg';
import { afterEach, expect, it, vi } from 'vitest';
import { ObjectStore } from '../../../cloud/src/objects.js';
import { AtlasWorker, type ClaimedJob } from '../../../cloud/src/worker/runner.js';

const job: ClaimedJob = { id: 'first', owner_id: 'owner', version_id: 'input', lease_token: 'lease', attempts: 1 };

function fixture() {
  vi.useFakeTimers();
  const leader = Object.assign(new EventEmitter(), {
    query: async () => ({ rows: [{ acquired: true }] }), release: vi.fn(),
  });
  const pool = { connect: async () => leader } as unknown as Pool;
  const worker = new AtlasWorker(pool, new ObjectStore('unused'));
  const claim = vi.spyOn(worker, 'claim').mockResolvedValue(undefined);
  const perform = vi.spyOn(worker, 'perform').mockResolvedValue(undefined);
  const cleanup = vi.spyOn(worker, 'cleanupPending').mockResolvedValue(0);
  vi.spyOn(worker, 'cleanupOrphans').mockResolvedValue(0);
  return { worker, leader, claim, perform, cleanup };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { wait, open };
}

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('drains queued jobs without an idle delay, waiting for both work and cleanup before claiming again', async () => {
  const { worker, claim, perform, cleanup } = fixture();
  const work = gate(), retirement = gate();
  claim.mockResolvedValueOnce(job).mockResolvedValueOnce({ ...job, id: 'second' });
  perform.mockReturnValueOnce(work.wait);
  cleanup.mockImplementationOnce(async () => { await retirement.wait; return 1; });
  await worker.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(perform).toHaveBeenCalledWith(job);
  await vi.advanceTimersByTimeAsync(2000);
  expect(claim).toHaveBeenCalledTimes(1);
  expect(cleanup).not.toHaveBeenCalled();
  work.open();
  await vi.advanceTimersByTimeAsync(2000);
  expect(cleanup).toHaveBeenCalledTimes(1);
  expect(claim).toHaveBeenCalledTimes(1);
  retirement.open();
  // Allow nested zero-delay timers to advance one virtual millisecond each.
  await vi.advanceTimersByTimeAsync(2);
  expect(perform.mock.calls.map(([item]) => item.id)).toEqual(['first', 'second']);
  expect(claim).toHaveBeenCalledTimes(3);
  expect(cleanup).toHaveBeenCalledTimes(3);
  await worker.stop();
});

it.each(['idle', 'claim failure', 'cleanup failure'])('waits a second after %s and cancels the next poll on stop', async state => {
  const { worker, claim, cleanup } = fixture();
  if (state === 'claim failure') claim.mockRejectedValueOnce(new Error('claim failed'));
  if (state === 'cleanup failure') {
    claim.mockResolvedValueOnce(job);
    cleanup.mockRejectedValueOnce(new Error('cleanup failed'));
  }
  await worker.start();
  await vi.advanceTimersByTimeAsync(999);
  expect(claim).toHaveBeenCalledTimes(1);
  expect(worker.diagnostics.lastError).toBe(state === 'idle' ? null : 'worker-operation-failed');
  await vi.advanceTimersByTimeAsync(1);
  expect(claim).toHaveBeenCalledTimes(2);
  await worker.stop();
  await vi.advanceTimersByTimeAsync(2000);
  expect(claim).toHaveBeenCalledTimes(2);
});

it('wakes an idle worker once on a burst of notifications, only while leading', async () => {
  const { worker, claim } = fixture();
  worker.notifyQueued();
  await vi.advanceTimersByTimeAsync(5);
  expect(claim).not.toHaveBeenCalled();
  await worker.start();
  await vi.advanceTimersByTimeAsync(10);
  worker.notifyQueued();
  worker.notifyQueued();
  await vi.advanceTimersByTimeAsync(5);
  expect(claim).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(990);
  expect(claim).toHaveBeenCalledTimes(2);
  await worker.stop();
  worker.notifyQueued();
  await vi.advanceTimersByTimeAsync(2000);
  expect(claim).toHaveBeenCalledTimes(2);
});

it('remembers a submission during empty-queue cleanup without overlapping polls', async () => {
  const { worker, claim, cleanup, perform } = fixture();
  const retirement = gate();
  cleanup.mockImplementationOnce(async () => { await retirement.wait; return 0; });
  await worker.start();
  await vi.advanceTimersByTimeAsync(1);
  claim.mockResolvedValueOnce(job);
  worker.notifyQueued();
  await vi.advanceTimersByTimeAsync(2000);
  expect(claim).toHaveBeenCalledTimes(1);
  retirement.open();
  await vi.advanceTimersByTimeAsync(5);
  expect(perform).toHaveBeenCalledWith(job);
  expect(claim).toHaveBeenCalledTimes(3);
  await worker.stop();
});

it('does not let submissions bypass the backoff after a failed poll', async () => {
  const { worker, claim } = fixture();
  claim.mockRejectedValueOnce(new Error('claim failed'));
  await worker.start();
  await vi.advanceTimersByTimeAsync(1);
  worker.notifyQueued();
  await vi.advanceTimersByTimeAsync(998);
  expect(claim).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(claim).toHaveBeenCalledTimes(2);
  await worker.stop();
});

it('keeps leadership until pending work settles and never wakes a stopped worker', async () => {
  const { worker, leader, claim, perform } = fixture();
  const work = gate();
  claim.mockResolvedValueOnce(job);
  perform.mockReturnValueOnce(work.wait);
  await worker.start();
  await vi.advanceTimersByTimeAsync(0);
  expect(perform).toHaveBeenCalledTimes(1);
  const stopping = worker.stop();
  await vi.advanceTimersByTimeAsync(1000);
  expect(leader.release).not.toHaveBeenCalled();
  work.open();
  await stopping;
  expect(leader.release).toHaveBeenCalledWith(false);
  await vi.advanceTimersByTimeAsync(2000);
  expect(claim).toHaveBeenCalledTimes(1);
});
