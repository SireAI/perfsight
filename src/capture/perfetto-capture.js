import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { AdbError } from '../adb/adb-client.js';
import { sanitizePackageName } from '../core/format.js';
import { isoFromSeconds, nowSeconds, sleep, timestampStamp } from '../core/time.js';

const LEASE_TTL_SEC = 8;
const MAX_RECORDING_SEC = 600;

export function buildAppResponsivenessConfig({ packageName, androidSdk = 0 }) {
  const frameTimeline = Number(androidSdk) >= 31
    ? '\ndata_sources {\n  config { name: "android.surfaceflinger.frametimeline" target_buffer: 1 }\n}\n'
    : '';
  return `duration_ms: ${MAX_RECORDING_SEC * 1000}
write_into_file: true
file_write_period_ms: 5000
max_file_size_bytes: 268435456

buffers { size_kb: 32768 fill_policy: RING_BUFFER }
buffers { size_kb: 4096 fill_policy: RING_BUFFER }

data_sources {
  config {
    name: "linux.ftrace"
    target_buffer: 0
    ftrace_config {
      ftrace_events: "sched/sched_switch"
      ftrace_events: "sched/sched_waking"
      ftrace_events: "sched/sched_wakeup"
      ftrace_events: "power/cpu_frequency"
      ftrace_events: "power/cpu_idle"
      atrace_categories: "sched"
      atrace_categories: "freq"
      atrace_categories: "idle"
      atrace_categories: "am"
      atrace_categories: "wm"
      atrace_categories: "view"
      atrace_categories: "gfx"
      atrace_categories: "binder_driver"
      atrace_categories: "hal"
      atrace_categories: "dalvik"
      atrace_categories: "camera"
      atrace_categories: "input"
      atrace_categories: "res"
      atrace_categories: "memory"
    }
  }
}

data_sources {
  config {
    name: "linux.process_stats"
    target_buffer: 1
    process_stats_config {
      scan_all_processes_on_start: true
      proc_stats_poll_ms: 1000
    }
  }
}
${frameTimeline}`;
}

export function buildPerfettoSessionPaths({ outputDir, packageName, timestamp = nowSeconds(), pid = null }) {
  const stamp = timestampStamp(timestamp);
  const packageStem = sanitizePackageName(packageName);
  const processLabel = pid ? `pid${pid}` : 'pending';
  const fileStem = `${packageStem}_${stamp}_${processLabel}`;
  const sessionDir = path.join(outputDir, 'perfetto', packageStem, `${stamp}_${processLabel}`);
  const remoteRoot = '/data/misc/perfetto-traces';
  return {
    fileStem,
    sessionDir,
    tracePath: path.join(sessionDir, `${fileStem}.perfetto-trace`),
    configPath: path.join(sessionDir, 'config.pbtxt'),
    manifestPath: path.join(sessionDir, 'manifest.json'),
    remoteTrace: `${remoteRoot}/${fileStem}.perfetto-trace`,
    leasePath: `${remoteRoot}/${fileStem}.lease`
  };
}

export async function createPerfettoCapture({ adb, packageName, outputDir, logger, androidSdk }) {
  const command = (await adb.shell('command -v perfetto 2>/dev/null || command -v /system/bin/perfetto 2>/dev/null', { check: false })).trim();
  if (!command) throw new AdbError('Perfetto is not available on this device');
  await logger?.info('Perfetto capture is ready', { package: packageName, command, android_sdk: androidSdk || 0 });
  return new PerfettoCapture({ adb, packageName, outputDir, logger, androidSdk, command });
}

class PerfettoCapture {
  constructor({ adb, packageName, outputDir, logger, androidSdk, command }) {
    this.adb = adb;
    this.packageName = packageName;
    this.outputDir = outputDir;
    this.logger = logger || null;
    this.androidSdk = Number(androidSdk) || 0;
    this.command = command;
    this.activeSession = null;
    this.leaseTimer = null;
  }

