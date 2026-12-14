import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { HprofCapture } from '../src/capture/hprof-capture.js';

test('HPROF manifest excludes the disabled rule from single-rule captures', async (t) => {
  const captureDir = await mkdtemp(path.join(tmpdir(), 'perfsight-hprof-'));
  t.after(() => rm(captureDir, { recursive: true, force: true }));
  const capture = new HprofCapture({
    captureDir,
    packageName: 'com.example.app',
    adb: { shell: async () => '', pull: async (_remote, local) => writeFile(local, 'fixture') }
  });
  capture.waitForRemoteHprof = async () => 7;
  const timestamp = Date.now() / 1000;
  const cases = [
    ['struct-disabled', 'watermark-high-confidence', 'watermark'],
    ['struct-high-confidence', 'watermark-disabled', 'struct']
  ];
  for (const [index, [leakStructState, leakWatermarkState, rule]] of cases.entries()) {
    const { manifest } = await capture.capture({
      pids: [100 + index], timestamp, leakStructState, leakWatermarkState
    }, []);
    assert.deepEqual(manifest.leak_rule_types, [rule]);
    assert.equal(manifest.primary_dump_trigger_rule, rule);
  }
});
