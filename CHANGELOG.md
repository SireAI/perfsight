# Changelog

All notable changes to this project will be documented in this file.

The format is based on Keep a Changelog.
## [Unreleased]

### Added

### Changed

### Fixed

## [0.4.2] - 2026-12-14

### Added

- Select Activity Gap, Java Heap Watermark, or both with `--leak-rules` in text and web modes.

### Changed

### Fixed

- Distinguish disabled leak rules from normal results and preserve high-confidence status when the other rule is only suspected.

## [0.4.1] - 2026-12-14

### Added

### Changed

- Default monitoring interval is now 1 second, and cached `dumpsys meminfo` samples no longer advance structure-rule streaks.
- Automatic memory captures require a fresh successful meminfo refresh, avoiding triggers from stale cached data.

### Fixed

## [0.4.0] - 2026-12-04

### Added

- Capture Perfetto ART Heap Graph snapshots for profileable applications, including automatic leak-triggered capture and Web download.

### Changed

- Memory captures now default to Perfetto Heap Graph; use `--heap-format hprof` for traditional HPROF snapshots.
- Dump hooks receive the capture path and format in addition to the existing HPROF argument.

### Fixed

- Open Heap Graph snapshots from the Web capture history in Perfetto UI.

## [0.3.8] - 2026-08-18

### Added

### Changed

### Fixed

- APK analysis no longer rejects large DEX entries, avoiding false failures on production classes.dex files

## [0.3.7] - 2026-08-18

### Added

- SDK-free APK artifact inspection and comparison through `perfsight artifact inspect` and `perfsight artifact compare`
- Offline HTML, Markdown, and automation-oriented JSON reports for APK analysis
- Expandable readable AndroidManifest.xml view and `--open` support for generated APK reports

### Changed

- APK comparison reports now highlight additions, removals, and modifications with visual status markers

### Fixed

- APK inspection no longer keeps two full copies of a large APK in memory
- Browser launch failures for APK report opening no longer interrupt analysis

## [0.3.6] - 2026-08-12

### Added

### Changed

### Fixed

- Web UI now states that HPROF memory dumps require either a debuggable app or a rooted device; profileable-only apps remain unsupported for heap dumps

## [0.3.5] - 2026-08-12

### Added

- Web CPU recording now probes device capability after the target app starts, without launching the app
- Perfetto cold-start traces now capture global Android categories including activity management, Binder, Dalvik, resources, and memory

### Changed

- simpleperf CPU recording now prefers device-shell `record --app <package> -e task-clock:u -g`
- Web profileability status now reflects the effective simpleperf probe result instead of PackageManager metadata

### Fixed

- Perfetto trace ranges are rendered alongside CPU recording ranges in the live App CPU trend

## [0.3.4] - 2026-08-12

### Added

- Perfetto Trace can start before the target app process exists, so app launch behavior can be captured

### Changed

- pre-launch Perfetto artifacts use a `pending` name and retain a null app PID in their manifest

### Fixed

- Web UI and interactive text mode no longer reject Start Trace when the app has no running main process

## [0.3.3] - 2026-07-14

### Added

- Perfetto App Trace recording in Web and interactive text mode, with target-app frame, rendering, input, scheduling, and CPU-frequency signals
- Interactive text-mode controls for Perfetto Trace, simpleperf CPU recording, and manual HPROF capture

### Changed

- text mode is quiet by default; `--show-samples` enables periodic sample output

### Fixed

- recording leases now use process-list checks on device builds where `kill -0` cannot reliably observe live recorders
- shutdown and adb-disconnect cleanup stop active simpleperf and Perfetto recordings before removing device-side temporary artifacts

## [0.3.2] - 2026-07-10

### Added

- Chinese intro document covering positioning, quick start, and detailed usage

### Changed

- CPU recording now prefers profileable `run-as ... simpleperf record -p <pid>` capture and app-private export on restricted user builds
- Web UI now opens CPU traces in a dedicated new window flow with a pending page and inline manifest guidance for `profileable`

### Fixed

- app-private `perf.data` export no longer corrupts recordings before Gecko profile conversion
- CPU trace opening no longer replaces the main dashboard or leaves the pending page behind after successful handoff
- release docs and handoff notes now match the current CPU recording implementation

## [0.3.1] - 2026-06-08

### Added

- `--quiet-samples` for quieter text-mode runs while keeping automatic dump events visible

### Changed

- documented npm argument forwarding with a second `--` and refreshed text-mode usage examples

### Fixed

- CLI argument parsing now ignores npm's argument separator so forwarded `--output-dir` and similar flags work correctly
- local `output/` runs are now ignored by git

## [0.3.0] - 2026-06-08

### Added

- package-scoped session output layout with `--reset-output-dir` cleanup support
- CPU recording export history and direct artifact download entries in the Web UI
- concise CLI recovery guidance for adb disconnects and occupied Web UI ports
- prepack cleanup for Python cache artifacts before npm packaging
- separate user-facing README and contributor maintenance docs

### Changed

- side-panel dump and CPU recording presentation now truncates long filenames and uses bounded scroll areas
- runtime logs are now grouped by package under `logs/<package>/`
- startup output now shows session and CPU recording artifact locations

### Fixed

- Web UI startup now handles occupied ports without crashing into a raw Node stack trace
- npm dry-run packaging no longer picks up local Python bytecode caches from the workspace

## [0.2.0] - 2026-06-05

### Added

- npm publish metadata for GitHub and npm registry delivery
- release workflow commands for status, prepare, preflight, pack, publish, and tag
- Web UI manual CPU recording with device-side simpleperf and Firefox Profiler export
- dump hook support for running shell automation after automatic or manual heap dumps
- bundled simpleperf Gecko conversion runtime for macOS npm installs
- device CPU core count and frequency summary in the Web UI

### Changed

- aligned repository packaging docs with a formal npm release flow
- refactored command structure into text and web modes with focused help topics
- simplified leak-capture options and removed deprecated Java heap trend parameters
- improved Web UI layout, reconnect handling, dump states, notifications, and runtime logging

### Fixed

- automatic/manual dump state sync after device reconnects
- npm package contents no longer include vendored Python cache directories