  async start(sample) {
    if (this.activeSession) throw new AdbError('Perfetto recording already in progress');
    const pid = sample?.pids?.[0] || null;
    const startedAt = Number.isFinite(sample?.timestamp) ? sample.timestamp : nowSeconds();
    const startedAtIso = sample?.timestampIso || isoFromSeconds(startedAt);
    const paths = buildPerfettoSessionPaths({
      outputDir: this.outputDir,
      packageName: this.packageName,
      timestamp: startedAt,
      pid
    });
    const config = buildAppResponsivenessConfig({ packageName: this.packageName, androidSdk: this.androidSdk });
    await mkdir(paths.sessionDir, { recursive: true });
    await writeFile(paths.configPath, config, 'utf8');
    const encoded = Buffer.from(config, 'utf8').toString('base64');
    // Android shells redirect stdin for background pipelines. Keep the config producer
    // inside a background shell so Perfetto still receives the pbtxt via its own pipe.
    const recorderScript = `echo ${quote(encoded)} | base64 -d | ${quote(this.command)} --txt -c - -o ${quote(paths.remoteTrace)}`;
    const launch = `nohup sh -c ${quote(recorderScript)} >/dev/null 2>&1 & echo $!`;
    await this.logger?.info('Starting Perfetto recording', {
      package: this.packageName,
      pid,
      remote_trace: paths.remoteTrace,
      config_path: paths.configPath
    });
    const output = await this.adb.shell(launch, { check: false });
    const wrapperPid = parsePid(output);
    if (!wrapperPid) {
      await this.logger?.error('Perfetto start returned no recorder pid', { package: this.packageName, output: String(output || '').trim() });
      throw new AdbError('failed to start Perfetto recording');
    }
    await sleep(500);
    const devicePid = await this.resolveRecorderPid(paths.remoteTrace, wrapperPid);
    if (!(await this.isRunning(devicePid))) {
      await this.logger?.error('Perfetto exited immediately after start', { package: this.packageName, device_pid: devicePid, remote_trace: paths.remoteTrace });
      throw new AdbError('Perfetto exited immediately; check the runtime log for the device command and trace path');
    }
    const session = {
      pid,
      devicePid,
      ...paths,
      startedAt,
      startedAtIso,
      frameTimelineEnabled: this.androidSdk >= 31
    };
    this.activeSession = session;
    await this.armLease(session);
    await this.writeManifest(session, { status: 'recording' });
    await this.logger?.info('Perfetto recording started', { package: this.packageName, pid, device_pid: devicePid, remote_trace: paths.remoteTrace, lease_path: paths.leasePath });
    return { pid, startedAt: session.startedAt, startedAtIso: session.startedAtIso, frameTimelineEnabled: session.frameTimelineEnabled };
  }

  currentSession() {
    return this.activeSession ? { ...this.activeSession } : null;
  }

  async stop() {
    const session = this.activeSession;
    if (!session) throw new AdbError('no Perfetto recording in progress');
    this.activeSession = null;
    await this.disarmLease(session);
    const stoppedAt = Date.now() / 1000;
    const stoppedAtIso = new Date(stoppedAt * 1000).toISOString();
    try {
      await this.stopProcess(session, 'INT');
      if (!(await this.waitForExit(session, 12000))) {
        await this.stopProcess(session, 'TERM');
      }
      if (!(await this.waitForExit(session, 3000))) await this.stopProcess(session, 'KILL');
      const traceSize = await this.waitForTrace(session);
      if (traceSize <= 0) throw new AdbError('Perfetto produced an empty trace');
      await this.adb.pull(session.remoteTrace, session.tracePath);
      const localSize = await fileSize(session.tracePath);
      if (localSize <= 0) throw new AdbError('Perfetto trace export failed');
      const result = { ...session, stoppedAt, stoppedAtIso, durationSec: Math.max(0.1, Number((stoppedAt - session.startedAt).toFixed(3))), traceSizeBytes: localSize };
      await this.writeManifest(result, { status: 'completed' });
      await this.logger?.info('Perfetto trace exported', { package: this.packageName, trace_path: session.tracePath, trace_size: localSize, duration_sec: result.durationSec });
      return result;
    } catch (error) {
      await this.writeManifest(session, { status: 'failed', error: String(error?.message || error) }).catch(() => {});
      throw error;
    } finally {
      await this.adb.shell(`rm -f ${quote(session.remoteTrace)} ${quote(session.leasePath)}`, { check: false }).catch(() => {});
    }
  }

  async abort() {
    const session = this.activeSession;
    if (!session) return;
    this.activeSession = null;
    await this.disarmLease(session);
    await this.stopProcess(session, 'INT').catch(() => {});
    if (!(await this.waitForExit(session, 2000).catch(() => false))) await this.stopProcess(session, 'KILL').catch(() => {});
    await this.adb.shell(`rm -f ${quote(session.remoteTrace)} ${quote(session.leasePath)}`, { check: false }).catch(() => {});
    await this.writeManifest(session, { status: 'aborted' }).catch(() => {});
    await this.logger?.warn('Perfetto recording aborted during shutdown', { package: this.packageName, device_pid: session.devicePid });
  }

