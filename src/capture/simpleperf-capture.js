import { existsSync, readdirSync } from 'node:fs';
import { mkdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { AdbError } from '../adb/adb-client.js';
import { sanitizePackageName } from '../core/format.js';
import { timestampStamp } from '../core/time.js';

export async function createSimpleperfCapture({
  adb,
  packageName,
  outputDir,
  logger,
  useRoot = false,
  preferAppProfile = false
}) {
  const command = await resolveDeviceSimpleperfCommand(adb);
  const geckoProfileConverter = await resolveGeckoProfileConverter();
  await logger?.info('simpleperf 运行时已就绪', {
    package: packageName,
    device_command: command,
    export_root_dir: path.join(outputDir, 'simpleperf', sanitizePackageName(packageName)),
    use_root: useRoot,
    prefer_app_profile: preferAppProfile,
    gecko_converter_source: geckoProfileConverter?.source || '',
    gecko_converter_script: geckoProfileConverter?.scriptPath || '',
    gecko_converter_python: geckoProfileConverter?.pythonPath || ''
  });
  return new SimpleperfCapture({
    adb,
    packageName,
    outputDir,
    logger: logger || null,
    useRoot,
    preferAppProfile,
    command,
    geckoProfileConverter
  });
}

export function buildFirefoxProfilerUrl(profileUrl) {
  return `https://profiler.firefox.com/from-url/${encodeURIComponent(profileUrl)}`;
}

export function getBundledSimpleperfRuntimeDir() {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(moduleDir, '../vendor/simpleperf');
}

export function getBundledGeckoProfileConverterPath() {
  const scriptPath = path.join(getBundledSimpleperfRuntimeDir(), 'gecko_profile_generator.py');
  return existsSync(scriptPath) ? scriptPath : '';
}

export function getBundledSimpleperfHostLibraryPath() {
  const runtimeDir = getBundledSimpleperfRuntimeDir();
  let libraryPath = '';
  if (process.platform === 'darwin') {
    libraryPath = path.join(runtimeDir, 'bin', 'darwin', 'x86_64', 'libsimpleperf_report.dylib');
  } else if (process.platform === 'linux') {
    libraryPath = path.join(runtimeDir, 'bin', 'linux', 'x86_64', 'libsimpleperf_report.so');
  } else if (process.platform === 'win32') {
    libraryPath = path.join(runtimeDir, 'bin', 'windows', 'x86_64', 'libsimpleperf_report.dll');
  }
  return libraryPath && existsSync(libraryPath) ? libraryPath : '';
}

export function buildSimpleperfRecordPlans({ command, packageName, pid, remotePerfData, preferAppProfile }) {
  const relativeRemotePerfData = path.basename(remotePerfData);
  const appPlan = {
    mode: 'app',
    event: 'task-clock:u',
    remotePerfData,
    remoteStartLog: `${remotePerfData}.start.log`,
    remoteScope: 'shell',
    startCommand: [
      'nohup',
      quote(command),
      'record',
      '--app', quote(packageName),
      '-e', 'task-clock:u',
      '-g',
      '-o', quote(remotePerfData),
      '</dev/null',
      '>', quote(`${remotePerfData}.start.log`),
      '2>&1',
      '&',
      'echo $!'
    ].join(' ')
  };
  const appPidPlan = {
    mode: 'app-pid',
    event: 'task-clock:u',
    remotePerfData: relativeRemotePerfData,
    remoteStartLog: `${relativeRemotePerfData}.start.log`,
    remoteScope: 'run-as',
    targetPid: pid,
    startCommand: [
      'run-as',
      quote(packageName),
      'sh -c',
      quote([
        'nohup',
        quote(command),
        'record',
        '-p', String(pid),
        '-e', 'task-clock:u',
        '-f', '99',
        '-g',
        '-o', quote(relativeRemotePerfData),
        '</dev/null',
        '>', quote(`${relativeRemotePerfData}.start.log`),
        '2>&1',
        '&',
        'echo $!'
      ].join(' '))
    ].join(' ')
  };
  const pidPlan = {
    mode: 'pid',
    event: 'cpu-cycles:u',
    remotePerfData,
    remoteStartLog: `${remotePerfData}.start.log`,
    remoteScope: 'shell',
    startCommand: [
      'nohup',
      quote(command),
      'record',
      '-p', String(pid),
      '-e', 'cpu-cycles:u',
      '-g',
      '-o', quote(remotePerfData),
      '</dev/null',
      '>', quote(`${remotePerfData}.start.log`),
      '2>&1',
      '&',
      'echo $!'
    ].join(' ')
  };
  return preferAppProfile ? [appPlan, appPidPlan, pidPlan] : [appPlan, pidPlan];
}

class SimpleperfCapture {
  constructor({ adb, packageName, outputDir, logger, useRoot, preferAppProfile, command, geckoProfileConverter }) {
    this.adb = adb;
    this.packageName = packageName;
    this.outputDir = outputDir;
    this.logger = logger;
    this.useRoot = useRoot;
    this.preferAppProfile = preferAppProfile;
    this.command = command;
    this.geckoProfileConverter = geckoProfileConverter || null;
    this.activeSession = null;
    this.leaseTimer = null;
  }

  async shell(command, { check = false } = {}) {
    if (this.useRoot) {
      return this.adb.shell(`su -c ${quote(command)}`, { check });
    }
    return this.adb.shell(command, { check });
  }

  async runAsShell(command, { check = false } = {}) {
    return this.adb.shell(`run-as ${quote(this.packageName)} sh -c ${quote(command)}`, { check });
  }

  async start(sample) {
    if (this.activeSession) {
      throw new AdbError('simpleperf recording already in progress');
    }
    const pid = sample?.pids?.[0];
    if (!pid) throw new AdbError('no pid available for simpleperf recording');
    const stamp = timestampStamp(sample.timestamp);
    const packageStem = sanitizePackageName(this.packageName);
    const fileStem = `${packageStem}_${stamp}_pid${pid}`;
    const sessionDir = path.join(this.outputDir, 'simpleperf', packageStem, `${stamp}_pid${pid}`);
    await mkdir(sessionDir, { recursive: true });
    const remotePerfData = `/data/local/tmp/${fileStem}.perf.data`;
    const localPerfData = path.join(sessionDir, `${fileStem}.perf.data`);
    const geckoProfilePath = path.join(sessionDir, `${fileStem}.gecko-profile.json`);
    const plans = buildSimpleperfRecordPlans({
      command: this.command,
      packageName: this.packageName,
      pid,
      remotePerfData,
      preferAppProfile: this.preferAppProfile
    });
    await this.logger?.info('准备启动 simpleperf 录制', {
      package: this.packageName,
      pid,
      session_dir: sessionDir,
      local_perf_data_path: localPerfData,
      local_gecko_profile_path: geckoProfilePath,
      candidate_modes: plans.map((plan) => plan.mode).join(',')
    });
    const launch = await this.launchRecording(plans);
    this.activeSession = {
      devicePid: launch.devicePid,
      appPid: pid,
      remotePerfData: launch.plan.remotePerfData,
      localPerfData,
      geckoProfilePath,
      startedAt: sample.timestamp,
      startedAtIso: sample.timestampIso,
      packageStem,
      mode: launch.plan.mode,
      event: launch.plan.event,
      remoteScope: launch.plan.remoteScope || 'shell',
      leasePath: `/data/local/tmp/perfsight/${fileStem}.simpleperf.lease`
    };
    await this.armLease(this.activeSession);
    await this.logger?.info('开始录制 simpleperf CPU profile', {
      package: this.packageName,
      pid,
      device_pid: launch.devicePid,
      mode: launch.plan.mode,
      event: launch.plan.event,
      output_path: localPerfData,
      remote_output_path: this.activeSession.remotePerfData,
      use_root: this.useRoot,
      command: this.command
    });
    return {
      pid,
      devicePid: launch.devicePid,
      mode: launch.plan.mode,
      event: launch.plan.event,
      startedAt: sample.timestamp,
      startedAtIso: sample.timestampIso
    };
  }

  async probe() {
    if (this.activeSession) throw new AdbError('simpleperf recording already in progress');
    const probePath = `/data/local/tmp/perfsight_${sanitizePackageName(this.packageName)}.probe.perf.data`;
    try {
      await this.shell(`rm -f ${quote(probePath)}`, { check: false });
      await this.logger?.info('开始探测 simpleperf CPU 录制能力', {
        package: this.packageName,
        mode: 'app',
        event: 'task-clock:u'
      });
      await this.shell([
        quote(this.command), 'record', '--app', quote(this.packageName),
        '-e', 'task-clock:u', '-g', '--duration', '1', '-o', quote(probePath)
      ].join(' '));
      const size = Number((await this.shell(`wc -c < ${quote(probePath)} 2>/dev/null`, { check: false })).trim());
      if (!Number.isFinite(size) || size <= 0) {
        throw new AdbError('simpleperf probe produced no perf.data');
      }
      await this.logger?.info('simpleperf CPU 录制能力探测成功', {
        package: this.packageName,
        size_bytes: size
      });
      return { mode: 'app', event: 'task-clock:u', sizeBytes: size };
    } finally {
      await this.shell(`rm -f ${quote(probePath)} ${quote(`${probePath}_jit_app_cache`)}`, { check: false });
    }
  }

  currentSession() {
    if (!this.activeSession) return null;
    return { ...this.activeSession };
  }

  async stop() {
    const session = this.activeSession;
    if (!session) {
      throw new AdbError('no simpleperf recording in progress');
    }
    this.activeSession = null;
    const stoppedAt = Date.now() / 1000;
    const stoppedAtIso = new Date(stoppedAt * 1000).toISOString();
    let stopError = '';
    try {
      await this.disarmLease(session);
      await this.logger?.info('准备停止 simpleperf 录制', {
        package: this.packageName,
        pid: session.appPid,
        device_pid: session.devicePid,
        mode: session.mode || '',
        event: session.event || '',
        remote_output_path: session.remotePerfData,
        local_output_path: session.localPerfData
      });
      await this.signalRecording(session, 'INT');
      const exited = await this.waitForProcessExit(session, 15000);
      if (!exited) {
        await this.signalRecording(session, 'TERM');
        if (!(await this.waitForProcessExit(session, 5000))) {
          await this.signalRecording(session, 'KILL');
        }
      }
      const remoteSize = await this.waitForRemotePerfData(session);
      if (remoteSize <= 0) {
        throw new AdbError(`simpleperf produced empty file: ${session.remotePerfData}`);
      }
      await this.logger?.info('simpleperf 录制文件已稳定，开始导出', {
        package: this.packageName,
        pid: session.appPid,
        mode: session.mode || '',
        event: session.event || '',
        remote_output_path: session.remotePerfData,
        remote_size: remoteSize
      });
      await this.exportPerfData(session);
      const localPerfDataSize = await this.localFileSize(session.localPerfData);
      if (localPerfDataSize <= 0) {
        throw new AdbError(`simpleperf local perf.data missing after pull: ${session.localPerfData}`);
      }
      await this.logger?.info('simpleperf perf.data 已拉取到本地', {
        package: this.packageName,
        pid: session.appPid,
        mode: session.mode || '',
        event: session.event || '',
        local_output_path: session.localPerfData,
        local_output_size: localPerfDataSize
      });
      await this.removeRemotePerfData(session).catch(() => {});
      let geckoProfileError = '';
      let localGeckoProfileSize = 0;
      if (this.geckoProfileConverter) {
        try {
          await this.generateGeckoProfile({
            perfDataPath: session.localPerfData,
            geckoProfilePath: session.geckoProfilePath
          });
          localGeckoProfileSize = await this.localFileSize(session.geckoProfilePath);
          await this.logger?.info('simpleperf Gecko profile 已生成', {
            package: this.packageName,
            pid: session.appPid,
            gecko_profile_path: session.geckoProfilePath,
            gecko_profile_size: localGeckoProfileSize
          });
        } catch (error) {
          geckoProfileError = String(error?.message || error);
          await this.logger?.warn('simpleperf Gecko profile 转换失败', {
            package: this.packageName,
            pid: session.appPid,
            perf_data_path: session.localPerfData,
            gecko_profile_path: session.geckoProfilePath,
            error: geckoProfileError
          });
        }
      } else {
        geckoProfileError = 'gecko profile converter unavailable';
        await this.logger?.warn('Gecko profile 转换器不可用，将仅保留 perf.data', {
          package: this.packageName,
          pid: session.appPid,
          perf_data_path: session.localPerfData
        });
      }
      const durationSec = Math.max(0.1, Number((stoppedAt - session.startedAt).toFixed(3)));
      await this.logger?.info('simpleperf CPU profile 录制完成', {
        package: this.packageName,
        pid: session.appPid,
        mode: session.mode || '',
        event: session.event || '',
        output_path: session.localPerfData,
        output_size: localPerfDataSize,
        gecko_profile_path: geckoProfileError ? '' : session.geckoProfilePath,
        gecko_profile_size: geckoProfileError ? 0 : localGeckoProfileSize,
        remote_output_path: session.remotePerfData,
        remote_size: remoteSize,
        duration_sec: durationSec
      });
      return {
        pid: session.appPid,
        startedAt: session.startedAt,
        startedAtIso: session.startedAtIso,
        stoppedAt,
        stoppedAtIso,
        perfDataPath: session.localPerfData,
        geckoProfilePath: geckoProfileError ? '' : session.geckoProfilePath,
        geckoProfileError,
        durationSec
      };
    } catch (error) {
      stopError = String(error?.message || error);
      await this.logger?.error('结束 simpleperf CPU profile 失败', {
        package: this.packageName,
        pid: session.appPid,
        device_pid: session.devicePid,
        mode: session.mode || '',
        event: session.event || '',
        error: stopError
      });
      throw error;
    } finally {
      if (stopError) {
        await this.removeRemotePerfData(session).catch(() => {});
      }
    }
  }

  async abort() {
    const session = this.activeSession;
    if (!session) return;
    this.activeSession = null;
    await this.disarmLease(session);
    await this.logger?.warn('simpleperf 录制已中止', {
      package: this.packageName,
      pid: session.appPid,
      device_pid: session.devicePid,
      mode: session.mode || '',
      event: session.event || '',
      remote_output_path: session.remotePerfData
    });
    await this.signalRecording(session, 'INT').catch(() => {});
    if (!(await this.waitForProcessExit(session, 2000).catch(() => false))) {
      await this.signalRecording(session, 'TERM').catch(() => {});
    }
    if (!(await this.waitForProcessExit(session, 1000).catch(() => false))) {
      await this.signalRecording(session, 'KILL').catch(() => {});
    }
    await this.removeRemotePerfData(session).catch(() => {});
  }

  async launchRecording(plans) {
    const failures = [];
    for (const plan of plans) {
      await this.logger?.info('尝试启动 simpleperf 录制策略', {
        package: this.packageName,
        mode: plan.mode,
        event: plan.event,
        remote_output_path: plan.remotePerfData
      });
      const output = (await this.startRemoteRecordingCommand(plan.startCommand)).trim();
      const hintedPid = parseDevicePid(output);
      const devicePid = await this.resolveRecorderPid(plan, hintedPid);
      if (!devicePid) {
        const reason = await this.readStartFailure(plan, output);
        failures.push(`${plan.mode}: ${reason}`);
        await this.logger?.warn('simpleperf 录制策略启动失败', {
          package: this.packageName,
          mode: plan.mode,
          event: plan.event,
          error: reason
        });
        continue;
      }
      await sleep(300);
      const running = await this.isProcessRunning({
        devicePid,
        remoteScope: plan.remoteScope || 'shell'
      });
      if (!running) {
        const reason = await this.readStartFailure(plan, output, 'recording exited immediately');
        failures.push(`${plan.mode}: ${reason}`);
        await this.logger?.warn('simpleperf 录制策略启动后立即退出', {
          package: this.packageName,
          mode: plan.mode,
          event: plan.event,
          device_pid: devicePid,
          error: reason
        });
        continue;
      }
      await this.removeStartLog(plan);
      return { plan, devicePid };
    }
    const detail = failures.length
      ? `: ${failures.length === 1 ? failures[0].replace(/^[^:]+:\s*/, '') : failures.join('; ')}`
      : '';
    throw new AdbError(`failed to start simpleperf recording${detail}`);
  }

  async readStartFailure(plan, output, fallback) {
    const command = `cat ${quote(plan.remoteStartLog)} 2>/dev/null`;
    const log = plan.remoteScope === 'run-as'
      ? await this.runAsShell(command, { check: false })
      : await this.shell(command, { check: false });
    await this.removeStartLog(plan);
    return normalizeCommandFailure(log, normalizeCommandFailure(output, fallback));
  }

  async removeStartLog(plan) {
    if (!plan.remoteStartLog) return;
    const command = `rm -f ${quote(plan.remoteStartLog)}`;
    if (plan.remoteScope === 'run-as') {
      await this.runAsShell(command, { check: false });
      return;
    }
    await this.shell(command, { check: false });
  }

  async resolveRecorderPid(plan, hintedPid) {
    if (plan.mode !== 'app-pid') {
      return hintedPid;
    }
    const remoteName = path.basename(plan.remotePerfData || '');
    const processes = await this.listSimpleperfProcesses();
    const exact = processes.find((proc) => (
      proc.args.includes(remoteName)
      && proc.args.includes(`-p ${plan.targetPid}`)
    ));
    if (exact?.pid) {
      await this.logger?.info('simpleperf app-pid 模式已解析真实 recorder pid', {
        package: this.packageName,
        hinted_pid: hintedPid || 0,
        recorder_pid: exact.pid,
        args: exact.args
      });
      return exact.pid;
    }
    await this.logger?.warn('simpleperf app-pid 模式未解析到真实 recorder pid，回退到提示 pid', {
      package: this.packageName,
      hinted_pid: hintedPid || 0,
      remote_name: remoteName
    });
    return hintedPid;
  }

  async listSimpleperfProcesses() {
    const output = await this.shell(
      `ps -A -o PID,PPID,NAME,ARGS | grep simpleperf | grep -v grep`,
      { check: false }
    );
    return String(output || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map(parsePsProcessLine)
      .filter(Boolean);
  }

  startRemoteRecordingCommand(command) {
    return new Promise((resolve, reject) => {
      const child = spawn('adb', [...this.adb.baseArgs(), 'shell', command], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '';
      let stderr = '';
      let settled = false;
      const timeout = setTimeout(() => {
        if (settled) return;
        settled = true;
        child.kill('SIGTERM');
        reject(new AdbError(`simpleperf start command timed out${stderr.trim() ? `: ${stderr.trim()}` : ''}`));
      }, 5000);
      const finalizeResolve = (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        child.stdout.destroy();
        child.stderr.destroy();
        child.kill('SIGTERM');
        resolve(value);
      };
      const finalizeReject = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        child.kill('SIGTERM');
        reject(error);
      };
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
        const devicePid = parseDevicePid(stdout);
        if (devicePid) {
          finalizeResolve(stdout);
        }
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.once('error', (error) => {
        finalizeReject(error);
      });
      child.once('close', (code) => {
        if (settled) return;
        const text = `${stdout}\n${stderr}`.trim();
        if (code === 0 && stdout.trim()) {
          finalizeResolve(stdout);
          return;
        }
        finalizeReject(new AdbError(text || `adb shell start command exited with code ${code ?? 'unknown'}`));
      });
    });
  }

  async generateGeckoProfile({ perfDataPath, geckoProfilePath }) {
    const converter = this.geckoProfileConverter;
    if (!converter) {
      throw new Error('gecko profile converter unavailable');
    }
    await this.logger?.info('开始转换 Gecko profile', {
      package: this.packageName,
      perf_data_path: perfDataPath,
      gecko_profile_path: geckoProfilePath,
      converter_script: converter.scriptPath,
      converter_source: converter.source || 'unknown'
    });
    await runProcess(converter.pythonPath, [
      converter.scriptPath,
      '-i',
      perfDataPath
    ], {
      cwd: converter.cwd,
      stdoutFilePath: geckoProfilePath
    });
  }

  async isProcessRunning(session) {
    // Some production builds reject kill -0 even for a live shell-owned process.
    // ps is less privileged and works consistently for both shell and run-as recordings.
    const output = (
      await this.shell(`ps -A -o PID 2>/dev/null | grep -w ${session.devicePid} >/dev/null 2>&1; echo $?`, { check: false })
    ).trim();
    return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) === '0';
  }

  async waitForProcessExit(session, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!(await this.isProcessRunning(session))) {
        return true;
      }
      await sleep(250);
    }
    return !(await this.isProcessRunning(session));
  }

  async remoteFileSize(session) {
    const output = (
      await this.commandForSession(session, `wc -c < ${quote(session.remotePerfData)} 2>/dev/null`, { check: false })
    ).trim();
    return /^\d+$/.test(output) ? Number(output) : 0;
  }

  async waitForRemotePerfData(session, timeoutMs = 30000) {
    const deadline = Date.now() + timeoutMs;
    let lastSize = -1;
    let stableHits = 0;
    while (Date.now() < deadline) {
      const size = await this.remoteFileSize(session);
      if (size > 0) {
        if (size === lastSize) stableHits += 1;
        else stableHits = 0;
        if (stableHits >= 2) return size;
      }
      lastSize = size;
      await sleep(500);
    }
    return this.remoteFileSize(session);
  }

  async commandForSession(session, command, { check = false } = {}) {
    if (session?.remoteScope === 'run-as') {
      return this.runAsShell(command, { check });
    }
    return this.shell(command, { check });
  }

  async signalRecording(session, signal) {
    await this.commandForSession(session, `kill -${signal} ${session.devicePid}`, { check: false });
  }

  async exportPerfData(session) {
    if (session.remoteScope === 'run-as') {
      // Streaming app-private perf.data via plain cat corrupted binary output on this device.
      // Base64 keeps the transfer stable, then we decode locally back to the original file.
      await this.adb.execOutToFile(
        ['run-as', this.packageName, 'sh', '-c', `base64 ${quote(session.remotePerfData)}`],
        session.localPerfData,
        { decodeBase64: true }
      );
      return;
    }
    await this.ensureRemotePerfDataReadable(session);
    await this.adb.pull(session.remotePerfData, session.localPerfData);
  }

  async ensureRemotePerfDataReadable(session) {
    if (!this.useRoot || session?.remoteScope === 'run-as') return;
    await this.shell(`chmod 0644 ${quote(session.remotePerfData)}`, { check: false });
  }

  async removeRemotePerfData(session) {
    const sidecarPath = `${session.remotePerfData}_jit_app_cache`;
    await this.commandForSession(
      session,
      `rm -f ${quote(session.remotePerfData)} ${quote(sidecarPath)}`,
      { check: false }
    );
  }

  async armLease(session) {
    await this.shell('mkdir -p /data/local/tmp/perfsight', { check: false });
    await this.refreshLease(session);
    const stopCommand = session.remoteScope === 'run-as'
      ? `run-as ${quote(this.packageName)} kill -INT ${session.devicePid} 2>/dev/null`
      : `kill -INT ${session.devicePid} 2>/dev/null`;
    const forceCommand = session.remoteScope === 'run-as'
      ? `run-as ${quote(this.packageName)} kill -KILL ${session.devicePid} 2>/dev/null`
      : `kill -KILL ${session.devicePid} 2>/dev/null`;
    const cleanupCommand = session.remoteScope === 'run-as'
      ? `run-as ${quote(this.packageName)} rm -f ${quote(session.remotePerfData)} ${quote(`${session.remotePerfData}_jit_app_cache`)}`
      : `rm -f ${quote(session.remotePerfData)} ${quote(`${session.remotePerfData}_jit_app_cache`)}`;
    const alive = `ps -A -o PID 2>/dev/null | grep -w ${session.devicePid} >/dev/null 2>&1`;
    const script = `deadline=$(( $(date +%s) + 600 )); while true; do now=$(date +%s); last=$(cat ${quote(session.leasePath)} 2>/dev/null || echo 0); if [ "$now" -ge "$deadline" ] || [ $((now-last)) -gt 8 ]; then ${stopCommand}; sleep 3; ${alive} && ${forceCommand}; ${cleanupCommand}; rm -f ${quote(session.leasePath)}; exit 0; fi; sleep 2; done`;
    const output = await this.shell(`nohup sh -c ${quote(script)} >/dev/null 2>&1 & echo $!`, { check: false });
    session.watchdogPid = parseDevicePid(output) || 0;
    this.leaseTimer = setInterval(() => {
      this.refreshLease(session).catch((error) => this.logger?.warn('simpleperf lease heartbeat failed', { error: String(error?.message || error) }));
    }, 2000);
  }

  async refreshLease(session) {
    if (this.activeSession !== session) return;
    await this.shell(`date +%s > ${quote(session.leasePath)}`, { check: false });
  }

  async disarmLease(session) {
    if (this.leaseTimer) clearInterval(this.leaseTimer);
    this.leaseTimer = null;
    if (session.watchdogPid) await this.shell(`kill -TERM ${session.watchdogPid} 2>/dev/null`, { check: false }).catch(() => {});
    await this.shell(`rm -f ${quote(session.leasePath)}`, { check: false }).catch(() => {});
  }

  async localFileSize(filePath) {
    try {
      const info = await stat(filePath);
      return info.size;
    } catch {
      return 0;
    }
  }
}

