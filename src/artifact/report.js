import { basename } from 'node:path';

export function renderArtifactText(result) {
  if (result.kind === 'apk-comparison') return renderComparisonText(result);
  const { source, manifest, composition, permissions, dex, findings } = result;
  const lines = [
    `APK: ${source.name}`,
    `Package: ${manifest.packageName || '-'}`,
    `Version: ${manifest.versionName || '-'} (${manifest.versionCode || '-'})`,
    `SDK: min ${manifest.minSdk || '-'} / target ${manifest.targetSdk || '-'}`,
    `APK size: ${formatBytes(source.apk_file_bytes)}`,
    `DEX: ${dex.length} file(s), methods ${sum(dex, 'methods')}, fields ${sum(dex, 'fields')}`,
    `Permissions: ${permissions.all.length} (${permissions.dangerous.length} sensitive)`,
    '', 'Top files:'
  ];
  for (const file of composition.largest_files.slice(0, 10)) lines.push(`  ${formatBytes(file.archive_bytes).padStart(9)}  ${file.path}`);
  lines.push('', 'Findings:');
  if (!findings.length) lines.push('  none');
  else for (const finding of findings) lines.push(`  [${finding.level}] ${finding.message}`);
  return `${lines.join('\n')}\n`;
}

export function buildArtifactReportJson(result) {
  const model = pageModel(result);
  const current = result.kind === 'apk-comparison' ? result.current : result.source;
  const manifest = result.kind === 'apk-comparison' ? result.current : result.manifest;
  const components = model.current.components;
  const report = {
    meta: {
      file: current.name,
      total_raw: model.apkBytes,
      application_id: model.packageName || null,
      version_name: manifest.version_name ?? manifest.versionName ?? null,
      version_code: manifest.version_code ?? manifest.versionCode ?? null,
      min_sdk: manifest.min_sdk ?? result.manifest.minSdk ?? null,
      target_sdk: manifest.target_sdk ?? result.manifest.targetSdk ?? null
    },
    total_raw: model.apkBytes,
    manifest_summary: components,
    composition: {
      by_dir: model.current.composition.directories.map(reportSizeRow),
      by_ext: model.current.composition.extensions.map((item) => ({ ext: item.name, raw: item.archive_bytes, count: item.count })),
      top_files: model.current.composition.largest_files.slice(0, 10).map((item) => ({ path: item.path, raw: item.archive_bytes }))
    },
    permissions: {
      total: model.current.permissions.all.length,
      dangerous: model.current.permissions.dangerous,
      custom: model.current.permissions.custom,
      normal: model.current.permissions.normal,
      all: model.current.permissions.all
    },
    anomalies: model.findings,
    diff: result.kind === 'apk-comparison' ? {
      apk_size: { before: result.size.before_apk_file_bytes, after: result.size.after_apk_file_bytes, delta: result.size.delta_apk_file_bytes },
      permissions: result.manifest.permissions,
      components: result.manifest.components,
      application_attrs: result.manifest.attributes
    } : null
  };
  return report;
}

