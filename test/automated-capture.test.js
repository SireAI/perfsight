import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAutomatedCapture, waitForCaptureDuration } from '../src/app/run.js';

test('resolveAutomatedCapture accepts text automation with a shared duration', () => {
  assert.deepEqual(resolveAutomatedCapture({ mode: 'text', capture: 'trace', duration: 15 }), {
    kind: 'trace',
    durationSec: 15
  });
  assert.deepEqual(resolveAutomatedCapture({ mode: 'text', capture: 'memory', duration: 30 }), {
    kind: 'memory',
    durationSec: 30
  });
});

test('resolveAutomatedCapture rejects unsupported or conflicting automation', () => {
  assert.throws(
    () => resolveAutomatedCapture({ mode: 'web', capture: 'trace', duration: 15 }),
    /available in text mode/
  );
  assert.throws(
    () => resolveAutomatedCapture({ mode: 'text', capture: 'cpu', duration: 0 }),
    /duration must be greater than 0/
  );
  assert.throws(
    () => resolveAutomatedCapture({ mode: 'text', capture: 'memory', duration: 30, 'enable-leak-capture': true }),
    /cannot be combined/
  );
});

test('waitForCaptureDuration exits promptly when shutdown is requested', async () => {
  const stop = { stopped: false };
  setTimeout(() => { stop.stopped = true; }, 10);
  const startedAt = Date.now();
  const completed = await waitForCaptureDuration(30, stop);
  assert.equal(completed, false);
  assert.ok(Date.now() - startedAt < 500);
});
