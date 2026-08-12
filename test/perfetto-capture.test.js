import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAppResponsivenessConfig, buildPerfettoSessionPaths } from '../src/capture/perfetto-capture.js';

test('Perfetto app responsiveness config scopes atrace to the target package', () => {
  const config = buildAppResponsivenessConfig({ packageName: 'com.example.app', androidSdk: 36 });
  assert.match(config, /atrace_apps: "com\.example\.app"/);
  assert.match(config, /sched\/sched_switch/);
  assert.match(config, /power\/cpu_frequency/);
  assert.match(config, /atrace_categories: "view"/);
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
