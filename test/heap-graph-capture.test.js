import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHeapGraph } from '../src/capture/heap-graph-capture.js';
import { parseArgs } from '../src/cli/args.js';
import { renderLivePage } from '../src/web/templates.js';

function v(n) {
  const bytes = [];
  do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 128; bytes.push(b); } while (n);
  return Buffer.from(bytes);
}
function number(id, value) { return Buffer.concat([v(id * 8), v(value)]); }
function message(id, value) { return Buffer.concat([v(id * 8 + 2), v(value.length), value]); }
function chunk(pid, index, continued, object = true) {
  return message(1, message(56, Buffer.concat([
    number(1, pid), number(6, index), number(5, continued ? 1 : 0),
    ...(object ? [message(2, number(1, 123))] : [])
  ])));
}

test('heap graph validates target objects and consecutive complete chunks', () => {
  const data = Buffer.concat([chunk(42, 0, true), chunk(42, 1, false)]);
  assert.deepEqual(validateHeapGraph(data, 42), { graph_chunks: 2, object_count: 2, chunk_sequence_complete: true, trace_data_loss_checked: false });
  assert.throws(() => validateHeapGraph(data, 43), /missing or incomplete/);
  assert.throws(() => validateHeapGraph(chunk(42, 1, false), 42), /expected chunk/);
  assert.throws(() => validateHeapGraph(chunk(42, 0, true), 42), /missing or incomplete/);
  assert.throws(() => validateHeapGraph(chunk(42, 0, false, false), 42), /missing or incomplete/);
  assert.throws(() => validateHeapGraph(data.subarray(0, data.length - 1), 42), /truncated/);
});

test('heap capture format defaults to perfetto and supports hprof', () => {
  assert.equal(parseArgs(['text', 'com.example.app']).options['heap-format'], 'perfetto');
  assert.equal(parseArgs(['text', 'com.example.app', '--heap-format', 'hprof']).options['heap-format'], 'hprof');
});

test('heap graph history binds the Perfetto open action', () => {
  const page = renderLivePage();
  assert.match(page, /getElementById\('dumpHistoryList'\)\.addEventListener\('click', handlePerfettoOpen\)/);
  assert.match(page, /Open in Perfetto/);
});