export function renderArtifactMarkdown(result) {
  const model = pageModel(result);
  const current = result.kind === 'apk-comparison' ? result.current : result.source;
  const manifest = result.kind === 'apk-comparison' ? result.current : result.manifest;
  const versionName = manifest.version_name ?? manifest.versionName ?? '-';
  const versionCode = manifest.version_code ?? manifest.versionCode ?? '-';
  const components = componentSummary(model.current.components);
  const lines = [
    `# APK Report · ${model.packageName || '-'} ${versionName} (${versionCode})`,
    '',
    ...(result.kind === 'apk-comparison' ? ['> 🟢 Added · 🔴 Removed · 🟠 Modified · 🔴 APK size increased · 🟢 APK size decreased', ''] : []),
    '## Overview',
    '',
    `- File: ${current.name}`,
    `- Version: ${versionName} (${versionCode})${result.kind === 'apk-comparison' ? '' : ` · minSdk ${result.manifest.minSdk || '-'} / targetSdk ${result.manifest.targetSdk || '-'}`}`,
    `- APK size: **${formatBytes(model.apkBytes)}**${result.kind === 'apk-comparison' ? ` (${markdownSizeDelta(result.size.delta_apk_file_bytes)} vs baseline)` : ''}`,
    `- Components: ${components}`,
    `- Permissions: ${model.current.permissions.all.length} (sensitive ${model.current.permissions.dangerous.length} · custom/vendor ${model.current.permissions.custom.length})`,
    '',
    '## Package Size',
    '',
    result.kind === 'apk-comparison' ? '| Directory / File | Size | Share | Change |' : '| Directory / File | Size | Share |',
    result.kind === 'apk-comparison' ? '|---|---:|---:|---:|' : '|---|---:|---:|'
  ];
  const directories = reportDirectoryRows(result, model);
  for (const row of directories) lines.push(result.kind === 'apk-comparison'
    ? `| ${row.name} | ${formatBytes(row.size)} | ${formatPercent(row.size, model.apkBytes)} | ${markdownSizeDelta(row.delta)} |`
    : `| ${row.name} | ${formatBytes(row.size)} | ${formatPercent(row.size, model.apkBytes)} |`);
  lines.push('', `File types: ${model.current.composition.extensions.slice(0, 10).map((item) => `${item.name} ${formatBytes(item.archive_bytes)}`).join(' · ') || '-'}`);
  lines.push('', '## Permissions', '');
  if (result.kind === 'apk-comparison' && (result.manifest.permissions.added.length || result.manifest.permissions.removed.length)) {
    lines.push('Changes:');
    for (const item of result.manifest.permissions.added) lines.push(`- 🟢+ ${item}`);
    for (const item of result.manifest.permissions.removed) lines.push(`- 🔴− ${item}`);
  } else lines.push('- No permission changes.');
  lines.push('', `Sensitive: ${model.current.permissions.dangerous.join(', ') || '-'}`);
  lines.push('', '## Manifest', '', `Components: ${components}`);
  if (result.kind === 'apk-comparison') appendManifestChanges(lines, result.manifest);
  lines.push('', '## Findings', '');
  if (!model.findings.length) lines.push('- None.');
  else for (const finding of model.findings) lines.push(`- ${finding.level === 'high' ? '🔴' : '🟠'} [${finding.level}] ${finding.message}`);
  return `${lines.join('\n')}\n`;
}

function reportSizeRow(item) { return { name: item.name, raw: item.archive_bytes }; }
function componentSummary(components) { return Object.entries(components).filter(([, count]) => count).map(([type, count]) => `${type} ${count}`).join(' · ') || '-'; }
function formatPercent(value, total) { return total ? `${(value * 100 / total).toFixed(1)}%` : '-'; }
function markdownSizeDelta(value) { return `${value > 0 ? '🔴' : value < 0 ? '🟢' : '⚪'} ${signedBytes(value)}`; }
function reportDirectoryRows(result, model) {
  if (result.kind !== 'apk-comparison') return model.current.composition.directories.slice(0, 10).map((item) => ({ name: item.name, size: item.archive_bytes }));
  const before = new Map(model.previous.composition.directories.map((item) => [item.name, item.archive_bytes]));
  return model.current.composition.directories.map((item) => ({ name: item.name, size: item.archive_bytes, delta: item.archive_bytes - (before.get(item.name) || 0) })).filter((item) => item.delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 10);
}
function appendManifestChanges(lines, manifest) {
  const attributes = Object.entries(manifest.attributes);
  if (attributes.length) {
    lines.push('', 'Attribute changes:', '| Attribute | Before | After |', '|---|---|---|');
    for (const [name, value] of attributes) lines.push(`| 🟠~ ${name} | ${value.before ?? '-'} | ${value.after ?? '-'} |`);
  }
  const changes = [
    ...manifest.components.added.map((item) => `- 🟢+ [${item.type}] ${item.name}${item.exported === 'true' ? ' (exported)' : ''}`),
    ...manifest.components.removed.map((item) => `- 🔴− [${item.type}] ${item.name}`),
    ...manifest.components.modified.map((item) => `- 🟠~ [${item.type}] ${item.name}: ${item.field} ${item.before ?? '-'} -> ${item.after ?? '-'}`)
  ];
  if (changes.length) lines.push('', 'Component changes:', ...changes);
}

