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

Start from a clean artifact set for the current package:

```bash
perfsight text com.mi.car.mobile --output-dir ./data --reset-output-dir
```

Show periodic CPU/PSS sample lines in text mode:

```bash
perfsight text com.mi.car.mobile --enable-leak-capture --show-samples
```

When text mode runs in an interactive terminal, press `T` to start/stop a Perfetto trace, `C` for a CPU profile, `D` for a manual HPROF dump, `H` for status, or `Q` to stop safely. These controls are disabled for redirected output and CI runs.

### Automation Capture

Use one option for unattended artifact capture. Each command waits for a running app process, saves its artifact, then exits:

```bash
perfsight text com.example.app --capture memory --output-dir ./artifacts
perfsight text com.example.app --capture cpu --duration 30 --output-dir ./artifacts
perfsight text com.example.app --capture trace --duration 15 --output-dir ./artifacts
```

`memory` writes an HPROF and requires a debuggable app or rooted device. `cpu` records simpleperf and requires a profileable app or rooted device. `trace` records a device-native Perfetto app-responsiveness trace. `--duration` defaults to 30 seconds for CPU and Perfetto captures.
`--capture` is a one-shot operation and cannot be combined with `--enable-leak-capture`.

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
  captures/<package>/
  simpleperf/<package>/
  perfetto/<package>/
  logs/<package>/
```

`--reset-output-dir` clears the current package's existing `sessions`, `captures`, `simpleperf`, `perfetto`, and `logs` artifacts before a new run.

Text mode is quiet by default and prints startup, capture, dump, error, and exit events. Use `--show-samples` when you also want each periodic CPU/PSS sample line.

## Web UI Features

- live App CPU chart
- live Total PSS and composition chart
- manual `Dump Memory`
- manual simpleperf `Start Recording` / `Stop Recording`
- manual Perfetto `Start Trace` / `Stop Trace` for app responsiveness timelines, including before the app process starts
- automatic leak-triggered dump capture
- reconnect-aware device state

On macOS, PerfSight bundles the simpleperf Gecko conversion runtime used to open CPU recordings in Firefox Profiler. Other hosts fall back to a local Android NDK simpleperf install when available.
For debuggable/profileable apps on restricted user builds, PerfSight prefers `run-as <package> simpleperf record -p <pid> -e task-clock:u -f 99 -g`, then exports the app-private `perf.data` through `adb exec-out` for local Gecko profile conversion.
Perfetto uses the device-provided binary and records target-app trace markers, scheduling, CPU frequency, UI, graphics, input, and Android 12+ frame timing. Active CPU and Perfetto recordings are stopped when PerfSight exits or loses its adb connection; a short device-side lease also stops and cleans abandoned recordings after host loss. Interrupted recordings are not recovered in a later run.

## More Docs

- [Documentation Index](docs/README.md)
- [Leak Capture Design](docs/leak_capture_design.md)
- [NPM Architecture](docs/npm_architecture.md)
- [Product Notes](docs/product.md)
- [Development and Maintenance](docs/development_maintenance.md)
