import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AdbError } from '../adb/adb-client.js';
import { sanitizePackageName, jsonLine } from '../core/format.js';
import { timestampStamp } from '../core/time.js';

const quote = (value) => `'${String(value).replace(/'/g, "'\\''")}'`;

export class HeapGraphCapture {
  constructor({ adb, packageName, captureDir }) {
    this.adb = adb;
    this.packageName = packageName;
    this.captureDir = captureDir;
    this.format = 'perfetto';
  }

  async capture(sample, reasons, dumpType = 'leak') {
    if (this.busy) throw new AdbError('memory capture is already in progress');
    this.busy = true;
    try { return await this.captureOnce(sample, reasons, dumpType); }
    finally { this.busy = false; }
  }

  async captureOnce(sample, reasons, dumpType) {
    const pid = sample.pids[0];
    if (!pid) throw new AdbError('no pid available for heap graph capture');
    const stamp = timestampStamp(sample.timestamp);
    const stem = `${sanitizePackageName(this.packageName)}_${stamp}_pid${pid}`;
    const dir = path.join(this.captureDir, sanitizePackageName(this.packageName), `${stamp}_pid${pid}`);
    const tracePath = path.join(dir, `${stem}.pftrace`);
    const manifestPath = path.join(dir, `${stem}.json`);
    const remote = `/data/misc/perfetto-traces/${stem}_${process.pid}.pftrace`;
    const sdk = Number(await this.adb.getProp('ro.build.version.sdk'));
    if (sdk < 30) throw new AdbError('Perfetto Heap Graph requires Android 11 or later');
    const timing = sdk >= 31 ? 'duration_ms: 1000\ndata_source_stop_timeout_ms: 100000' : 'duration_ms: 20000';
    const config = `buffers { size_kb: 262144 fill_policy: DISCARD }\ndata_sources { config { name: "android.java_hprof" java_hprof_config { pid: ${pid} } } }\n${timing}\n`;
    const encoded = Buffer.from(config).toString('base64');
    await mkdir(dir, { recursive: true });
    try {
      await this.adb.shell(`echo ${quote(encoded)} | base64 -d | perfetto --txt -c - -o ${quote(remote)}`);
      await this.adb.pull(remote, tracePath);
      const size = (await stat(tracePath)).size;
      if (!size) throw new AdbError('Perfetto produced an empty heap graph trace');
      const validation = validateHeapGraph(await readFile(tracePath), pid);
      const manifest = {
        package: this.packageName, pid, timestamp: sample.timestampIso, dump_type: dumpType,
        capture_format: 'perfetto', reasons, leak_struct_state: sample.leakStructState,
        leak_watermark_state: sample.leakWatermarkState, java_heap_mb: sample.javaHeapMb,
        native_heap_mb: sample.nativeHeapMb, total_pss_mb: sample.pssMb,
        activities: sample.activities, view_root_impl: sample.viewRootImpl, activity_gap: sample.activityGap,
        local_capture_path: tracePath, size_bytes: size, validation
      };
      await writeFile(manifestPath, jsonLine(manifest), 'utf8');
      return { capturePath: tracePath, format: 'perfetto', manifestPath, manifest };
    } finally {
      await this.adb.shell(`rm -f ${quote(remote)}`, { check: false }).catch(() => {});
    }
  }
}

// Inspect packet framing and HeapGraph chunk indexes without decoding object contents.
export function validateHeapGraph(buffer, expectedPid) {
  let chunks = 0;
  let objects = 0;
  let nextIndex = 0;
  let complete = false;
  for (const packet of fields(buffer)) {
    if (packet.id !== 1 || packet.wire !== 2) continue;
    for (const field of fields(packet.data)) {
      if (field.id !== 56 || field.wire !== 2) continue;
      let pid = null;
      let index = 0;
      let continued = false;
      let objectCount = 0;
      for (const graph of fields(field.data)) {
        if (graph.id === 1 && graph.wire === 0) pid = graph.value;
        if (graph.id === 2 && graph.wire === 2) objectCount += 1;
        if (graph.id === 5 && graph.wire === 0) continued = Boolean(graph.value);
        if (graph.id === 6 && graph.wire === 0) index = graph.value;
      }
      if (pid !== expectedPid) continue;
      if (complete && index === 0) { nextIndex = 0; complete = false; }
      if (complete || index !== nextIndex) throw new AdbError(`Heap Graph is incomplete: expected chunk ${nextIndex}, got ${index}`);
      nextIndex += 1;
      chunks += 1;
      objects += objectCount;
      complete = !continued;
    }
  }
  if (!chunks || !objects || !complete) throw new AdbError('Heap Graph is missing or incomplete; check app profileability and device support');
  return { graph_chunks: chunks, object_count: objects, chunk_sequence_complete: true, trace_data_loss_checked: false };
}

function* fields(buffer) {
  let offset = 0;
  function varint() {
    let result = 0;
    let scale = 1;
    for (let i = 0; i < 10; i += 1) {
      if (offset >= buffer.length) throw new AdbError('truncated Perfetto trace');
      const byte = buffer[offset++];
      result += (byte & 127) * scale;
      if (!(byte & 128)) return result;
      scale *= 128;
    }
    throw new AdbError('invalid Perfetto trace varint');
  }
  while (offset < buffer.length) {
    const tag = varint();
    const id = Math.floor(tag / 8);
    const wire = tag % 8;
    if (!id) throw new AdbError('invalid Perfetto trace field');
    if (wire === 0) yield { id, wire, value: varint() };
    else if (wire === 2) {
      const length = varint();
      if (length > buffer.length - offset) throw new AdbError('truncated Perfetto trace field');
      const data = buffer.subarray(offset, offset + length);
      offset += length;
      yield { id, wire, data };
    } else if (wire === 1 || wire === 5) {
      offset += wire === 1 ? 8 : 4;
      if (offset > buffer.length) throw new AdbError('truncated Perfetto trace field');
    } else throw new AdbError('unsupported Perfetto trace field');
  }
}
