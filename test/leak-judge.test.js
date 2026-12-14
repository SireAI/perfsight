import test from 'node:test';
import assert from 'node:assert/strict';
import { LeakJudge } from '../src/leak/leak-judge.js';

function makeConfig() {
  return {
    enabled: true,
    warmupSec: 0,
    dumpThresholdMb: 256,
    javaHeapMaxMb: 100,
    javaHeapWatchRatio: 0.7,
    javaHeapDumpRatio: 0.8,
    structGapSuspect: 2,
    structGapHigh: 3,
    structSuspectHits: 2,
    structHighHits: 6,
    structHighGapHits: 3,
    structRecoverHits: 3,
    cooldownSec: 900,
    maxDumpsPerPid: 2,
    maxDumpsPerSession: 3,
    dumpDir: 'captures'
  };
}

function makeSample({ timestamp = Date.now() / 1000, javaHeapMb = 0, pssMb = 0, gap = 0 } = {}) {
  return {
    timestamp,
    status: 'running',
    pids: [123],
    javaHeapMb,
    pssMb,
    activityGap: gap
  };
}

test('watermark high confidence requests dump without trend windows', () => {
  const judge = new LeakJudge(makeConfig());
  assert.equal(judge.evaluate(makeSample({ javaHeapMb: 69, pssMb: 120 })).watermarkState, 'watermark-normal');

  const suspected = judge.evaluate(makeSample({ javaHeapMb: 70, pssMb: 120 }));
  assert.equal(suspected.watermarkState, 'watermark-suspected');
  assert.equal(suspected.dumpRequested, false);

  const high = judge.evaluate(makeSample({ javaHeapMb: 80, pssMb: 120 }));
  assert.equal(high.watermarkState, 'watermark-high-confidence');
  assert.equal(high.dumpRequested, true);
});

test('structure high confidence requires total pss threshold to dump', () => {
  const judge = new LeakJudge(makeConfig());
  let decision = null;
  for (let i = 0; i < 6; i += 1) {
    decision = judge.evaluate(makeSample({ timestamp: Date.now() / 1000 + i, javaHeapMb: 20, pssMb: 200, gap: 2 }));
  }
  assert.equal(decision.structState, 'struct-high-confidence');
  assert.equal(decision.dumpRequested, false);

  const pssHigh = judge.evaluate(makeSample({ timestamp: Date.now() / 1000 + 7, javaHeapMb: 20, pssMb: 256, gap: 2 }));
  assert.equal(pssHigh.dumpRequested, true);
});

test('structure streak counts new meminfo refreshes, not cached samples', () => {
  const judge = new LeakJudge(makeConfig());
  const sample = { ...makeSample({ gap: 2, pssMb: 300 }), meminfoRefreshId: 1, meminfoRefreshed: true };
  for (let i = 0; i < 20; i += 1) {
    const result = judge.evaluate(sample);
    assert.equal(result.structState, 'struct-normal');
    assert.equal(result.dumpRequested, false);
  }
  let result = judge.evaluate({ ...sample, meminfoRefreshId: 2 });
  assert.equal(result.structState, 'struct-suspected');
  for (let id = 3; id <= 6; id += 1) result = judge.evaluate({ ...sample, meminfoRefreshId: id });
  assert.equal(result.structState, 'struct-high-confidence');
  assert.equal(result.dumpRequested, true);
  const cached = judge.evaluate({ ...sample, meminfoRefreshId: 6 });
  assert.equal(cached.structState, 'struct-high-confidence');
  assert.ok(cached.reasons.includes('struct-high-confidence'));
});

test('high gaps and recovery streaks count only refreshed meminfo', () => {
  const judge = new LeakJudge(makeConfig());
  const sample = { ...makeSample({ gap: 3, pssMb: 300 }), meminfoRefreshId: 1 };
  judge.evaluate(sample);
  judge.evaluate({ ...sample, meminfoRefreshId: 2 });
  const high = judge.evaluate({ ...sample, meminfoRefreshId: 3 });
  assert.equal(high.structState, 'struct-high-confidence');
  for (let i = 0; i < 10; i += 1) judge.evaluate({ ...sample, gap: 0, activityGap: 0, meminfoRefreshId: 4 });
  assert.equal(judge.structRecoverStreak, 1);
  judge.evaluate({ ...sample, activityGap: 0, meminfoRefreshId: 5 });
  judge.evaluate({ ...sample, activityGap: 0, meminfoRefreshId: 6 });
  assert.equal(judge.structSuspectStreak, 0);
});

test('cached high-risk meminfo cannot request another dump', () => {
  const judge = new LeakJudge(makeConfig());
  const fresh = { ...makeSample({ javaHeapMb: 80, pssMb: 300 }), meminfoRefreshId: 1, meminfoRefreshed: true };
  assert.equal(judge.evaluate(fresh).dumpRequested, true);
  judge.markDumped(fresh);
  const cached = judge.evaluate({ ...fresh, timestamp: fresh.timestamp + 901 });
  assert.equal(cached.leakStatus, 'leak-suspected');
  assert.equal(cached.dumpRequested, false);
  const failedRefresh = judge.evaluate({ ...fresh, timestamp: fresh.timestamp + 902, meminfoRefreshId: 1, meminfoRefreshed: false });
  assert.equal(failedRefresh.dumpRequested, false);
});
