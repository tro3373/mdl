import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function runCmd(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args, { stdio: 'ignore', ...opts });
    p.on('exit', (code) => resolve(code ?? 1));
    p.on('error', () => resolve(127));
  });
}

async function hasMarkitdown() {
  return (await runCmd('markitdown', ['--help'])) === 0;
}

export async function run({ url }) {
  if (!(await hasMarkitdown())) {
    process.stderr.write('==> markitdown is not installed, skipping\n');
    return null;
  }
  const dir = await mkdtemp(join(tmpdir(), 'mdl-markitdown-'));
  const out = join(dir, 'out.md');
  try {
    const code = await runCmd('markitdown', [url, '-o', out]);
    if (code !== 0) return null;
    const markdown = await readFile(out, 'utf8');
    if (!markdown.trim()) return null;
    return { markdown, title: null, source: url };
  } catch (err) {
    process.stderr.write(`==> markitdown failed: ${err.message}\n`);
    return null;
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
