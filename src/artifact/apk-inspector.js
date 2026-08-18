import { basename } from 'node:path';
import { createHash } from 'node:crypto';
import { parseAndroidManifest } from './manifest.js';
import { readZipArchive } from './zip-reader.js';

const DANGEROUS_PERMISSIONS = new Set([
  'android.permission.CAMERA', 'android.permission.RECORD_AUDIO', 'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.ACCESS_COARSE_LOCATION', 'android.permission.ACCESS_BACKGROUND_LOCATION', 'android.permission.READ_CONTACTS',
  'android.permission.WRITE_CONTACTS', 'android.permission.READ_PHONE_STATE', 'android.permission.CALL_PHONE',
  'android.permission.READ_SMS', 'android.permission.SEND_SMS', 'android.permission.RECEIVE_SMS',
  'android.permission.READ_CALENDAR', 'android.permission.WRITE_CALENDAR', 'android.permission.READ_MEDIA_IMAGES',
  'android.permission.READ_MEDIA_VIDEO', 'android.permission.READ_MEDIA_AUDIO', 'android.permission.POST_NOTIFICATIONS',
  'android.permission.SYSTEM_ALERT_WINDOW', 'android.permission.REQUEST_INSTALL_PACKAGES', 'android.permission.MANAGE_EXTERNAL_STORAGE'
]);

export async function inspectApk(filePath) {
  const archive = await readZipArchive(filePath);
  const source = archive.bytes;
  const manifestBytes = archive.readEntry('AndroidManifest.xml');
  if (!manifestBytes) throw new Error('invalid APK: AndroidManifest.xml is missing');
  const manifest = parseAndroidManifest(manifestBytes);
  const files = archive.entries.filter((entry) => !entry.isDirectory).map((entry) => ({
    path: `/${entry.name}`,
    archive_bytes: entry.compressedSize,
    unpacked_bytes: entry.uncompressedSize,
    compression: entry.method === 0 ? 'stored' : entry.method === 8 ? 'deflate' : `zip-${entry.method}`
  }));
  const dex = files.filter((item) => /^\/classes\d*\.dex$/.test(item.path)).map((item) => ({ path: item.path, ...readDexSummary(archive.readEntry(item.path.slice(1))) }));
  const nativeLibraries = files.filter((item) => /^\/lib\/[^/]+\/[^/]+\.so$/.test(item.path)).map((item) => ({
    path: item.path, abi: item.path.split('/')[2], archive_bytes: item.archive_bytes, unpacked_bytes: item.unpacked_bytes
  }));
  const composition = buildComposition(files);
  const permissions = classifyPermissions(manifest.permissions);
  const findings = buildFindings(manifest, permissions);
  return {
    schema_version: 1,
    kind: 'apk-inspection',
    generated_at: new Date().toISOString(),
    source: { path: filePath, name: basename(filePath), sha256: createHash('sha256').update(source).digest('hex'), apk_file_bytes: source.length },
    manifest,
    composition,
    dex,
    native_libraries: nativeLibraries.sort((a, b) => b.archive_bytes - a.archive_bytes),
    permissions,
    findings
  };
}

function buildComposition(files) {
  const directories = new Map();
  const extensions = new Map();
  for (const file of files) {
    const first = file.path.split('/')[1] || '(root)';
    addSize(directories, `/${first}${file.path.split('/').length > 2 ? '/' : ''}`, file);
    const base = file.path.split('/').at(-1);
    const extension = base.includes('.') ? `.${base.split('.').at(-1).toLowerCase()}` : '(no extension)';
    addSize(extensions, extension, file, true);
  }
  return {
    directories: mapRows(directories),
    extensions: mapRows(extensions, true),
    largest_files: [...files].sort((a, b) => b.archive_bytes - a.archive_bytes).slice(0, 30),
    files
  };
}

function addSize(map, key, file, count = false) {
  const value = map.get(key) || { name: key, archive_bytes: 0, unpacked_bytes: 0, count: 0 };
  value.archive_bytes += file.archive_bytes;
  value.unpacked_bytes += file.unpacked_bytes;
  value.count += 1;
  map.set(key, value);
}
function mapRows(map, includeCount = false) { return [...map.values()].sort((a, b) => b.archive_bytes - a.archive_bytes).map((row) => includeCount ? row : ({ name: row.name, archive_bytes: row.archive_bytes, unpacked_bytes: row.unpacked_bytes })); }

function classifyPermissions(all) {
  const dangerous = []; const normal = []; const custom = [];
  for (const permission of all) {
    if (DANGEROUS_PERMISSIONS.has(permission)) dangerous.push(permission);
    else if (permission.startsWith('android.permission.')) normal.push(permission);
    else custom.push(permission);
  }
  return { all, dangerous, normal, custom };
}

function buildFindings(manifest, permissions) {
  const app = manifest.application;
  const findings = [];
  if (isTrue(app['android:debuggable'])) findings.push(finding('high', 'debuggable', 'debuggable=true: do not ship this APK to production'));
  if (isTrue(app['android:testOnly'])) findings.push(finding('high', 'test-only', 'testOnly=true: this APK is marked for testing'));
  if (isTrue(app['android:usesCleartextTraffic'])) findings.push(finding('medium', 'cleartext-traffic', 'usesCleartextTraffic=true: cleartext HTTP traffic is allowed'));
  for (const component of manifest.components.filter((item) => isTrue(item.exported))) findings.push(finding('medium', 'exported-component', `exported ${component.type}: ${component.name}`));
  for (const permission of permissions.dangerous) findings.push(finding('medium', 'sensitive-permission', `sensitive permission: ${permission}`));
  return findings;
}
function finding(level, code, message) { return { level, code, message }; }
function isTrue(value) { return String(value).toLowerCase() === 'true'; }

function readDexSummary(buffer) {
  if (!buffer || buffer.length < 112 || buffer.subarray(0, 3).toString('ascii') !== 'dex') return { valid: false };
  return {
    valid: true,
    strings: buffer.readUInt32LE(56), types: buffer.readUInt32LE(64), protos: buffer.readUInt32LE(72),
    fields: buffer.readUInt32LE(80), methods: buffer.readUInt32LE(88), classes: buffer.readUInt32LE(96)
  };
}
