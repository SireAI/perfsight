# Handoff

## Current State

- Memory captures default to Perfetto Heap Graph; `--heap-format hprof` selects HPROF. Heap Graph validates target PID and chunk sequencing but does not validate all trace data-loss conditions.
- Default monitoring interval is now 1 second. Structure-rule streaks only advance on a new `meminfo_refresh_id`, preventing cached `dumpsys meminfo` samples from causing false high-confidence states.
- Automatic captures now require a fresh successful meminfo refresh. This change has unit coverage but still needs a connected-device sampling and capture regression test.
- Device validation: on Xiaomi 2410DPN6CC / Android 16 / API 36, `text com.mi.car.mobile --capture memory` exported a target-PID Heap Graph successfully. Android 11 timing, Web capture and HPROF fallback have not been retested on-device for this change.

- npm package skeleton exists with `@sireai/perfsight` metadata
- CLI entrypoint is `bin/perfsight.js`
- source is split into Node.js ESM modules under `src/`
- leak detection is structure + Java Heap watermark based
- deprecated Java Heap trend-window CLI options have been removed
- legacy Python implementation remains under `tools/adb_perf_watch.py`
- generated sample data exists under `data/` and is excluded from package publishing

## Recently Landed

- `--leak-rules` selects Activity Gap, Java Heap Watermark, or both (default) without changing the `--enable-leak-capture` opt-in. Regression tests cover CLI configuration, single-rule isolation, the combined trigger, and meminfo deduplication with structure disabled.
- Rule-selection review added explicit disabled states, fixed high-confidence status precedence, and verified HPROF rule attribution. All 68 tests and the package dry run passed. On Pixel 10 Pro (Android 17 / API 37), Activity Gap-only mode ignored a deliberately low Java threshold; Java Heap Watermark-only mode produced a Heap Graph with 336,916 objects and tagged the structure rule disabled in the CSV and capture metadata.

- APK First artifact analysis now runs locally through `perfsight artifact inspect <apk>` and `perfsight artifact compare <old> <new>`. It does not require adb, Android SDK, or Java. The first scope covers ZIP composition, binary/text Manifest metadata, permissions, component changes, basic DEX ID counts, HTML/Markdown/JSON reports, readable full Manifest output, and an optional `--open` browser handoff.

- Web CPU recording performs a one-second device-side capability probe on initial device connection and reconnect only after the target app is running. Probe files are deleted and never exported; PackageManager profileable remains diagnostic-only.

- npm package architecture was introduced
- local Web server and lightweight Web UI were added
- CSV writer, session meta, offline report, and HPROF capture modules were added
- Node tests cover leak watermark/structure decisions and meminfo parsing
- `docs/npm_architecture.md`, `docs/leak_capture_design.md`, and README were aligned with npm direction
- this harness was added to guide future AI-driven work
- simpleperf recording now prefers device-shell `simpleperf record --app <package> -e task-clock:u -g`; app-private and PID recording plans remain fallbacks.
- app-private `perf.data` export now uses `adb exec-out run-as ... base64` decoding locally, which restored valid Gecko profile generation on `2210132C / Android 16 / user`
- Web mode now includes device-native Perfetto App Trace recording. It writes target-app responsiveness traces under `perfetto/<package>/`, opens them in Perfetto UI, and uses a device lease plus shutdown cleanup to avoid abandoned recordings.
- Text mode exposes the same manual capture lifecycle from an interactive terminal with `T/C/D/H/Q`; redirected output and CI remain non-interactive.
- Manual device validation on `Xiaomi 2410DPN6CC / Android 16 / API 36` confirmed Perfetto Start -> Stop: the Web API entered recording state, exported a 38 MB trace, and removed the device-side temporary trace.
- Manual device validation on `Xiaomi 2410DPN6CC / Android 16 / API 36` confirmed automated text capture: `--capture trace --duration 2` exported an 8 MB Perfetto trace, config, manifest, session report, and runtime log before exiting.
- One-shot text automation accepts `--capture memory|cpu|trace`; CPU and Trace share `--duration`, and shutdown interrupts the wait so device-side recording cleanup begins promptly.
- Perfetto Start Trace no longer requires a running app process. Pre-launch traces use a `pending` artifact name and retain a null app PID until the trace is exported.

