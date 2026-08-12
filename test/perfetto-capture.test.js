import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAppResponsivenessConfig, buildPerfettoSessionPaths } from '../src/capture/perfetto-capture.js';

test('Perfetto cold-start config captures global Android tracing categories', () => {
  const config = buildAppResponsivenessConfig({ packageName: 'com.example.app', androidSdk: 36 });
  assert.doesNotMatch(config, /atrace_apps:/);
  assert.match(config, /sched\/sched_switch/);
  assert.match(config, /power\/cpu_frequency/);
  for (const category of ['sched', 'freq', 'idle', 'am', 'wm', 'gfx', 'view', 'binder_driver', 'hal', 'dalvik', 'camera', 'input', 'res', 'memory']) {
    assert.match(config, new RegExp(`atrace_categories: "${category}"`));
  }
  assert.match(config, /proc_stats_poll_ms: 1000/);
  assert.match(config, /write_into_file: true/);
  assert.match(config, /max_file_size_bytes: 268435456/);
  assert.match(config, /android\.surfaceflinger\.frametimeline/);
});

test('Perfetto config remains useful on Android versions without FrameTimeline', () => {
  const config = buildAppResponsivenessConfig({ packageName: 'com.example.app', androidSdk: 30 });
  assert.match(config, /linux\.process_stats/);
  assert.doesNotMatch(config, /android\.surfaceflinger\.frametimeline/);
});

test('Perfetto trace paths support starting before the app process exists', () => {
  const paths = buildPerfettoSessionPaths({
    outputDir: '/tmp/perfsight',
    packageName: 'com.example.app',
    timestamp: 1780649895,
    pid: null
  });
  assert.match(paths.sessionDir, /perfetto\/com_example_app\/\d{8}_\d{6}_pending$/);
  assert.match(paths.tracePath, /com_example_app_\d{8}_\d{6}_pending\.perfetto-trace$/);
  assert.match(paths.remoteTrace, /com_example_app_\d{8}_\d{6}_pending\.perfetto-trace$/);
});
