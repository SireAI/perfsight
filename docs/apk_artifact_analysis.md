# APK Artifact Analysis

PerfSight can inspect or compare local APK files without adb, Android SDK, or Java.

## Commands

```bash
perfsight artifact inspect app-release.apk
perfsight artifact inspect app-release.apk --open
perfsight artifact compare previous.apk current.apk
perfsight artifact compare previous.apk current.apk --open
perfsight artifact inspect app-release.apk --mode web
perfsight artifact compare previous.apk current.apk --mode web --port 9000
```

`inspect` reports package metadata, APK archive composition, largest files, sensitive permissions, components, basic DEX ID counts, native libraries, and security findings. `compare` reports APK file-size deltas, changed archive entries, permission changes, component changes, and selected application attribute changes.

## Output

```text
data/artifacts/
  inspect/<apk-name>/
    analysis.json
    report.json
    report.md
    report.txt
    report.html
  compare/<previous>__<current>/
    analysis.json
    report.json
    report.md
    report.txt
    report.html
```

`analysis.json` is the complete, low-level analysis result used by text and Web views. `report.json` is the stable automation-oriented report, with `meta`, `composition`, `permissions`, `anomalies`, and (in compare mode) `diff`, aligned with the legacy report shape. `report.md` is the readable report suitable for review systems; `report.txt` remains the concise console-oriented summary. `archive_bytes` is the ZIP entry compressed size; `apk_file_bytes` is the complete APK file size including archive metadata and signing data.

The offline HTML report focuses on the overview, package-size changes, permissions, and Manifest. Its Manifest section includes an expandable, readable `AndroidManifest.xml` view. Detailed archive entry changes remain available in `analysis.json` and `report.txt` for automation and follow-up analysis.

Use `--open` to open the generated offline `report.html` after analysis. With `--mode web --open`, PerfSight opens the local Web report instead.

## Scope

This release supports `.apk` files. It reads ZIP metadata, Android binary XML, and DEX headers locally. AAB module/protobuf analysis, resources.arsc browsing, Smali disassembly, mapping-assisted symbol analysis, and ELF alignment checks are intentionally out of scope for now.

## Safety

PerfSight limits inspected ZIP entry count and validates ZIP structure. It does not extract APK contents to the output directory.