  async armLease(session) {
    await this.refreshLease(session);
    const alive = `ps -A -o PID 2>/dev/null | grep -w ${session.devicePid} >/dev/null 2>&1`;
    const script = `deadline=$(( $(date +%s) + ${MAX_RECORDING_SEC} )); while true; do now=$(date +%s); last=$(cat ${quote(session.leasePath)} 2>/dev/null || echo 0); if [ "$now" -ge "$deadline" ] || [ $((now-last)) -gt ${LEASE_TTL_SEC} ]; then kill -INT ${session.devicePid} 2>/dev/null; sleep 3; ${alive} && kill -TERM ${session.devicePid} 2>/dev/null; sleep 2; ${alive} && kill -KILL ${session.devicePid} 2>/dev/null; rm -f ${quote(session.remoteTrace)} ${quote(session.leasePath)}; exit 0; fi; sleep 2; done`;
    const watchdogOutput = await this.adb.shell(`nohup sh -c ${quote(script)} >/dev/null 2>&1 & echo $!`, { check: false });
    session.watchdogPid = parsePid(watchdogOutput) || 0;
    this.leaseTimer = setInterval(() => {
      this.refreshLease(session).catch((error) => this.logger?.warn('Perfetto lease heartbeat failed', { error: String(error?.message || error) }));
    }, 2000);
  }

  async disarmLease(session) {
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    this.leaseTimer = null;
    if (session.watchdogPid) await this.adb.shell(`kill -TERM ${session.watchdogPid} 2>/dev/null`, { check: false }).catch(() => {});
    await this.adb.shell(`rm -f ${quote(session.leasePath)}`, { check: false }).catch(() => {});
  }

  async refreshLease(session) {
    if (this.activeSession !== session) return;
    await this.adb.shell(`date +%s > ${quote(session.leasePath)}`, { check: false });
  }

  async isRunning(devicePid) {
    const output = await this.adb.shell(`ps -A -o PID 2>/dev/null | grep -w ${devicePid} >/dev/null 2>&1; echo $?`, { check: false });
    return String(output || '').trim().split(/\s+/)[0] === '0';
  }

  async resolveRecorderPid(remoteTrace, wrapperPid) {
    const output = await this.adb.shell('ps -A -o PID,NAME,ARGS', { check: false });
    const match = String(output || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => {
        const [pid, name] = line.split(/\s+/, 3);
        return /^\d+$/.test(pid || '') && name === 'perfetto' && line.includes(remoteTrace);
      });
    const pid = parsePid(match);
    if (pid) return pid;
    await this.logger?.warn('Perfetto recorder pid was not resolved; using wrapper pid', {
      package: this.packageName,
      wrapper_pid: wrapperPid,
      remote_trace: remoteTrace
    });
    return wrapperPid;
  }

  async waitForExit(session, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await this.isRunning(session.devicePid))) return true;
      await sleep(250);
    }
    return !(await this.isRunning(session.devicePid));
  }

  async stopProcess(session, signal) {
    await this.adb.shell(`kill -${signal} ${session.devicePid} 2>/dev/null`, { check: false });
  }

  async waitForTrace(session, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    let lastSize = -1;
    let stable = 0;
    while (Date.now() < deadline) {
      const value = (await this.adb.shell(`wc -c < ${quote(session.remoteTrace)} 2>/dev/null`, { check: false })).trim();
      const size = /^\d+$/.test(value) ? Number(value) : 0;
      if (size > 0 && size === lastSize) stable += 1;
      else stable = 0;
      if (stable >= 2) return size;
      lastSize = size;
      await sleep(500);
    }
    return 0;
  }

  async writeManifest(session, extra) {
    await writeFile(session.manifestPath, `${JSON.stringify({
      type: 'perfetto', preset: 'app-responsiveness', package: this.packageName, pid: session.pid,
      started_at: session.startedAtIso, stopped_at: session.stoppedAtIso || '', duration_sec: session.durationSec || 0,
      frame_timeline_enabled: Boolean(session.frameTimelineEnabled), local_trace_path: session.tracePath,
      trace_size_bytes: session.traceSizeBytes || 0, ...extra
    }, null, 2)}\n`, 'utf8');
  }
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function parsePid(value) {
  const match = String(value || '').match(/\b(\d+)\b/);
  return match ? Number(match[1]) : 0;
}

async function fileSize(filePath) {
  try { return (await stat(filePath)).size; } catch { return 0; }
}
