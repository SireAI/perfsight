# PerfSight

PerfSight is a local Android performance watcher for endurance runs. It samples app CPU, total PSS, memory composition, leak signals, heap dumps, and Web UI live state from `adb`.

## Quick Start

### Install

```bash
npm install -g @sireai/perfsight
```

Or run without installing:

```bash
npx @sireai/perfsight text com.mi.car.mobile
```

### Run

Text mode:

```bash
perfsight text com.mi.car.mobile
```

Web mode:

```bash
perfsight web com.mi.car.mobile
```

Enable leak capture:

```bash
perfsight text com.mi.car.mobile --enable-leak-capture
perfsight web com.mi.car.mobile --enable-leak-capture
```

Both leak rules are enabled by default. Use `--leak-rules` to select one rule:

```bash
perfsight text com.mi.car.mobile --enable-leak-capture --leak-rules activity-gap
perfsight web com.mi.car.mobile --enable-leak-capture --leak-rules java-heap-watermark
```

Use `--leak-rules activity-gap,java-heap-watermark` to explicitly select both and keep their combined trigger. Activity Gap alone still requires high structure confidence and the Total PSS threshold; Java Heap Watermark alone requires the dump ratio. The option does not enable automatic capture without `--enable-leak-capture`.

Start from a clean artifact set for the current package:

```bash
perfsight text com.mi.car.mobile --output-dir ./data --reset-output-dir
```

Show periodic CPU/PSS sample lines in text mode:

```bash
perfsight text com.mi.car.mobile --enable-leak-capture --show-samples
```

When text mode runs in an interactive terminal, press `T` to start/stop a Perfetto trace, `C` for a CPU profile, `D` for a manual memory capture, `H` for status, or `Q` to stop safely. These controls are disabled for redirected output and CI runs.

### Automation Capture

Use one option for unattended artifact capture. Each command waits for a running app process, saves its artifact, then exits:

```bash
perfsight text com.example.app --capture memory --output-dir ./artifacts
perfsight text com.example.app --capture cpu --duration 30 --output-dir ./artifacts
perfsight text com.example.app --capture trace --duration 15 --output-dir ./artifacts
```

`cpu` uses device simpleperf and verifies availability for the running app with a short probe. `trace` records a device-native Perfetto app-responsiveness trace. `--duration` defaults to 30 seconds for CPU and Perfetto captures. `--capture` is a one-shot operation and cannot be combined with `--enable-leak-capture`.

### Memory Capture

