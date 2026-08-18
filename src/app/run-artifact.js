import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { inspectApk } from '../artifact/apk-inspector.js';
import { compareApks } from '../artifact/apk-compare.js';
import { buildArtifactReportJson, renderArtifactHtml, renderArtifactMarkdown, renderArtifactText } from '../artifact/report.js';
import { startArtifactWebServer } from '../web/artifact-server.js';

export async function runArtifact({ action, inputs, options, output = process.stdout }) {
  const current = await inspectApk(inputs.current);
  const result = action === 'compare' ? compareApks(await inspectApk(inputs.previous), current) : current;
  const label = action === 'compare' ? `${stem(inputs.previous)}__${stem(inputs.current)}` : stem(inputs.current);
  const directory = path.resolve(options['output-dir'] || 'data', 'artifacts', action, label);
  await mkdir(directory, { recursive: true });
  const jsonPath = path.join(directory, 'analysis.json');
  const reportJsonPath = path.join(directory, 'report.json');
  const markdownPath = path.join(directory, 'report.md');
  const textPath = path.join(directory, 'report.txt');
  const htmlPath = path.join(directory, 'report.html');
  await Promise.all([
    writeFile(jsonPath, `${JSON.stringify(result, null, 2)}\n`),
    writeFile(reportJsonPath, `${JSON.stringify(buildArtifactReportJson(result), null, 2)}\n`),
    writeFile(markdownPath, renderArtifactMarkdown(result)),
    writeFile(textPath, renderArtifactText(result)),
    writeFile(htmlPath, renderArtifactHtml(result))
  ]);
  if (options.mode === 'web') {
    const server = await startArtifactWebServer({ host: options.host, port: options.port, result });
    const webUrl = `http://${options.host === '0.0.0.0' ? '127.0.0.1' : options.host}:${options.port}`;
    const opened = options.open && await openBrowser(webUrl);
    output.write(`PerfSight Artifact Analysis\nWeb UI: ${webUrl}\nReport: ${htmlPath}\nMarkdown: ${markdownPath}\nJSON: ${reportJsonPath}\n${opened ? `Opened: ${webUrl}\n` : ''}Press Ctrl-C to stop\n`);
    await new Promise((resolve) => process.once('SIGINT', resolve));
    await new Promise((resolve) => server.close(resolve));
  } else {
    output.write(renderArtifactText(result));
    output.write(`Report: ${htmlPath}\nMarkdown: ${markdownPath}\nJSON: ${reportJsonPath}\nAnalysis: ${jsonPath}\n`);
    if (options.open) {
      if (await openBrowser(htmlPath)) output.write(`Opened: ${htmlPath}\n`);
    }
  }
  return { result, directory, jsonPath, reportJsonPath, markdownPath, textPath, htmlPath };
}
function stem(filePath) { return path.basename(filePath).replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9._-]+/g, '_'); }
async function openBrowser(target) {
  const { spawn } = await import('node:child_process');
  const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', target] : [target];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { detached: true, stdio: 'ignore' });
    } catch {
      resolve(false);
      return;
    }
    child.once('error', () => resolve(false));
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
  });
}