export function renderArtifactHtml(result) {
  const model = pageModel(result);
  const { comparison, current, previous, manifest, files, findings } = model;
  const currentDirectories = new Map(current.composition.directories.map((item) => [item.name, item]));
  const previousDirectories = new Map((previous?.composition.directories || []).map((item) => [item.name, item]));
  const currentExtensions = new Map(current.composition.extensions.map((item) => [item.name, item]));
  const previousExtensions = new Map((previous?.composition.extensions || []).map((item) => [item.name, item]));
  const directoryRows = [...new Set([...currentDirectories.keys(), ...previousDirectories.keys()])].map((name) => {
    const item = currentDirectories.get(name) || { name, archive_bytes: 0, unpacked_bytes: 0 };
    return { item, delta: item.archive_bytes - (previousDirectories.get(name)?.archive_bytes || 0) };
  }).filter(({ delta }) => !comparison || delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 10).map(({ item, delta }) => {
    return `<tr><td class="path">${escape(item.name)}</td><td>${item.archive_bytes ? formatBytes(item.archive_bytes) : '—'}</td><td>${item.archive_bytes ? bar(item.archive_bytes, model.apkBytes) : '—'}</td>${comparison ? `<td class="${deltaClass(delta)}">${signedBytes(delta)}</td>` : ''}</tr>`;
  }).join('');
  const extensionRows = [...new Set([...currentExtensions.keys(), ...previousExtensions.keys()])].map((name) => {
    const item = currentExtensions.get(name) || { name, archive_bytes: 0, count: 0 };
    return { item, delta: item.archive_bytes - (previousExtensions.get(name)?.archive_bytes || 0) };
  }).filter(({ delta }) => !comparison || delta).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta)).slice(0, 15).map(({ item, delta }) => `<tr><td>${escape(item.name)}</td><td>${item.archive_bytes ? formatBytes(item.archive_bytes) : '—'}</td><td>${item.count || '—'}</td><td>${item.archive_bytes ? bar(item.archive_bytes, model.apkBytes) : '—'}</td>${comparison ? `<td class="${deltaClass(delta)}">${signedBytes(delta)}</td>` : ''}</tr>`).join('');
  const topRows = current.composition.largest_files.slice(0, 10).map((item) => `<tr><td class="path">${escape(item.path)}</td><td>${formatBytes(item.archive_bytes)}</td></tr>`).join('');
  const componentRows = componentChips(current.components);
  const comparisonManifestDetails = comparison
    ? `<details open><summary>application / 版本属性变更</summary>${renderAttributeChanges(manifest.attributes)}</details><details><summary>组件增减与属性修改</summary>${renderComponentChanges(manifest.components)}</details>`
    : '';
  const manifestXml = comparison ? manifest.current_xml : result.manifest.xml;
  const permissionChanges = comparison ? renderPermissionChanges(manifest.permissions) : '';
  const headerTitle = comparison
    ? `${model.packageName} · APK 对比`
    : model.packageName;
  const header = comparison
    ? `<div class="comparison-header"><div><small>当前 APK</small><strong>${escape(result.current.name)}</strong><span>${escape(result.current.version_name || '-')} (${escape(result.current.version_code || '-')})</span></div><b aria-hidden="true">对比</b><div><small>基线 APK</small><strong>${escape(result.previous.name)}</strong><span>${escape(result.previous.version_name || '-')} (${escape(result.previous.version_code || '-')})</span></div></div>`
    : `<div class="sub">${escape(result.source.name)} · ${escape(result.manifest.versionName || '-')} (${escape(result.manifest.versionCode || '-')}) · minSdk ${escape(result.manifest.minSdk || '-')} / targetSdk ${escape(result.manifest.targetSdk || '-')}</div>`;
  const metrics = comparison
    ? [['体积', `${formatBytes(model.apkBytes)} ${signedBytes(result.size.delta_apk_file_bytes)}`], ['权限', `+${manifest.permissions.added.length} / -${manifest.permissions.removed.length}`], ['组件', `+${manifest.components.added.length} / -${manifest.components.removed.length}`], ['DEX 方法', String(current.dex.methods)], ['权限总数', String(current.permissions.all.length)], ['组件总数', String(componentTotal(current.components))]]
    : [['体积', formatBytes(model.apkBytes)], ['DEX 方法', String(current.dex.methods)], ['DEX 字段', String(current.dex.fields)], ['权限', String(current.permissions.all.length)], ['敏感权限', String(current.permissions.dangerous.length)], ['组件', String(componentTotal(current.components))]];
  const overviewChips = comparison
    ? renderComparisonOverview(result, files, manifest)
    : metrics.map(([label, value]) => `<span class="chip">${escape(label)} <b>${escape(value)}</b></span>`).join('');
  const legend = comparison ? '<div class="legend"><span class="sw green"></span>新增 <span class="sw red"></span>删除 <span class="sw amber"></span>修改 <span class="sw red"></span>体积增大 <span class="sw green"></span>体积减小</div>' : '';
  const sizeChangeLabel = comparison ? '变化' : '占比';
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(headerTitle)}</title><style>${reportStyles()}</style></head><body><main class="wrap"><h1>${escape(headerTitle)}</h1>${header}${legend}<section id="overview"><h2><span class="n">一</span>概览</h2><div class="banner">${overviewChips}</div>${renderFindings(findings)}</section><section id="size"><h2><span class="n">二</span>包体积</h2><h3>目录与根文件${comparison ? '变化' : ''}</h3><table><thead><tr><th>目录/文件</th><th class="num">原始体积</th><th>占比</th>${comparison ? '<th class="num">变化</th>' : ''}</tr></thead><tbody>${directoryRows}</tbody></table><details><summary>按文件类型${comparison ? '变化' : ''}</summary><table><thead><tr><th>类型</th><th class="num">原始体积</th><th class="num">数量</th><th>占比</th>${comparison ? `<th class="num">${sizeChangeLabel}</th>` : ''}</tr></thead><tbody>${extensionRows}</tbody></table></details><details><summary>最大文件 Top 10</summary><table><thead><tr><th>文件</th><th class="num">原始体积</th></tr></thead><tbody>${topRows}</tbody></table></details></section><section id="permissions"><h2><span class="n">三</span>权限</h2>${permissionChanges}<details open><summary>危险/敏感权限 · ${current.permissions.dangerous.length}</summary>${list(current.permissions.dangerous)}</details><details><summary>自定义/厂商权限 · ${current.permissions.custom.length}</summary>${list(current.permissions.custom)}</details><details><summary>普通权限 · ${current.permissions.normal.length}</summary>${list(current.permissions.normal)}</details></section><section id="manifest"><h2><span class="n">四</span>清单</h2><div class="banner">${componentRows}</div>${comparisonManifestDetails}<details class="manifest-details"><summary>完整 AndroidManifest.xml</summary><pre class="manifest-xml"><code>${escape(manifestXml || '')}</code></pre></details></section></main></body></html>`;
}

function renderComparisonOverview(result, files, manifest) {
  const fileCounts = changeCounts(files);
  const permissionCounts = { added: manifest.permissions.added.length, removed: manifest.permissions.removed.length, modified: manifest.permissions.modified?.length || 0 };
  const componentCounts = { added: manifest.components.added.length, removed: manifest.components.removed.length, modified: manifest.components.modified.length };
  const attributeCounts = { added: 0, removed: 0, modified: Object.keys(manifest.attributes).length };
  const chips = [
    result.size.delta_apk_file_bytes ? `<span class="chip">包体 <b class="${deltaClass(result.size.delta_apk_file_bytes)}">${signedBytes(result.size.delta_apk_file_bytes)}</b></span>` : '',
    changeChip('文件', fileCounts),
    changeChip('权限', permissionCounts),
    changeChip('组件', componentCounts),
    changeChip('属性', attributeCounts)
  ].filter(Boolean);
  return chips.length ? chips.join('') : '<span class="chip">未发现变化</span>';
}
function changeCounts(items) { return items.reduce((counts, item) => ({ ...counts, [item.change]: (counts[item.change] || 0) + 1 }), { added: 0, removed: 0, modified: 0 }); }
function changeChip(label, counts) { const changes = [[counts.added, 'added', '+'], [counts.removed, 'removed', '-'], [counts.modified, 'modified', '~']].filter(([count]) => count); return changes.length ? `<span class="chip">${escape(label)} ${changes.map(([count, style, prefix]) => `<b class="${style}">${prefix}${count}</b>`).join(' ')}</span>` : ''; }

function pageModel(result) {
  if (result.kind === 'apk-comparison') return { comparison: true, title: `APK comparison: ${result.current.name}`, packageName: result.current.package_name, apkBytes: result.size.after_apk_file_bytes, current: result.report.current, previous: result.report.previous, manifest: result.manifest, files: result.files, findings: result.findings };
  return { comparison: false, title: `APK report: ${result.source.name}`, packageName: result.manifest.packageName, apkBytes: result.source.apk_file_bytes, current: { composition: result.composition, permissions: result.permissions, components: componentCounts(result.manifest.components), dex: { files: result.dex.length, methods: sum(result.dex, 'methods'), fields: sum(result.dex, 'fields') } }, previous: null, manifest: { attributes: {}, components: { added: [], removed: [], modified: [] }, permissions: { added: [], removed: [] } }, files: result.composition.files, findings: result.findings };
}
function componentCounts(components) { return Object.fromEntries(['activity', 'activity-alias', 'service', 'receiver', 'provider'].map((type) => [type, components.filter((item) => item.type === type).length])); }
function componentTotal(components) { return Object.values(components).reduce((total, count) => total + Number(count || 0), 0); }
function componentChips(components) { return Object.entries(components).filter(([, count]) => count).map(([type, count]) => `<span class="chip">${escape(type)} <b>${count}</b></span>`).join('') || '<span class="chip">未发现组件</span>'; }
function renderFindings(findings) { if (!findings?.length) return '<div class="anom good"><div class="anom-t">未发现安全与发布风险提示</div></div>'; const priority = findings.filter((item) => item.level === 'high'); const shown = priority.length ? priority : (findings.filter((item) => item.code === 'cleartext-traffic').slice(0, 1).length ? findings.filter((item) => item.code === 'cleartext-traffic').slice(0, 1) : findings.slice(0, 3)); const items = shown.map(renderFinding).join(''); const rest = findings.length - shown.length; return `<div class="anom bad"><div class="anom-t">安全与发布风险提示 · ${findings.length}</div><ul>${items}</ul>${rest > 0 ? `<details><summary>其余 ${rest} 项</summary><ul>${findings.filter((item) => !shown.includes(item)).map(renderFinding).join('')}</ul></details>` : ''}</div>`; }
function renderFinding(finding) { const detail = findingDetail(finding); return `<li><span class="risk-tag ${finding.level === 'high' ? 'high' : 'medium'}">${detail.priority}</span><b>${detail.rule}</b> · ${escape(detail.message)}</li>`; }
function findingDetail(finding) {
  if (finding.code === 'exported-component-added') return { priority: '高优先级', rule: '组件暴露', message: finding.message.replace(/^new exported /, '新增 exported ') };
  if (finding.code === 'cleartext-traffic') return { priority: '中优先级', rule: '网络安全', message: 'usesCleartextTraffic=true，允许明文 HTTP 流量' };
  if (finding.code === 'debuggable') return { priority: '高优先级', rule: '发布配置', message: 'debuggable=true，不应作为正式发布包' };
  if (finding.code === 'test-only') return { priority: '高优先级', rule: '发布配置', message: 'testOnly=true，APK 被标记为测试包' };
  if (finding.code === 'permission-added') return { priority: '中优先级', rule: '权限变更', message: finding.message.replace(/^permission added: /, '新增 Android 权限：') };
  return { priority: finding.level === 'high' ? '高优先级' : '中优先级', rule: '静态规则', message: finding.message };
}
function renderPermissionChanges(permissions) { if (!permissions.added.length && !permissions.removed.length) return '<p class="muted">权限没有变化。</p>'; return `<details open><summary>权限变更 · +${permissions.added.length} / -${permissions.removed.length}</summary>${list(permissions.added, 'added')} ${list(permissions.removed, 'removed')}</details>`; }
function renderAttributeChanges(attributes) { const rows = Object.entries(attributes).map(([name, value]) => `<tr><td>${escape(name)}</td><td>${escape(value.before)}</td><td>${escape(value.after)}</td></tr>`).join(''); return rows ? `<table><thead><tr><th>属性</th><th class="num">旧</th><th class="num">新</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">application 或 SDK 属性没有变化。</p>'; }
function renderComponentChanges(components) { const items = [...components.added.map((item) => `<li class="added">新增 [${escape(item.type)}] ${escape(item.name)}${item.exported === 'true' ? ' · exported' : ''}</li>`), ...components.removed.map((item) => `<li class="removed">移除 [${escape(item.type)}] ${escape(item.name)}</li>`), ...components.modified.map((item) => `<li class="modified">修改 [${escape(item.type)}] ${escape(item.name)}: ${escape(item.field)} ${escape(item.before)} -> ${escape(item.after)}</li>`)].join(''); return items ? `<ul class="changes">${items}</ul>` : '<p class="muted">组件没有变化。</p>'; }
function list(items, className = '') { return items?.length ? `<ul class="list ${className}">${items.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>` : '<p class="muted">无。</p>'; }
function bar(value, total) { const percent = total ? Math.max(0.3, Math.min(100, value * 100 / total)) : 0; return `<div class="bar"><i style="width:${percent.toFixed(1)}%"></i><b>${percent.toFixed(1)}%</b></div>`; }
function deltaClass(value) { return value > 0 ? 'up' : value < 0 ? 'down' : ''; }
function reportStyles() { return `:root{--bg:#f6f7f9;--card:#fff;--line:#e6e8eb;--muted:#6b7280}*{box-sizing:border-box}body{margin:0;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif;background:var(--bg);color:#1f2937}.wrap{max-width:1000px;margin:24px auto;padding:0 16px}h1{font-size:20px;margin:0 0 10px}.comparison-header{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:12px;align-items:center;margin-bottom:14px}.comparison-header>div{min-width:0;background:var(--card);border:1px solid var(--line);border-radius:8px;padding:9px 12px}.comparison-header small{display:block;color:var(--muted);font-size:12px}.comparison-header strong{display:block;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;overflow-wrap:anywhere}.comparison-header span{display:block;color:#374151;font-variant-numeric:tabular-nums}.comparison-header>b{color:var(--muted);font-size:12px;font-weight:600}h2{font-size:17px;margin:30px 0 12px;padding-bottom:6px;border-bottom:2px solid var(--line)}h2 .n{display:inline-block;background:#4f86c6;color:#fff;border-radius:6px;padding:0 8px;margin-right:8px;font-size:14px}h3{font-size:14px;margin:0 0 8px;color:#374151}.sub,.muted{color:var(--muted)}.sub{margin-bottom:14px}.banner{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}.chip{background:var(--card);border:1px solid var(--line);border-radius:20px;padding:6px 14px}.anom{border-radius:10px;padding:12px 16px;margin:12px 0;border:1px solid var(--line)}.anom-t{font-weight:600;margin-bottom:4px}.anom.bad{background:#fdecea;border-color:#f5c6cb}.anom.good{background:#eafaf1;border-color:#c8e6d4;color:#1e8449}.anom ul{margin:4px 0 0;padding-left:20px}.anom details{margin:8px 0 0}.risk-tag{display:inline-block;border-radius:10px;padding:1px 7px;margin-right:5px;font-size:12px;font-weight:600}.risk-tag.high{background:#f8d7da;color:#a61b29}.risk-tag.medium{background:#fbe9c7;color:#9c6400}.legend{color:var(--muted);font-size:13px;margin:10px 0}.sw{display:inline-block;width:12px;height:12px;border-radius:3px;vertical-align:-1px;margin:0 3px 0 8px}.sw.red{background:#c0392b}.sw.green{background:#1e8449}.sw.amber{background:#b9770e}table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:10px;overflow:hidden}th,td{padding:8px 12px;border-bottom:1px solid var(--line);text-align:left}th{background:#fafbfc;font-weight:600;color:#374151}tr:last-child td{border-bottom:none}.num,td:not(:first-child){text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.path{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12.5px;word-break:break-all}.bar{position:relative;background:#eef1f4;border-radius:4px;height:16px;min-width:120px;overflow:hidden}.bar i{display:block;height:16px;border-radius:4px;background:#4f86c6}.bar b{position:absolute;right:6px;top:-2px;font-size:11px;color:#374151}.up,.removed{color:#c0392b}.down,.added{color:#1e8449}.modified{color:#b9770e}details{background:var(--card);border:1px solid var(--line);border-radius:10px;margin:10px 0;padding:6px 14px;overflow:auto;max-height:560px}summary{cursor:pointer;font-weight:600;padding:6px 0}.list,.changes{columns:2;list-style:none;padding-left:0;margin:6px 0}.list li,.changes li{margin:2px 0;break-inside:avoid}.manifest-details{padding:0}.manifest-details>summary{position:sticky;top:0;z-index:1;padding:12px 14px;background:var(--card);border-bottom:1px solid var(--line)}.manifest-xml{margin:8px 14px 14px;padding:12px;background:#f7f8fa;border:1px solid var(--line);border-radius:6px;overflow:auto;font:12px/1.55 ui-monospace,Menlo,Consolas,monospace;white-space:pre;tab-size:2}@media(max-width:620px){.wrap{margin:18px auto;padding:0 12px}.comparison-header{grid-template-columns:1fr;gap:6px}.comparison-header>b{text-align:center}.comparison-header>div{padding:8px 10px}th,td{padding:7px}.bar{min-width:75px}.list,.changes{columns:1}}`; }

