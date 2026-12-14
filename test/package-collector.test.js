import test from 'node:test';
import assert from 'node:assert/strict';
import { PackageCollector } from '../src/sampling/package-collector.js';

test('meminfo refresh ID advances only on a successful new read', async () => {
  let calls = 0;
  let valid = true;
  const adb = { async shell() { calls += 1; return valid ? 'TOTAL PSS: 1234\n' : 'unavailable'; } };
  const collector = new PackageCollector({ adb, packageName: 'com.example.app', pssIntervalSec: 100 });
  const first = await collector.maybeRefreshPss(false);
  const cached = await collector.maybeRefreshPss(false);
  assert.equal(first.refreshId, 1);
  assert.equal(first.refreshed, true);
  assert.equal(cached.refreshId, 1);
  assert.equal(cached.refreshed, false);
  assert.equal(calls, 1);
  valid = false;
  const failed = await collector.maybeRefreshPss(true);
  assert.equal(failed.refreshed, false);
  assert.equal(failed.refreshId, 1);
  valid = true;
  const next = await collector.maybeRefreshPss(true);
  assert.equal(next.refreshId, 2);
});
