import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { inspectApk } from '../src/artifact/apk-inspector.js';
import { compareApks } from '../src/artifact/apk-compare.js';
import { parseArgs, printHelp } from '../src/cli/args.js';
import { parseAndroidManifest } from '../src/artifact/manifest.js';
import { runArtifact } from '../src/app/run-artifact.js';
import { renderArtifactHtml, renderArtifactMarkdown } from '../src/artifact/report.js';

test('inspectApk builds an SDK-free static report from an APK archive', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perfsight-artifact-'));
  try {
    const apk = path.join(directory, 'app.apk');
    await writeFile(apk, makeZip({
      'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app" android:versionName="1.0" android:versionCode="1"><uses-sdk android:minSdkVersion="26" android:targetSdkVersion="35"/><uses-permission android:name="android.permission.CAMERA"/><application android:debuggable="true"><activity android:name=".MainActivity" android:exported="true"/></application></manifest>'),
      'classes.dex': makeDex(10, 4, 3, 8, 12, 2),
      'assets/model.bin': Buffer.alloc(2048)
    }));
    const result = await inspectApk(apk);
    assert.equal(result.manifest.packageName, 'com.example.app');
    assert.equal(result.manifest.versionName, '1.0');
    assert.equal(result.manifest.minSdk, '26');
    assert.match(result.manifest.xml, /<activity android:name="\.MainActivity" android:exported="true"\/>/);
    assert.deepEqual(result.permissions.dangerous, ['android.permission.CAMERA']);
    assert.equal(result.dex[0].methods, 12);
    assert.ok(result.findings.some((item) => item.code === 'debuggable'));
    assert.ok(result.composition.files.some((item) => item.path === '/assets/model.bin'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('compareApks reports size, manifest, and permission changes', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perfsight-artifact-'));
  try {
    const oldApk = path.join(directory, 'old.apk'); const newApk = path.join(directory, 'new.apk');
    await writeFile(oldApk, makeZip({ 'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app"><application/></manifest>'), 'assets/a.bin': Buffer.alloc(10) }));
    await writeFile(newApk, makeZip({ 'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app"><uses-permission android:name="android.permission.CAMERA"/><application><service android:name=".Sync" android:exported="true"/></application></manifest>'), 'assets/a.bin': Buffer.alloc(100), 'assets/b.bin': Buffer.alloc(50) }));
    const result = compareApks(await inspectApk(oldApk), await inspectApk(newApk));
    assert.equal(result.manifest.permissions.added[0], 'android.permission.CAMERA');
    assert.ok(result.files.some((item) => item.path === '/assets/b.bin' && item.change === 'added'));
    assert.ok(result.manifest.findings.some((item) => item.code === 'exported-component-added'));
    assert.ok(result.findings.every((item) => item.code !== 'exported-component'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('comparison report aligns version attribute headers with numeric values', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perfsight-artifact-'));
  try {
    const oldApk = path.join(directory, 'old.apk'); const newApk = path.join(directory, 'new.apk');
    await writeFile(oldApk, makeZip({ 'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app" android:versionCode="1"><application/></manifest>') }));
    await writeFile(newApk, makeZip({ 'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app" android:versionCode="2"><application/></manifest>') }));
    const result = compareApks(await inspectApk(oldApk), await inspectApk(newApk));
    assert.match(renderArtifactHtml(result), /<th class="num">旧<\/th><th class="num">新<\/th>/);
    assert.match(renderArtifactMarkdown(result), /🟢 Added · 🔴 Removed · 🟠 Modified/);
    assert.match(renderArtifactMarkdown(result), /🟠~ versionCode/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('artifact CLI arguments and help stay discoverable', () => {
  const parsed = parseArgs(['artifact', 'compare', 'old.apk', 'new.apk', '--mode', 'web', '--open']);
  assert.equal(parsed.command, 'artifact');
  assert.equal(parsed.artifactAction, 'compare');
  assert.deepEqual(parsed.artifactInputs, ['old.apk', 'new.apk']);
  assert.equal(parsed.options.open, true);
  let output = ''; printHelp({ write(value) { output += value; } }, 'artifact');
  assert.match(output, /does not require adb, Android SDK, or Java/);
  assert.match(output, /--open/);
});

test('manifest parser includes SDK-qualified permissions', () => {
  const manifest = parseAndroidManifest(Buffer.from('<manifest package="com.example.app"><uses-permission-sdk-23 android:name="android.permission.POST_NOTIFICATIONS"/><application/></manifest>'));
  assert.deepEqual(manifest.permissions, ['android.permission.POST_NOTIFICATIONS']);
});

test('artifact runner writes text, JSON, and offline HTML reports', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'perfsight-artifact-'));
  try {
    const apk = path.join(directory, 'app.apk');
    await writeFile(apk, makeZip({ 'AndroidManifest.xml': Buffer.from('<manifest package="com.example.app"><application/></manifest>') }));
    let output = '';
    const result = await runArtifact({
      action: 'inspect',
      inputs: { current: apk },
      options: { 'output-dir': directory, mode: 'text' },
      output: { write(value) { output += value; } }
    });
    assert.match(output, /Package: com\.example\.app/);
    assert.match(await readFile(result.jsonPath, 'utf8'), /apk-inspection/);
    assert.match(await readFile(result.reportJsonPath, 'utf8'), /"manifest_summary"/);
    assert.match(await readFile(result.markdownPath, 'utf8'), /# APK Report/);
    assert.match(await readFile(result.textPath, 'utf8'), /Top files/);
    const html = await readFile(result.htmlPath, 'utf8');
    assert.match(html, /包体积/);
    assert.match(html, /权限/);
    assert.match(html, /清单/);
    assert.match(html, /完整 AndroidManifest\.xml/);
    assert.match(html, /class="manifest-details"/);
    assert.match(html, /&lt;manifest package=&quot;com\.example\.app&quot;&gt;/);
    assert.match(html, /<h1>com\.example\.app<\/h1>/);
    assert.match(html, /<h2><span class="n">三<\/span>权限<\/h2>/);
    assert.doesNotMatch(html, /id="files"/);
    assert.doesNotMatch(html, /由 PerfSight 本地 APK 分析生成/);
    assert.doesNotMatch(html, /application \/ 版本属性变更/);
    assert.doesNotMatch(html, /组件增减与属性修改/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

function makeDex(strings, types, protos, fields, methods, classes) {
  const buffer = Buffer.alloc(112); buffer.write('dex\n035\0');
  buffer.writeUInt32LE(strings, 56); buffer.writeUInt32LE(types, 64); buffer.writeUInt32LE(protos, 72);
  buffer.writeUInt32LE(fields, 80); buffer.writeUInt32LE(methods, 88); buffer.writeUInt32LE(classes, 96); return buffer;
}

function makeZip(files) {
  const locals = []; const centrals = []; let offset = 0;
  for (const [name, data] of Object.entries(files)) {
    const nameBytes = Buffer.from(name); const local = Buffer.alloc(30 + nameBytes.length + data.length);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26); nameBytes.copy(local, 30); data.copy(local, 30 + nameBytes.length);
    const central = Buffer.alloc(46 + nameBytes.length); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28); central.writeUInt32LE(offset, 42); nameBytes.copy(central, 46);
    locals.push(local); centrals.push(central); offset += local.length;
  }
  const directory = Buffer.concat(centrals); const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(centrals.length, 8); end.writeUInt16LE(centrals.length, 10); end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16); return Buffer.concat([...locals, directory, end]);
}