## Open Work

- run end-to-end validation on a connected Android device
- validate Web mode with real samples and manual dump
- validate HPROF capture for debuggable and/or rooted targets
- improve adb/package-not-found diagnostics after observing real failures
- decide when or whether to retire the Python reference implementation

## Current Risks

- APK artifact analysis explicitly rejects ZIP64 archives. Its Android binary XML behavior was validated with the `com.mi.car.mobile` 2.8.19 release APKs from 2026-08-03 and 2026-08-17; a checked-in binary APK fixture is still intentionally avoided to keep the package/repository lightweight.

- Perfetto Start -> Stop has device validation; broader long-running text/Web sampling and HPROF capture coverage still needs device validation
- Android `dumpsys meminfo` formatting can vary across OS/device versions
- HPROF capture availability depends on debuggable/root capability
- Web UI is intentionally lightweight and may need UX hardening after real use
- npm package name `@perfsight/cli` may need registry ownership/namespace confirmation before publishing
- simpleperf behavior still varies by device build; rooted shell `-p <pid>` and profileable `run-as -p <pid>` paths should both stay covered in validation
- pre-launch Perfetto Trace behavior has unit coverage but needs a connected-device Start -> Stop validation

## Validation Baseline

- `npm run check`
- `npm test`
- `npm run smoke`
- `npm pack --dry-run --cache /private/tmp/perfsight-npm-cache`

## Last Known Validation

- syntax check passed
- unit tests passed
- CLI help smoke passed
- package dry-run passed with a clean tarball
- APK artifact analysis validation passed: `npm run verify` (53 tests) and `npm run pack:dry`; no Android device was connected for a real APK smoke test.
- APK artifact analysis real-input validation passed: both 281-283 MB `com.mi.car.mobile` release APKs parsed binary Manifest, 14 DEX files, archive composition, and comparison output. The comparison reported a +1.43 MB APK delta, no permission changes, and one new exported receiver.
- manual device validation on `2210132C / Android 16 / user` confirmed:
  - `run-as <package> simpleperf record -p <pid> -e task-clock:u -f 99 -g -o <file>` records successfully
  - `run-as <package> kill -INT <simpleperf-pid>` finalizes the file successfully
  - `adb exec-out run-as <package> cat <file>` corrupted the pulled binary on this device
  - `adb exec-out run-as <package> sh -c "base64 <file>"` decoded locally preserves a valid `perf.data`
  - the bundled Gecko converter then generates a valid `.gecko-profile.json`
- manual device validation on `Xiaomi 24129RT7CC / Android 16 / API 36` confirmed the preferred shell `--app` strategy: a 3-second PerfSight CPU capture exported a 2.2 MB `perf.data` and a 1.1 MB Gecko profile without root or `run-as`.
- manual Web validation on `Xiaomi 24129RT7CC / Android 16 / API 36` confirmed the automatic one-second CPU capability probe: it completed in about two seconds, reported `available`, and removed its device-side temporary file.
- manual Web validation on `Xiaomi 24129RT7CC / Android 16 / API 36` confirmed Perfetto Start -> Stop after the recording-range UI update; the active trace state carried its start time and the trace exported successfully.
- manual cold-start validation on `Xiaomi 24129RT7CC / Android 16 / API 36` confirmed: with the App stopped, PerfSight started a pending Perfetto trace, then launcher-started the App and exported a 30 MB trace containing `Start proc`, Splash Screen, APK/ODEX/VDEX open, and memory prefetch events for `com.mi.car.mobile`.

## Next Entry Point

1. read `harness/AGENTS.md`
2. run the validation baseline
3. if a device is connected, run `node ./bin/perfsight.js text <package>`
4. continue from `harness/TASK_PLAN.md`
