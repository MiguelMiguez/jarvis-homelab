#!/usr/bin/env node
/**
 * Safe one-command PS2 ROM transfer script (Windows PowerShell + WSL2/Linux).
 *
 * Scans a local directory (default: ~/Downloads) for PS2 images (.iso/.chd/.cso/.zso),
 * skips games already present on jarvis, verifies the /srv/data/.jarvis-disk-id sentinel
 * and free disk space, uploads directly to /srv/data/roms/ps2/.staging (never /tmp),
 * moves atomically to /srv/data/roms/ps2 with jarvis-gaming:jarvis-gaming 0644, and
 * removes .staging only when empty.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline/promises';

const REMOTE_DATA_MOUNT = '/srv/data';
const REMOTE_SENTINEL = '/srv/data/.jarvis-disk-id';
const REMOTE_ROMS_DIR = '/srv/data/roms/ps2';
const REMOTE_STAGING_DIR = '/srv/data/roms/ps2/.staging';
const REMOTE_OWNER = 'jarvis-gaming';
const SUPPORTED_EXTS = new Set(['.iso', '.chd', '.cso', '.zso']);
const MIN_FREE_MARGIN_BYTES = 2n * 1024n * 1024n * 1024n; // 2 GiB safety margin
const SAFE_USER_PATTERN = /^[a-z_][a-z0-9_-]{0,31}$/;
// oxlint-disable-next-line no-control-regex
const UNSAFE_NAME_PATTERN = /[\u0000-\u001f\u007f/\\]/;

const EXIT_USAGE = 2;
const EXIT_LOCAL = 3;
const EXIT_REMOTE = 4;
const EXIT_TRANSFER = 5;

function envOrDefault(name, fallback) {
  const val = process.env[name];
  return val && val.length > 0 ? val : fallback;
}

function formatGiB(bytes) {
  const gib = Number(bytes) / (1024 ** 3);
  return `${gib.toFixed(2)} GiB`;
}

function showUsage() {
  console.log(`Usage: node scripts/sync-ps2-roms.mjs [source-path] [options]

Scan a local folder or single ROM file (.iso, .chd, .cso, .zso) and transfer
new PS2 games safely to jarvis:/srv/data/roms/ps2 (never stages in /tmp).

Options:
  --source <path>       Local folder or ROM file (default: ~/Downloads)
  --hosts <h1,h2>       SSH hosts tried in order (env JARVIS_DEPLOY_HOSTS,
                        default jarvis.tail698388.ts.net,192.168.0.200)
  --user <name>         SSH user (env JARVIS_DEPLOY_USER, default mkz2)
  --port <n>            SSH port (env JARVIS_DEPLOY_PORT, default 22)
  --identity <file>     Optional SSH private key (env JARVIS_DEPLOY_SSH_KEY)
  --max-depth <n>       Subdirectory scan depth, 0-5 (default: 2)
  --dry-run             Inspect local & remote state only; change nothing
  -y, --yes             Skip confirmation prompt
  -h, --help            Show this help

Examples:
  node scripts/sync-ps2-roms.mjs --dry-run
  node scripts/sync-ps2-roms.mjs
  node scripts/sync-ps2-roms.mjs --source "D:\\PS2\\MyGame.iso"
  pnpm sync:ps2 -- --dry-run`);
}

function fail(code, message) {
  console.error(`FAIL ${message}`);
  process.exit(code);
}

function parseArgs(argv) {
  const opts = {
    source: path.join(os.homedir(), 'Downloads'),
    hosts: envOrDefault('JARVIS_DEPLOY_HOSTS', 'jarvis.tail698388.ts.net,192.168.0.200'),
    user: envOrDefault('JARVIS_DEPLOY_USER', 'mkz2'),
    port: envOrDefault('JARVIS_DEPLOY_PORT', '22'),
    identity: envOrDefault('JARVIS_DEPLOY_SSH_KEY', ''),
    maxDepth: 2,
    dryRun: false,
    yes: false,
    help: false,
  };

  let positionalSet = false;
  let sourceFlagSet = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--') continue;

    if (arg === '-h' || arg === '--help') {
      opts.help = true;
      return opts;
    }
    if (arg === '--dry-run') {
      opts.dryRun = true;
      continue;
    }
    if (arg === '-y' || arg === '--yes') {
      opts.yes = true;
      continue;
    }

    const valueFlags = {
      '--source': 'source',
      '--hosts': 'hosts',
      '--user': 'user',
      '--port': 'port',
      '--identity': 'identity',
      '--max-depth': 'maxDepth',
    };

    if (Object.prototype.hasOwnProperty.call(valueFlags, arg)) {
      if (i + 1 >= argv.length || !argv[i + 1]) {
        fail(EXIT_USAGE, `Option ${arg} requires a value (see --help).`);
      }
      const val = argv[++i];
      if (arg === '--max-depth') {
        const parsed = Number(val);
        if (!Number.isInteger(parsed) || parsed < 0 || parsed > 5) {
          fail(EXIT_USAGE, '--max-depth must be an integer between 0 and 5.');
        }
        opts.maxDepth = parsed;
      } else {
        if (arg === '--source') sourceFlagSet = true;
        opts[valueFlags[arg]] = val;
      }
      continue;
    }

    if (arg.startsWith('-')) {
      fail(EXIT_USAGE, `Unknown option: ${arg} (see --help).`);
    }

    if (positionalSet || sourceFlagSet) {
      fail(EXIT_USAGE, `Unexpected extra argument: ${arg} (see --help).`);
    }
    opts.source = arg;
    positionalSet = true;
  }

  const portNum = Number(opts.port);
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    fail(EXIT_USAGE, `Invalid SSH port: ${opts.port}`);
  }
  opts.port = String(portNum);

  if (!SAFE_USER_PATTERN.test(opts.user)) {
    fail(EXIT_USAGE, `Invalid SSH username: ${opts.user}`);
  }

  opts.hostList = opts.hosts
    .split(',')
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
  if (opts.hostList.length === 0) {
    fail(EXIT_USAGE, 'At least one SSH host is required.');
  }

  return opts;
}

function validateFilename(name, fullPath) {
  if (!name || name === '.' || name === '..' || name.startsWith('-') || UNSAFE_NAME_PATTERN.test(name)) {
    fail(EXIT_LOCAL, `Unsafe filename rejected: "${name}" (${fullPath}). Rename it before transferring.`);
  }
}

function discoverLocalRoms(sourcePath, maxDepth) {
  const resolved = path.resolve(sourcePath);
  let stat;
  try {
    stat = fs.statSync(resolved);
  } catch {
    fail(EXIT_LOCAL, `Source path not found: ${resolved}`);
  }

  const found = [];

  if (stat.isFile()) {
    const ext = path.extname(resolved).toLowerCase();
    if (!SUPPORTED_EXTS.has(ext)) {
      fail(
        EXIT_LOCAL,
        `Unsupported file extension "${ext || '(none)'}" for ${resolved}. Supported: ${[...SUPPORTED_EXTS].join(', ')}`,
      );
    }
    const name = path.basename(resolved);
    validateFilename(name, resolved);
    found.push({ name, localPath: resolved, sizeBytes: BigInt(stat.size) });
    return found;
  }

  if (!stat.isDirectory()) {
    fail(EXIT_LOCAL, `Source path is neither a file nor a directory: ${resolved}`);
  }

  function walk(dir, depth) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      console.warn(`WARN Skipping unreadable directory ${dir}: ${err.message}`);
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth < maxDepth) walk(fullPath, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!SUPPORTED_EXTS.has(ext)) continue;

      validateFilename(entry.name, fullPath);
      let fileStat;
      try {
        fileStat = fs.statSync(fullPath);
      } catch (err) {
        console.warn(`WARN Skipping unreadable file ${fullPath}: ${err.message}`);
        continue;
      }
      found.push({ name: entry.name, localPath: fullPath, sizeBytes: BigInt(fileStat.size) });
    }
  }

  walk(resolved, 0);

  const byName = new Map();
  for (const item of found) {
    const existing = byName.get(item.name);
    if (existing) {
      fail(
        EXIT_LOCAL,
        `Duplicate ROM filename "${item.name}" found in two locations:\n  1) ${existing}\n  2) ${item.localPath}\nKeep only one copy or transfer them individually with --source.`,
      );
    }
    byName.set(item.name, item.localPath);
  }

  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
}

function buildSshOpts(opts, batchMode) {
  const args = [
    '-p',
    opts.port,
    '-o',
    'ConnectTimeout=5',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (batchMode) args.push('-o', 'BatchMode=yes');
  if (opts.identity) args.push('-i', opts.identity);
  return args;
}

function buildScpOpts(opts) {
  const args = [
    '-P',
    opts.port,
    '-o',
    'ConnectTimeout=5',
    '-o',
    'StrictHostKeyChecking=accept-new',
  ];
  if (opts.identity) args.push('-i', opts.identity);
  return args;
}

function runRemotePreflight(opts) {
  const script = [
    'set -eu',
    `test -f ${REMOTE_SENTINEL} || { echo "ERR=MISSING_SENTINEL"; exit 21; }`,
    `test -d ${REMOTE_ROMS_DIR} || { echo "ERR=MISSING_ROMS_DIR"; exit 22; }`,
    `AVAIL=$(df -B1 --output=avail ${REMOTE_DATA_MOUNT} | tail -n 1 | tr -d '[:space:]')`,
    'echo "AVAIL=$AVAIL"',
    `if [ -d ${REMOTE_STAGING_DIR} ] && [ -w ${REMOTE_STAGING_DIR} ]; then echo "STAGING_WRITABLE=1"; else echo "STAGING_WRITABLE=0"; fi`,
    'echo "---EXISTING---"',
    `find ${REMOTE_ROMS_DIR} -maxdepth 1 -type f -printf '%f\\n'`,
  ].join('; ');

  const sshBase = buildSshOpts(opts, true);
  let lastError = '';

  for (const host of opts.hostList) {
    const target = `${opts.user}@${host}`;
    const res = spawnSync('ssh', [...sshBase, target, script], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (res.status === 0) {
      const stdout = res.stdout ?? '';
      const availMatch = /^AVAIL=(\d+)$/m.exec(stdout);
      if (!availMatch) {
        fail(EXIT_REMOTE, `Unexpected df output from ${host}.`);
      }
      const stagingWritable = /^STAGING_WRITABLE=1$/m.test(stdout);
      const marker = '---EXISTING---\n';
      const idx = stdout.indexOf(marker);
      const existingNames = new Set(
        idx >= 0
          ? stdout
              .slice(idx + marker.length)
              .split(/\r?\n/)
              .map((s) => s.trim())
              .filter((s) => s.length > 0)
          : [],
      );
      return {
        host,
        target,
        availBytes: BigInt(availMatch[1]),
        stagingWritable,
        existingNames,
      };
    }

    const combined = `${res.stdout ?? ''}\n${res.stderr ?? ''}`;
    if (combined.includes('ERR=MISSING_SENTINEL')) {
      fail(
        EXIT_REMOTE,
        `Disk sentinel ${REMOTE_SENTINEL} missing on ${host}. Refusing to write to an unverified mount.`,
      );
    }
    if (combined.includes('ERR=MISSING_ROMS_DIR')) {
      fail(EXIT_REMOTE, `Directory ${REMOTE_ROMS_DIR} does not exist on ${host}.`);
    }
    lastError = (res.stderr ?? res.error?.message ?? `exit ${res.status}`).trim();
  }

  fail(EXIT_REMOTE, `Could not connect via SSH to any host (${opts.hostList.join(', ')}). Last error: ${lastError}`);
}

async function confirm(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return ['s', 'si', 'sí', 'y', 'yes'].includes(answer);
  } finally {
    rl.close();
  }
}

function runFinalize(opts, target, transferredNames) {
  const payloadB64 = Buffer.from(JSON.stringify(transferredNames), 'utf8').toString('base64');
  const pyCode = [
    'import base64, grp, json, os, pwd, sys',
    `sentinel = ${JSON.stringify(REMOTE_SENTINEL)}`,
    `roms_dir = ${JSON.stringify(REMOTE_ROMS_DIR)}`,
    `staging_dir = ${JSON.stringify(REMOTE_STAGING_DIR)}`,
    `owner_name = ${JSON.stringify(REMOTE_OWNER)}`,
    'if not os.path.isfile(sentinel):',
    '    raise SystemExit("ERR: disk sentinel missing")',
    'uid = pwd.getpwnam(owner_name).pw_uid',
    'gid = grp.getgrnam(owner_name).gr_gid',
    `names = json.loads(base64.b64decode(${JSON.stringify(payloadB64)}).decode("utf-8"))`,
    'for name in names:',
    '    if not name or os.path.basename(name) != name or "/" in name or "\\\\" in name or name in (".", ".."):',
    '        raise SystemExit(f"ERR: unsafe name rejected: {name!r}")',
    '    src = os.path.join(staging_dir, name)',
    '    dst = os.path.join(roms_dir, name)',
    '    if not os.path.isfile(src):',
    '        raise SystemExit(f"ERR: staged file missing: {src}")',
    '    if os.path.exists(dst):',
    '        raise SystemExit(f"ERR: refusing to overwrite existing file: {dst}")',
    '    os.replace(src, dst)',
    '    os.chown(dst, uid, gid)',
    '    os.chmod(dst, 0o644)',
    '    print(f"OK installed: {dst}")',
    'if os.path.isdir(staging_dir) and not os.listdir(staging_dir):',
    '    os.rmdir(staging_dir)',
  ].join('\n');

  const pyB64 = Buffer.from(pyCode, 'utf8').toString('base64');
  const remoteCmd = [
    'set -eu',
    `sudo python3 -c "import base64; exec(base64.b64decode('${pyB64}').decode('utf-8'))"`,
    'echo "=== ROMs en /srv/data/roms/ps2 ==="',
    `ls -lh ${REMOTE_ROMS_DIR}`,
    'echo "=== Espacio en /srv/data ==="',
    `df -h ${REMOTE_DATA_MOUNT}`,
  ].join('; ');

  const sshInteractive = buildSshOpts(opts, false);
  const res = spawnSync('ssh', ['-t', ...sshInteractive, target, remoteCmd], { stdio: 'inherit' });
  if (res.status !== 0) {
    fail(
      EXIT_TRANSFER,
      `Remote finalize failed (exit ${res.status}). Uploaded files remain untouched in ${REMOTE_STAGING_DIR}.`,
    );
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    showUsage();
    return;
  }

  console.log(`==> Scanning local source: ${path.resolve(opts.source)}`);
  const localRoms = discoverLocalRoms(opts.source, opts.maxDepth);
  if (localRoms.length === 0) {
    console.log(`No PS2 ROM files (${[...SUPPORTED_EXTS].join(', ')}) found.`);
    return;
  }

  console.log(`==> Checking remote host (${opts.hostList.join(', ')})...`);
  const remote = runRemotePreflight(opts);
  console.log(`  ok Connected to ${remote.host} (sentinel verified, ${formatGiB(remote.availBytes)} free on /srv/data)`);

  const alreadyPresent = [];
  const toUpload = [];
  for (const item of localRoms) {
    if (remote.existingNames.has(item.name)) {
      alreadyPresent.push(item);
    } else {
      toUpload.push(item);
    }
  }

  if (alreadyPresent.length > 0) {
    console.log(`==> Skipping ${alreadyPresent.length} game(s) already on ${remote.host}:`);
    for (const item of alreadyPresent) {
      console.log(`    - ${item.name} (${formatGiB(item.sizeBytes)})`);
    }
  }

  if (toUpload.length === 0) {
    console.log('Todo al día: todos los juegos locales ya están en /srv/data/roms/ps2.');
    return;
  }

  const totalBytes = toUpload.reduce((acc, item) => acc + item.sizeBytes, 0n);
  console.log(`==> Plan de transferencia (${toUpload.length} juego(s), ${formatGiB(totalBytes)} total):`);
  for (const item of toUpload) {
    console.log(`    + ${item.name} (${formatGiB(item.sizeBytes)})`);
  }
  console.log(`    Destino: ${remote.target}:${REMOTE_ROMS_DIR} (staging en ${REMOTE_STAGING_DIR}, nunca /tmp)`);

  if (totalBytes + MIN_FREE_MARGIN_BYTES > remote.availBytes) {
    fail(
      EXIT_REMOTE,
      `Insufficient space on ${REMOTE_DATA_MOUNT}: need ${formatGiB(totalBytes)} + 2.00 GiB margin, only ${formatGiB(remote.availBytes)} free.`,
    );
  }

  if (opts.dryRun) {
    console.log('Dry run complete. No files were transferred or modified.');
    return;
  }

  if (!opts.yes) {
    const ok = await confirm(
      `¿Transferir ${toUpload.length} juego(s) (${formatGiB(totalBytes)}) a ${remote.host}:${REMOTE_ROMS_DIR}? [s/N] `,
    );
    if (!ok) {
      console.log('Cancelado por el usuario.');
      return;
    }
  }

  if (!remote.stagingWritable) {
    console.log(`==> Preparing ${REMOTE_STAGING_DIR} on ${remote.host} (sudo password may be requested)...`);
    const sshInteractive = buildSshOpts(opts, false);
    const prepCmd = `set -eu; test -f ${REMOTE_SENTINEL}; sudo install -d -o ${opts.user} -g ${opts.user} -m 0755 ${REMOTE_STAGING_DIR}`;
    const prep = spawnSync('ssh', ['-t', ...sshInteractive, remote.target, prepCmd], { stdio: 'inherit' });
    if (prep.status !== 0) {
      fail(EXIT_REMOTE, `Could not create staging directory ${REMOTE_STAGING_DIR} (exit ${prep.status}).`);
    }
  }

  const scpOpts = buildScpOpts(opts);
  const transferredNames = [];
  for (const item of toUpload) {
    console.log(`==> Uploading ${item.name} (${formatGiB(item.sizeBytes)})...`);
    const res = spawnSync('scp', [...scpOpts, '--', item.localPath, `${remote.target}:${REMOTE_STAGING_DIR}/`], {
      stdio: 'inherit',
    });
    if (res.status !== 0) {
      fail(
        EXIT_TRANSFER,
        `Transfer failed for "${item.name}" (exit ${res.status}). Any previously completed files remain in ${REMOTE_STAGING_DIR}.`,
      );
    }
    transferredNames.push(item.name);
  }

  console.log('==> Moving games into /srv/data/roms/ps2 and fixing ownership (sudo password may be requested)...');
  runFinalize(opts, remote.target, transferredNames);

  console.log('==> Listo! Los juegos ya están disponibles en PCSX2 (Gaming Mode → Steam → PCSX2).');
}

main().catch((err) => {
  console.error(`FAIL Unexpected error: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
