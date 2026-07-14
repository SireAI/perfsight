export function createTextControls({ onTrace, onCpuProfile, onDump, onHelp, onQuit, output = process.stdout }) {
  if (!process.stdin.isTTY) return { enabled: false, dispose() {} };

  let active = true;
  let busy = false;
  const previousRawMode = Boolean(process.stdin.isRaw);
  const write = (message) => output.write(`${message}\n`);
  const handler = async (chunk) => {
    if (!active || busy) return;
    const key = String(chunk || '').toLowerCase();
    if (key === '\u0003' || key === 'q') {
      active = false;
      write('[control] stopping PerfSight...');
      onQuit();
      return;
    }
    const action = key === 't' ? onTrace : key === 'c' ? onCpuProfile : key === 'd' ? onDump : key === 'h' ? onHelp : null;
    if (!action) return;
    busy = true;
    try {
      await action();
    } catch (error) {
      write(`[control] ${String(error?.message || error)}`);
    } finally {
      busy = false;
    }
  };

  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.on('data', handler);
  return {
    enabled: true,
    dispose() {
      active = false;
      process.stdin.off('data', handler);
      if (process.stdin.isTTY) process.stdin.setRawMode(previousRawMode);
      process.stdin.pause();
    }
  };
}

export function printTextControls(output = process.stdout) {
  output.write('Controls: [T]race  [C]PU profile  [D]ump memory  [H]elp  [Q]uit\n');
}
