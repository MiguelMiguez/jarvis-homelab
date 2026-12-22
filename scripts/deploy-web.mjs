#!/usr/bin/env node
// Cross-platform launcher for `pnpm deploy:web`: pnpm runs scripts through cmd.exe on Windows
// and sh elsewhere, so pick the matching deploy script and forward all arguments untouched.
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const scriptsDir = dirname(fileURLToPath(import.meta.url));
const forwarded = process.argv.slice(2).filter((arg, index) => !(index === 0 && arg === '--'));

const [command, args] =
  process.platform === 'win32'
    ? [
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(scriptsDir, 'deploy-web.ps1'), ...forwarded],
      ]
    : ['bash', [join(scriptsDir, 'deploy-web.sh'), ...forwarded]];

const result = spawnSync(command, args, { stdio: 'inherit', windowsHide: false });

if (result.error) {
  console.error(`deploy-web: could not start ${command}: ${result.error.message}`);
  process.exit(1);
}
if (result.signal) {
  process.kill(process.pid, result.signal);
}
process.exit(result.status ?? 1);