Memory capture defaults to a **Perfetto Heap Graph** (`.pftrace`). It requires **Android 11 (API 30) or later** and typically a profileable or debuggable app. On Android 10 and earlier, select HPROF instead and meet its requirements below. Open the trace in [Perfetto UI](https://ui.perfetto.dev/) and select the target process's ART heap dump marker to inspect object references.

Use `--heap-format hprof` to capture a traditional HPROF instead. HPROF requires a debuggable app or a rooted device and can be opened in tools such as Android Studio or Eclipse MAT. PerfSight does not automatically switch formats if the selected format is unavailable.

The selected format applies to automatic leak-triggered captures, the Web `Capture Memory` button, and the `D` control in interactive text mode:

```bash
# Automatically capture a Heap Graph when a leak rule triggers
perfsight text com.mi.car.mobile --enable-leak-capture

# Use HPROF for automatic and manual captures in Web mode
perfsight web com.mi.car.mobile --enable-leak-capture --heap-format hprof

# Capture one HPROF and exit
perfsight text com.mi.car.mobile --capture memory --heap-format hprof
```

Snapshots and JSON metadata are saved under `./data/captures/<package>/<timestamp>_pid<PID>/` by default. `--output-dir` changes the output root; `--leak-dump-dir` changes the capture directory beneath it. Web mode provides download links and can open a Heap Graph in Perfetto UI. A `--dump-hook` receives `--capture` and `--capture-format`; HPROF captures also provide `--hprof`.

Heap Graph validation checks the target PID, objects, and chunk sequence, but does not detect every possible trace data-loss condition. A Heap Graph records object references, not the full object contents of a traditional HPROF.

### APK Artifact Analysis

Analyze a local APK without `adb`, Android SDK, or Java:

```bash
perfsight artifact inspect app-release.apk
perfsight artifact inspect app-release.apk --open
perfsight artifact inspect app-release.apk --mode web
perfsight artifact compare previous.apk current.apk
perfsight artifact compare previous.apk current.apk --open
perfsight artifact compare previous.apk current.apk --mode web
```

Artifact analysis reports APK composition, largest files, Manifest metadata, permissions, exported components, basic DEX reference counts, and security-focused findings. Compare mode adds file-size, permission, component, and application-attribute changes. Use `--open` to open the generated report automatically; with `--mode web --open`, it opens the local Web report. APK is the supported input format in this release.

### Common Commands

```bash
perfsight --help
perfsight help text
perfsight help web
perfsight help leak-capture
perfsight version
perfsight upgrade
```

Web mode also starts a local server at:

```text
http://127.0.0.1:8765
```

## Output Layout

PerfSight writes managed artifacts under `output-dir` with a package-scoped structure:

```text
<output-dir>/
  sessions/<package>/<timestamp>/
    samples.csv
    session.json
    report.html
  captures/<package>/<timestamp>_pid<PID>/
    <package>_<timestamp>_pid<PID>.pftrace  # Default Heap Graph
    <package>_<timestamp>_pid<PID>.json     # Capture metadata
  simpleperf/<package>/
  perfetto/<package>/
  logs/<package>/
  artifacts/
    inspect/<apk>/
    compare/<previous>__<current>/
```

After an automatic leak-triggered capture, the snapshot and its JSON metadata are saved in the capture directory. The JSON includes the target PID, format, trigger reasons, leak states, and sampled memory values. With `--heap-format hprof`, the snapshot has an `.hprof` extension instead of `.pftrace`.

`samples.csv` records the leak status and snapshot path, `session.json` records device and monitoring configuration, and the runtime log records execution events. The offline `report.html` is exported when the session exits. In text mode, automatic capture success or failure is printed even when periodic samples are hidden.

The default output root is `./data`, relative to the directory where you run PerfSight. Use `--output-dir <dir>` to select another root.

The default monitoring interval is 1 second. `dumpsys meminfo` refreshes independently at 3 seconds by default (`--pss-interval 3`); cached results are not counted as new structure-rule hits and cannot trigger an automatic capture.

`--reset-output-dir` clears the current package's existing `sessions`, `captures`, `simpleperf`, `perfetto`, and `logs` artifacts before a new run.

Text mode is quiet by default and prints startup, capture, dump, error, and exit events. Use `--show-samples` when you also want each periodic CPU/PSS sample line.

## Web UI Features

- live App CPU chart
- live Total PSS and composition chart
- manual `Capture Memory`
- manual simpleperf `Start Recording` / `Stop Recording`
- manual Perfetto `Start Trace` / `Stop Trace` for app responsiveness timelines, including before the app process starts
- automatic leak-triggered dump capture
- reconnect-aware device state

On macOS, PerfSight bundles the simpleperf Gecko conversion runtime used to open CPU recordings in Firefox Profiler. Other hosts fall back to a local Android NDK simpleperf install when available.
PerfSight uses the device-provided `simpleperf record --app <package> -e task-clock:u -g` path first, then falls back to PID-based strategies where needed. This avoids relying on the app's `run-as` access on user builds.
Web mode performs a one-second CPU recording capability probe when the device connects and the target app is running. Probe files are removed from the device and are not exported as recording artifacts.
Perfetto uses the device-provided binary and records Android scheduling, CPU frequency, UI, graphics, input, and frame timing. Its global Android trace categories retain cold-start system work such as activity management, Binder, Dalvik, resources, and memory. Active CPU and Perfetto recordings are stopped when PerfSight exits or loses its adb connection; a short device-side lease also stops and cleans abandoned recordings after host loss. Interrupted recordings are not recovered in a later run.

## More Docs

- [Documentation Index](docs/README.md)
- [Leak Capture Design](docs/leak_capture_design.md)
- [NPM Architecture](docs/npm_architecture.md)
- [Product Notes](docs/product.md)
- [APK Artifact Analysis](docs/apk_artifact_analysis.md)
- [Development and Maintenance](docs/development_maintenance.md)