function inspectionOverview(result) {
  const { source, manifest, permissions, dex } = result;
  return metrics([['Package', manifest.packageName || '-'], ['Version', `${manifest.versionName || '-'} (${manifest.versionCode || '-'})`], ['APK size', formatBytes(source.apk_file_bytes)], ['Permissions', String(permissions.all.length)], ['DEX methods', String(sum(dex, 'methods'))]]);
}
function comparisonOverview(result) { return metrics([['Before', result.previous.name], ['After', result.current.name], ['APK delta', signedBytes(result.size.delta_apk_file_bytes)], ['Changed files', String(result.files.length)], ['Permissions added', String(result.manifest.permissions.added.length)]]); }
function metrics(items) { return `<div class="grid">${items.map(([label, value]) => `<div class="metric"><span>${escape(label)}</span><strong>${escape(value)}</strong></div>`).join('')}</div>`; }
function renderComparisonText(result) { const lines = [`APK comparison: ${result.previous.name} -> ${result.current.name}`, `APK size: ${formatBytes(result.size.before_apk_file_bytes)} -> ${formatBytes(result.size.after_apk_file_bytes)} (${signedBytes(result.size.delta_apk_file_bytes)})`, `Changed files: ${result.files.length}`, `Permissions: +${result.manifest.permissions.added.length} / -${result.manifest.permissions.removed.length}`, '', 'Largest changes:']; for (const item of result.files.slice(0, 12)) lines.push(`  ${signedBytes(item.delta_archive_bytes).padStart(10)}  ${item.path}`); return `${lines.join('\n')}\n`; }
function sum(items, key) { return items.reduce((total, item) => total + Number(item[key] || 0), 0); }
export function formatBytes(value) { const bytes = Number(value || 0); if (bytes < 1024) return `${bytes} B`; if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`; return `${(bytes / (1024 * 1024)).toFixed(2)} MB`; }
function signedBytes(value) { return `${value >= 0 ? '+' : '-'}${formatBytes(Math.abs(value))}`; }
function escape(value) { return String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])); }