async function resolveDeviceSimpleperfCommand(adb) {
  const output = (await adb.shell(
    'command -v simpleperf 2>/dev/null || which simpleperf 2>/dev/null || ' +
    '[ -x /system/bin/simpleperf ] && echo /system/bin/simpleperf || ' +
    '[ -x /system/xbin/simpleperf ] && echo /system/xbin/simpleperf',
    { check: false }
  )).trim();
  const command = output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || '';
  if (!command) {
    throw new AdbError('simpleperf not available on device');
  }
  return command;
}

async function resolveGeckoProfileConverter() {
  const pythonPath = await findFirstAvailableCommand(['python3', 'python']);
  if (!pythonPath) return null;
  const candidates = [
    bundledGeckoConverterCandidate(),
    ...ndkGeckoConverterCandidates()
  ].filter(Boolean);
  for (const candidate of candidates) {
    const result = await runProcess(pythonPath, [candidate.scriptPath, '--help'], {
      cwd: candidate.cwd,
      check: false
    });
    if (result.code === 0) {
      return {
        pythonPath,
        scriptPath: candidate.scriptPath,
        cwd: candidate.cwd,
        source: candidate.source
      };
    }
  }
  return null;
}

function bundledGeckoConverterCandidate() {
  const scriptPath = getBundledGeckoProfileConverterPath();
  const hostLibraryPath = getBundledSimpleperfHostLibraryPath();
  if (!scriptPath || !hostLibraryPath) return null;
  return {
    scriptPath,
    cwd: getBundledSimpleperfRuntimeDir(),
    source: 'bundled'
  };
}

