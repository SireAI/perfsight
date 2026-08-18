# Development and Maintenance

This document is for contributors and maintainers. End users should start from the repository [README](/Users/sire/develop/project/perfsight/README.md).

## Local Development

Run from source:

```bash
npm run text -- com.mi.car.mobile
npm run web -- com.mi.car.mobile
npm run artifact -- inspect app-release.apk
npm run artifact -- inspect app-release.apk --open
npm run artifact -- compare previous.apk current.apk --mode web
```

With leak capture:

```bash
npm run text -- com.mi.car.mobile --enable-leak-capture
npm run web -- com.mi.car.mobile --enable-leak-capture
```

Forward extra CLI options through npm with a second `--`:

```bash
npm run text -- com.mi.car.mobile --enable-leak-capture -- --output-dir /tmp/perfsight-output --show-samples
```

Helpful command topics:

```bash
npm run help
npm run help:text
npm run help:web
npm run help -- artifact
npm run help:leak
npm run help:version
npm run help:upgrade
```

## Common CLI Notes

Useful options:

- `--interval`
- `--pss-interval`
- `--serial`
- `--output-dir`
- `--reset-output-dir`
- `--show-samples`
- `--capture memory|cpu|trace`
- `--duration`
- `--enable-leak-capture`
- `--dump-hook`

Web-only options:

- `--host`
- `--port`
- `--history-size`

Leak-capture options:

- `--leak-java-max-heap-mb`
- `--leak-java-watch-ratio`
- `--leak-java-dump-ratio`
- `--leak-dump-threshold-mb`
- `--leak-cooldown-sec`
- `--leak-max-dumps-per-pid`
- `--leak-max-dumps-per-session`
- `--leak-dump-dir`

## Runtime Output

PerfSight writes managed artifacts under `output-dir/`:

- `sessions/<package>/<timestamp>/samples.csv`
- `sessions/<package>/<timestamp>/session.json`
- `sessions/<package>/<timestamp>/report.html`
- `captures/<package>/`
- `simpleperf/<package>/`
- `logs/<package>/`
- `artifacts/inspect/<apk>/`
- `artifacts/compare/<previous>__<current>/`

`--reset-output-dir` removes the current package's managed artifacts before the next run. It does not delete unrelated files under `output-dir`.

`--show-samples` only affects text mode. Periodic sample lines are hidden by default; this option enables them while startup, error, and automatic dump events remain visible in either case.

Runtime logs are retained for seven days.

## APK Artifact Analysis

APK inspection is local and does not need adb, Android SDK, or Java:

```bash
npm run artifact -- inspect app-release.apk
npm run artifact -- inspect app-release.apk --open
npm run artifact -- compare previous.apk current.apk --mode web
```

It writes `analysis.json`, `report.json`, `report.md`, `report.txt`, and `report.html` beneath `artifacts/`. `analysis.json` is the full low-level analysis result; `report.json` is the stable automation report and `report.md` is the readable review report. The offline Web/HTML file focuses on overview, package-size changes, permissions, and Manifest.

## Automation Capture

Use text mode with one concise capture selector for CI or scripts. PerfSight waits for the app process, exports one artifact, and exits:

```bash
perfsight text com.mi.car.mobile --capture memory --output-dir /tmp/perfsight-output
perfsight text com.mi.car.mobile --capture cpu --duration 30 --output-dir /tmp/perfsight-output
perfsight text com.mi.car.mobile --capture trace --duration 15 --output-dir /tmp/perfsight-output
```

`--duration` defaults to 30 seconds and applies to `cpu` and `trace`. Memory capture requires a debuggable app or root. CPU capture uses device-side simpleperf and records its real capability result after the target app starts.
`--capture` cannot be combined with `--enable-leak-capture` because it always exits after one artifact is exported.

## Dump Hook

Dump completion automation can be attached with:

```bash
perfsight text com.mi.car.mobile --enable-leak-capture --dump-hook "/path/to/on_dump.sh"
perfsight web com.mi.car.mobile --enable-leak-capture --dump-hook "python3 /path/to/on_dump.py"
```

Hook arguments include:

- `--event dump_completed|dump_failed`
- `--package <package>`
- `--pid <pid>`
- `--dump-type manual|leak`
- `--manifest <path>`
- `--hprof <path>`
- `--reason <reason>` (repeatable)
- `--error <message>` on failure
- `--runtime-log <path>`

## Verification

Before shipping a change:

```bash
npm run check
npm test
npm run verify
npm run pack:dry
```

## Release Flow

Release helpers:

```bash
npm run release:status
npm run release:prepare -- patch
npm run release:prepare -- minor
npm run release:preflight
npm run release:check
npm run release:pack
npm run release:publish
npm run release:tag
```

Typical latest release flow:

```bash
npm run release:prepare -- minor
npm run release:preflight
npm run release:check
npm run release:pack
npm run release:publish
npm run release:tag
```

Snapshot release flow:

```bash
npm run release:prepare -- snapshot
npm run release:check:snapshot
npm run release:publish:snapshot
```

## Maintenance Notes

- Web reconnect recovery is handled in the main runtime loop in [src/app/run.js](/Users/sire/develop/project/perfsight/src/app/run.js).
- CPU recording uses device-side simpleperf and first attempts `record --app <package> -e task-clock:u -g`; PID-based strategies remain fallbacks in [src/capture/simpleperf-capture.js](/Users/sire/develop/project/perfsight/src/capture/simpleperf-capture.js).
- The Web UI runtime state lives in [src/web/web-state.js](/Users/sire/develop/project/perfsight/src/web/web-state.js).
- The live page is rendered from [src/web/templates.js](/Users/sire/develop/project/perfsight/src/web/templates.js).
- Bundled simpleperf conversion assets live under [src/vendor/simpleperf](/Users/sire/develop/project/perfsight/src/vendor/simpleperf).

## Related Design Docs

- [product.md](/Users/sire/develop/project/perfsight/docs/product.md)
- [npm_architecture.md](/Users/sire/develop/project/perfsight/docs/npm_architecture.md)
- [leak_capture_design.md](/Users/sire/develop/project/perfsight/docs/leak_capture_design.md)
