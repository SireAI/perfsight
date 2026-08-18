export function compareApks(previous, current) {
  const previousFiles = new Map(previous.composition.files.map((file) => [file.path, file]));
  const currentFiles = new Map(current.composition.files.map((file) => [file.path, file]));
  const paths = new Set([...previousFiles.keys(), ...currentFiles.keys()]);
  const files = [...paths].map((path) => {
    const before = previousFiles.get(path) || emptyFile(path);
    const after = currentFiles.get(path) || emptyFile(path);
    return { path, before_archive_bytes: before.archive_bytes, after_archive_bytes: after.archive_bytes, delta_archive_bytes: after.archive_bytes - before.archive_bytes, change: !previousFiles.has(path) ? 'added' : !currentFiles.has(path) ? 'removed' : before.archive_bytes === after.archive_bytes ? 'unchanged' : 'modified' };
  }).filter((item) => item.change !== 'unchanged').sort((a, b) => Math.abs(b.delta_archive_bytes) - Math.abs(a.delta_archive_bytes));
  const manifest = compareManifest(previous.manifest, current.manifest);
  return {
    schema_version: 1,
    kind: 'apk-comparison',
    generated_at: new Date().toISOString(),
    previous: summary(previous), current: summary(current),
    size: { before_apk_file_bytes: previous.source.apk_file_bytes, after_apk_file_bytes: current.source.apk_file_bytes, delta_apk_file_bytes: current.source.apk_file_bytes - previous.source.apk_file_bytes },
    report: {
      previous: reportSummary(previous),
      current: reportSummary(current)
    },
    files,
    manifest,
    findings: [...current.findings.filter((item) => ['debuggable', 'test-only', 'cleartext-traffic'].includes(item.code)), ...manifest.findings]
  };
}

function summary(analysis) { return { name: analysis.source.name, sha256: analysis.source.sha256, package_name: analysis.manifest.packageName, version_name: analysis.manifest.versionName, version_code: analysis.manifest.versionCode, min_sdk: analysis.manifest.minSdk, target_sdk: analysis.manifest.targetSdk }; }
function reportSummary(analysis) {
  return {
    composition: {
      directories: analysis.composition.directories,
      extensions: analysis.composition.extensions,
      largest_files: analysis.composition.largest_files
    },
    permissions: analysis.permissions,
    components: componentCounts(analysis.manifest.components),
    dex: {
      files: analysis.dex.length,
      methods: analysis.dex.reduce((total, item) => total + Number(item.methods || 0), 0),
      fields: analysis.dex.reduce((total, item) => total + Number(item.fields || 0), 0)
    }
  };
}
function componentCounts(components) {
  return Object.fromEntries(['activity', 'activity-alias', 'service', 'receiver', 'provider'].map((type) => [type, components.filter((item) => item.type === type).length]));
}
function emptyFile(path) { return { path, archive_bytes: 0 }; }
function compareManifest(before, after) {
  const permissions = setDiff(before.permissions, after.permissions);
  const beforeComponents = new Map(before.components.map((item) => [item.name, item]));
  const afterComponents = new Map(after.components.map((item) => [item.name, item]));
  const components = { added: [], removed: [], modified: [] };
  for (const [name, component] of afterComponents) {
    if (!beforeComponents.has(name)) components.added.push(component);
    else for (const field of ['exported', 'permission', 'launchMode']) if (beforeComponents.get(name)[field] !== component[field]) components.modified.push({ name, type: component.type, field, before: beforeComponents.get(name)[field], after: component[field] });
  }
  for (const [name, component] of beforeComponents) if (!afterComponents.has(name)) components.removed.push(component);
  const attributes = {};
  for (const field of ['versionName', 'versionCode', 'minSdk', 'targetSdk']) if (before[field] !== after[field]) attributes[field] = { before: before[field], after: after[field] };
  for (const field of ['android:debuggable', 'android:testOnly', 'android:usesCleartextTraffic', 'android:allowBackup']) if ((before.application[field] ?? null) !== (after.application[field] ?? null)) attributes[field] = { before: before.application[field] ?? null, after: after.application[field] ?? null };
  const findings = [];
  for (const permission of permissions.added.filter((item) => item.startsWith('android.permission.'))) findings.push({ level: 'medium', code: 'permission-added', message: `permission added: ${permission}` });
  for (const component of components.added.filter((item) => String(item.exported).toLowerCase() === 'true')) findings.push({ level: 'high', code: 'exported-component-added', message: `new exported ${component.type}: ${component.name}` });
  return { permissions, components, attributes, current_xml: after.xml, findings };
}
function setDiff(before, after) { const oldSet = new Set(before); const newSet = new Set(after); return { added: [...newSet].filter((item) => !oldSet.has(item)).sort(), removed: [...oldSet].filter((item) => !newSet.has(item)).sort() }; }