function ndkGeckoConverterCandidates() {
  const roots = [
    process.env.ANDROID_NDK_ROOT,
    process.env.ANDROID_NDK_HOME,
    process.env.ANDROID_HOME ? path.join(process.env.ANDROID_HOME, 'ndk') : '',
    process.env.ANDROID_SDK_ROOT ? path.join(process.env.ANDROID_SDK_ROOT, 'ndk') : '',
    path.join(os.homedir(), 'Library/Android/sdk/ndk'),
    path.join(os.homedir(), 'Android/Sdk/ndk'),
    path.join(os.homedir(), 'Android/sdk/ndk')
  ].filter(Boolean);
  const scriptPaths = [];
  for (const root of roots) {
    for (const version of knownNdkVersions(root)) {
      scriptPaths.push(path.join(root, version, 'simpleperf', 'gecko_profile_generator.py'));
    }
  }
  scriptPaths.push(
    path.join(os.homedir(), 'Library/Android/sdk/ndk-bundle/simpleperf/gecko_profile_generator.py'),
    path.join(os.homedir(), 'Android/Sdk/ndk-bundle/simpleperf/gecko_profile_generator.py'),
    path.join(os.homedir(), 'Android/sdk/ndk-bundle/simpleperf/gecko_profile_generator.py')
  );
  return [...new Set(scriptPaths)]
    .filter((scriptPath) => existsSync(scriptPath))
    .map((scriptPath) => ({
      scriptPath,
      cwd: path.dirname(scriptPath),
      source: 'ndk'
    }));
}

function knownNdkVersions(root) {
  try {
    return pathVersionSortDescending(readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name));
  } catch {
    return [];
  }
}

function pathVersionSortDescending(values) {
  return [...values].sort((left, right) => compareVersionString(right, left));
}

function compareVersionString(left, right) {
  const leftParts = String(left).split(/[^0-9]+/).filter(Boolean).map(Number);
  const rightParts = String(right).split(/[^0-9]+/).filter(Boolean).map(Number);
  const max = Math.max(leftParts.length, rightParts.length);
  for (let index = 0; index < max; index += 1) {
    const a = leftParts[index] || 0;
    const b = rightParts[index] || 0;
    if (a !== b) return a - b;
  }
  return String(left).localeCompare(String(right));
}

function findFirstAvailableCommand(commands) {
  return new Promise((resolve) => {
    const queue = [...commands];
    const next = () => {
      const command = queue.shift();
      if (!command) {
        resolve('');
        return;
      }
      const child = spawn(command, ['--version'], {
        stdio: ['ignore', 'ignore', 'ignore']
      });
      child.once('error', () => next());
      child.once('close', (code) => {
        if (code === 0) {
          resolve(command);
          return;
        }
        next();
      });
    };
    next();
  });
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.once('error', reject);
    child.once('close', async (code, signal) => {
      try {
        if (options.stdoutFilePath) {
          await writeFile(options.stdoutFilePath, stdout, 'utf8');
        }
        if (options.check === false) {
          resolve({ code, signal, stdout, stderr });
          return;
        }
        if (code === 0) {
          resolve({ code, signal, stdout, stderr });
          return;
        }
        reject(new Error(
          stderr.trim()
          || stdout.trim()
          || `${command} exited with code ${code ?? 'unknown'}${signal ? ` (signal: ${signal})` : ''}`
        ));
      } catch (error) {
        reject(error);
      }
    });
  });
}

function parseDevicePid(output) {
  const match = String(output || '').match(/(^|\n)\s*(\d+)\s*(?=\n|$)/);
  return match ? Number(match[2]) : 0;
}

function parsePsProcessLine(line) {
  const match = String(line || '').trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/);
  if (!match) return null;
  return {
    pid: Number(match[1]),
    ppid: Number(match[2]),
    name: match[3],
    args: match[4]
  };
}

function normalizeCommandFailure(output, fallback = 'start command returned no pid') {
  return String(output || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(' | ') || fallback;
}

function quote(value) {
  return `'${String(value).replace(/'/g, `'\\''`)}'`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
