# Deploy apps/web (Vite build) to the Caddy web root on the JARVIS host over SSH.
# Windows PowerShell 5.1 and PowerShell 7. Behaviour mirrors scripts/deploy-web.sh.
# Usage: powershell -ExecutionPolicy Bypass -File scripts/deploy-web.ps1 --help
# (GNU-style flags on purpose: same command line as the bash version and the pnpm launcher.)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0
$OutputEncoding = New-Object System.Text.UTF8Encoding $false

$CliArgs = @($args)

$EXIT_USAGE = 2
$EXIT_CHECKS = 3
$EXIT_REMOTE = 4
$EXIT_TRANSFER = 5
$EXIT_VERIFY = 6

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$WebDir = Join-Path $RepoRoot 'apps/web'
$DistDir = Join-Path $WebDir 'dist'

function Get-EnvOrDefault([string]$Name, [string]$Default) {
    $value = [Environment]::GetEnvironmentVariable($Name)
    if ([string]::IsNullOrEmpty($value)) { return $Default }
    return $value
}

$Config = @{
    Hosts       = Get-EnvOrDefault 'JARVIS_DEPLOY_HOSTS' 'jarvis.tail698388.ts.net,192.168.0.200'
    User        = Get-EnvOrDefault 'JARVIS_DEPLOY_USER' 'mkz2'
    RemoteDir   = Get-EnvOrDefault 'JARVIS_DEPLOY_REMOTE_DIR' '/var/www/jarvis'
    Port        = Get-EnvOrDefault 'JARVIS_DEPLOY_PORT' '22'
    SshKey      = Get-EnvOrDefault 'JARVIS_DEPLOY_SSH_KEY' ''
    KnownHosts  = Get-EnvOrDefault 'JARVIS_DEPLOY_KNOWN_HOSTS' ''
    VerifyUrl   = Get-EnvOrDefault 'JARVIS_DEPLOY_URL' ''
    Keep        = Get-EnvOrDefault 'JARVIS_DEPLOY_KEEP_BACKUPS' '5'
    SkipChecks  = $false
    SkipVerify  = $false
    DryRun      = $false
    Yes         = $false
    Rollback    = $false
}

$script:ExitCode = 0
$script:SelectedHost = ''
$script:RemoteStage = ''
$script:LocalTmp = ''
$script:HostList = @()
$script:SshOpts = @()
$UseColor = [string]::IsNullOrEmpty($env:NO_COLOR)

# ------------------------------------------------------------------ output
function Write-Step([string]$Text) { if ($UseColor) { Write-Host '==> ' -ForegroundColor Blue -NoNewline } else { Write-Host '==> ' -NoNewline }; Write-Host $Text }
function Write-Ok([string]$Text) { if ($UseColor) { Write-Host '  ok ' -ForegroundColor Green -NoNewline } else { Write-Host '  ok ' -NoNewline }; Write-Host $Text }
function Write-Info([string]$Text) { if ($UseColor) { Write-Host "    $Text" -ForegroundColor DarkGray } else { Write-Host "    $Text" } }
function Write-Warn([string]$Text) { if ($UseColor) { Write-Host 'WARN ' -ForegroundColor Yellow -NoNewline } else { Write-Host 'WARN ' -NoNewline }; Write-Host $Text }
function Stop-Deploy([int]$Code, [string]$Text) {
    if ($UseColor) { Write-Host 'FAIL ' -ForegroundColor Red -NoNewline } else { Write-Host 'FAIL ' -NoNewline }
    Write-Host $Text
    $script:ExitCode = $Code
    throw 'JARVIS_DEPLOY_ABORT'
}

function Show-Usage {
    @'
Usage: deploy-web.ps1 [options]

Build apps/web and publish apps/web/dist to the Caddy web root on the JARVIS host.

Options:
  --hosts <h1,h2>       SSH hosts, tried in order   (env JARVIS_DEPLOY_HOSTS,
                        default jarvis.tail698388.ts.net,192.168.0.200)
  --user <name>         SSH user, no sudo is used   (env JARVIS_DEPLOY_USER, default mkz2)
  --remote-dir <path>   Web root on the server      (env JARVIS_DEPLOY_REMOTE_DIR, default /var/www/jarvis)
  --port <n>            SSH port                    (env JARVIS_DEPLOY_PORT, default 22)
  --identity <file>     SSH private key             (env JARVIS_DEPLOY_SSH_KEY, default: ssh config/agent)
  --known-hosts <file>  Alternate known_hosts file  (env JARVIS_DEPLOY_KNOWN_HOSTS)
  --url <base-url>      URL for post-deploy checks  (env JARVIS_DEPLOY_URL, default https://<first host>)
  --keep <n>            Remote backups to keep      (env JARVIS_DEPLOY_KEEP_BACKUPS, default 5)
  --skip-checks         Skip typecheck/lint/test (the build still runs)
  --skip-verify         Skip the HTTP checks after deploying
  --dry-run             Build and validate locally + remotely (read-only), change nothing
  --rollback            Restore the most recent remote backup (consumes it)
  -y, --yes             Do not ask for confirmation
  -h, --help            Show this help

Exit codes: 0 ok, 1 unexpected error, 2 usage, 3 checks/build, 4 host/remote validation,
            5 transfer/apply, 6 post-deploy verification.
'@ | Write-Host
}

# ------------------------------------------------------------------ arguments
function Read-Arguments {
    $valueOptions = @{
        '--hosts' = 'Hosts'; '--user' = 'User'; '--remote-dir' = 'RemoteDir'; '--port' = 'Port'
        '--identity' = 'SshKey'; '--known-hosts' = 'KnownHosts'; '--url' = 'VerifyUrl'; '--keep' = 'Keep'
    }
    $i = 0
    while ($i -lt $CliArgs.Count) {
        # When called from a PowerShell prompt, "a,b" arrives as an array: join it back.
        $arg = (@($CliArgs[$i]) | ForEach-Object { [string]$_ }) -join ','
        if ($valueOptions.ContainsKey($arg)) {
            if ($i + 1 -ge $CliArgs.Count) { Stop-Deploy $EXIT_USAGE "Option $arg requires a value (see --help)." }
            $value = (@($CliArgs[$i + 1]) | ForEach-Object { [string]$_ }) -join ','
            if ([string]::IsNullOrEmpty($value)) { Stop-Deploy $EXIT_USAGE "Option $arg requires a value (see --help)." }
            $Config[$valueOptions[$arg]] = $value
            $i += 2
            continue
        }
        switch -CaseSensitive ($arg) {
            '--skip-checks' { $Config.SkipChecks = $true }
            '--skip-verify' { $Config.SkipVerify = $true }
            '--dry-run' { $Config.DryRun = $true }
            '--rollback' { $Config.Rollback = $true }
            { $_ -in @('-y', '--yes') } { $Config.Yes = $true }
            { $_ -in @('-h', '--help') } { Show-Usage; $script:ExitCode = 0; throw 'JARVIS_DEPLOY_HELP' }
            default { Stop-Deploy $EXIT_USAGE "Unknown option: $arg (see --help)." }
        }
        $i += 1
    }
}

# Every value that reaches a remote command is validated against a strict charset
# and then single-quoted, so nothing can be interpreted by the remote shell.
function Test-Config {
    if ($Config.User -cnotmatch '^[a-z_][a-z0-9_-]{0,31}$') { Stop-Deploy $EXIT_USAGE "Invalid user name: '$($Config.User)'." }
    if ($Config.Port -notmatch '^[0-9]{1,5}$' -or [int]$Config.Port -lt 1 -or [int]$Config.Port -gt 65535) { Stop-Deploy $EXIT_USAGE "Invalid port: '$($Config.Port)'." }
    if ($Config.Keep -notmatch '^[0-9]{1,3}$' -or [int]$Config.Keep -lt 1) { Stop-Deploy $EXIT_USAGE '--keep must be an integer >= 1.' }

    $dir = $Config.RemoteDir.TrimEnd('/')
    if ([string]::IsNullOrEmpty($dir)) { Stop-Deploy $EXIT_USAGE "Remote dir must not be empty or '/'." }
    if (-not $dir.StartsWith('/')) { Stop-Deploy $EXIT_USAGE "Remote dir must be an absolute path: '$dir'." }
    if ($dir -notmatch '^(/[A-Za-z0-9._-]+)+$') { Stop-Deploy $EXIT_USAGE "Remote dir has unsupported characters: '$dir'." }
    if ("$dir/".Contains('/../') -or "$dir/".Contains('/./')) { Stop-Deploy $EXIT_USAGE "Remote dir must not contain '.' or '..' segments." }
    if ($dir -notmatch '^/[^/]+/.+') { Stop-Deploy $EXIT_USAGE "Refusing top-level remote dir '$dir' (need at least two levels, e.g. /var/www/jarvis)." }
    $Config.RemoteDir = $dir

    $list = @()
    foreach ($h in ($Config.Hosts -split ',')) {
        $h = $h.Trim()
        if ($h -eq '') { continue }
        if ($h -notmatch '^[A-Za-z0-9][A-Za-z0-9.-]*$') { Stop-Deploy $EXIT_USAGE "Invalid host: '$h'." }
        $list += $h
    }
    if ($list.Count -eq 0) { Stop-Deploy $EXIT_USAGE 'Host list is empty.' }
    $script:HostList = $list

    if ($Config.SshKey -and -not (Test-Path -LiteralPath $Config.SshKey -PathType Leaf)) { Stop-Deploy $EXIT_USAGE "SSH key not found: $($Config.SshKey)" }
    if ($Config.KnownHosts -and -not (Test-Path -LiteralPath $Config.KnownHosts -PathType Leaf)) { Stop-Deploy $EXIT_USAGE "known_hosts file not found: $($Config.KnownHosts)" }
    if (-not $Config.VerifyUrl) { $Config.VerifyUrl = "https://$($list[0])" }
    $Config.VerifyUrl = $Config.VerifyUrl.TrimEnd('/')
    if ($Config.VerifyUrl -notmatch '^https?://[A-Za-z0-9.:-]+$') { Stop-Deploy $EXIT_USAGE "Invalid --url: '$($Config.VerifyUrl)' (scheme://host[:port] only)." }

    $opts = @('-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=4')
    if ($Config.SshKey) { $opts += @('-i', $Config.SshKey, '-o', 'IdentitiesOnly=yes') }
    if ($Config.KnownHosts) { $opts += @('-o', "UserKnownHostsFile=$($Config.KnownHosts)") }
    $script:SshOpts = $opts
}

# ------------------------------------------------------------------ native helpers
function Resolve-Tool([string[]]$Candidates) {
    foreach ($c in $Candidates) {
        $cmd = Get-Command $c -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd) { return $cmd.Source }
    }
    return $null
}

# Runs a native command, captures stdout, prints stderr as plain text (PS 5.1 would otherwise
# turn stderr into terminating NativeCommandErrors under $ErrorActionPreference = 'Stop').
function Invoke-Native {
    param([string]$Exe, [string[]]$ArgList, [string]$InputText, [switch]$Quiet)
    $ErrorActionPreference = 'Continue'
    if ($PSBoundParameters.ContainsKey('InputText')) {
        $result = $InputText | & $Exe @ArgList 2>&1
    } else {
        $result = & $Exe @ArgList 2>&1
    }
    $code = $LASTEXITCODE
    $out = New-Object System.Collections.Generic.List[string]
    $err = New-Object System.Collections.Generic.List[string]
    foreach ($r in @($result)) {
        if ($r -is [System.Management.Automation.ErrorRecord]) {
            $line = $r.ToString()
            $err.Add($line)
            if (-not $Quiet) { Write-Host $line }
        } elseif ($null -ne $r) {
            $out.Add(([string]$r).TrimEnd("`r"))
        }
    }
    return [pscustomobject]@{ Code = $code; Out = $out.ToArray(); Err = $err.ToArray() }
}

# Runs a native command streaming its output (stdout + stderr) to the console.
function Invoke-Streamed {
    param([string]$Exe, [string[]]$ArgList)
    $ErrorActionPreference = 'Continue'
    & $Exe @ArgList 2>&1 | ForEach-Object { Write-Host ([string]$_) }
    return $LASTEXITCODE
}

function ConvertTo-ShQuote([string]$Value) { return "'" + ($Value -replace "'", "'\''") + "'" }

# Runs a bash script on the host with `bash -s`, passing values as quoted positional args.
function Invoke-RemoteScript {
    param([string]$TargetHost, [string]$Script, [string[]]$Arguments, [switch]$Quiet)
    $cmd = 'bash -s --'
    foreach ($a in $Arguments) { $cmd += ' ' + (ConvertTo-ShQuote $a) }
    # LF only, and a trailing newline so the CRLF PowerShell appends lands after `exit 0`.
    $payload = ($Script -replace "`r", '') + "`n"
    $sshArgs = @($script:SshOpts) + @('-p', $Config.Port, '--', "$($Config.User)@$TargetHost", $cmd)
    return Invoke-Native -Exe $script:Ssh -ArgList $sshArgs -InputText $payload -Quiet:$Quiet
}

function Get-Kv([string]$Key, [string[]]$Lines) {
    $value = ''
    foreach ($l in $Lines) { if ($l.StartsWith("$Key=")) { $value = $l.Substring($Key.Length + 1) } }
    return $value
}

# ------------------------------------------------------------------ remote scripts (bash)
$RemoteCommon = @'
set -euo pipefail
fail() { printf 'remote: %s\n' "$*" >&2; exit 4; }
check_web_root() {
  local dir="$1"
  case "$dir" in ''|/|*/../*|*/..|*/./*) fail "unsafe remote dir '$dir'" ;; esac
  [ "${dir#/}" != "$dir" ] || fail "remote dir must be absolute"
  [ -d "$dir" ] || fail "remote dir '$dir' does not exist (apply the caddy playbook first)"
  [ -w "$dir" ] || fail "remote dir '$dir' is not writable by $(id -un) (expected owner: jarvis_admin_user)"
  local bad tool
  bad="$(find "$dir" -mindepth 1 -maxdepth 4 -type d ! -writable -print -quit 2>/dev/null || true)"
  [ -z "$bad" ] || fail "subdirectory '$bad' is not writable by $(id -un)"
  for tool in rsync tar mktemp find; do
    command -v "$tool" >/dev/null 2>&1 || fail "'$tool' is not installed on the server"
  done
}
CACHE_DIR="${HOME}/.cache/jarvis-deploy"
BACKUP_DIR="${CACHE_DIR}/backups"
RSYNC_OPTS=(-a --no-owner --no-group '--chmod=D755,F644')
entry_asset() {
  grep -o 'src="/assets/[^"]*\.js"' "$1" | head -n 1 | sed 's/^src="//; s/"$//' || true
}
# Publish in passes: new hashed assets first (old ones stay, so open tabs keep working),
# index.html last for a near-atomic switch, then delete what is no longer in the source.
publish() {
  local src="$1" dst="$2"
  [ -f "$src/index.html" ] || fail "source '$src' has no index.html"
  rsync "${RSYNC_OPTS[@]}" --exclude=/index.html "$src/" "$dst/" </dev/null
  rsync "${RSYNC_OPTS[@]}" "$src/index.html" "$dst/index.html" </dev/null
  rsync "${RSYNC_OPTS[@]}" --delete "$src/" "$dst/" </dev/null
  printf 'JARVIS_ASSET=%s\n' "$(entry_asset "$dst/index.html")"
}
list_backups() {
  [ -d "$BACKUP_DIR" ] || return 0
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -print | sed 's|.*/||' \
    | { grep -E '^[0-9]{8}-[0-9]{6}(-[0-9]+)?$' || true; } | sort
}
'@

$RemotePrepare = @'
main() {
  local dir="$1" dry="$2"
  check_web_root "$dir"
  printf 'JARVIS_BACKUPS=%s\n' "$(list_backups | wc -l | tr -d ' ')"
  if [ "$dry" = "1" ]; then return 0; fi
  mkdir -p "$CACHE_DIR"
  chmod 700 "$CACHE_DIR"
  printf 'JARVIS_STAGE=%s\n' "$(mktemp -d "$CACHE_DIR/stage.XXXXXXXX")"
}
main "$@"
exit 0
'@

$RemoteApply = @'
STAGE=""
trap '[ -n "$STAGE" ] && rm -rf -- "$STAGE"' EXIT
main() {
  local dir="$1" stage="$2" keep="$3"
  case "$stage" in "$CACHE_DIR"/stage.*) ;; *) fail "unexpected staging dir '$stage'" ;; esac
  [ -d "$stage" ] || fail "staging dir '$stage' not found"
  STAGE="$stage"
  check_web_root "$dir"
  mkdir -p "$stage/site"
  tar -xzf "$stage/web.tar.gz" -C "$stage/site" --no-same-owner --no-same-permissions </dev/null
  [ -f "$stage/site/index.html" ] || fail "uploaded archive has no index.html"

  mkdir -p "$BACKUP_DIR"
  local ts backup n=1 old
  ts="$(date -u +%Y%m%d-%H%M%S)"
  backup="$BACKUP_DIR/$ts"
  while [ -e "$backup" ]; do backup="$BACKUP_DIR/$ts-$n"; n=$((n + 1)); done
  if [ -f "$dir/index.html" ]; then
    rsync -a "$dir/" "$backup/" </dev/null
    printf 'remote: backup of current web root -> %s\n' "$backup" >&2
  else
    printf 'remote: web root has no index.html, nothing to back up\n' >&2
  fi

  publish "$stage/site" "$dir"

  for old in $(list_backups | head -n "-$keep"); do
    rm -rf -- "${BACKUP_DIR:?}/$old"
    printf 'remote: pruned old backup %s\n' "$old" >&2
  done
}
main "$@"
exit 0
'@

$RemoteRollback = @'
main() {
  local dir="$1" dry="$2" latest
  check_web_root "$dir"
  latest="$(list_backups | tail -n 1)"
  [ -n "$latest" ] || fail "no backups found in $BACKUP_DIR"
  [ -f "$BACKUP_DIR/$latest/index.html" ] || fail "backup $latest has no index.html"
  printf 'remote: restoring backup %s (%s backup(s) stored)\n' "$latest" "$(list_backups | wc -l | tr -d ' ')" >&2
  if [ "$dry" = "1" ]; then
    printf 'JARVIS_ASSET=%s\n' "$(entry_asset "$BACKUP_DIR/$latest/index.html")"
    return 0
  fi
  publish "$BACKUP_DIR/$latest" "$dir"
  rm -rf -- "${BACKUP_DIR:?}/$latest"
  printf 'remote: backup %s consumed\n' "$latest" >&2
}
main "$@"
exit 0
'@

$RemoteCleanup = @'
case "$1" in "$HOME"/.cache/jarvis-deploy/stage.*) rm -rf -- "$1" ;; esac
exit 0
'@

# ------------------------------------------------------------------ local steps
function Invoke-Pnpm([string]$Task) {
    $pnpm = Resolve-Tool @('pnpm.cmd', 'pnpm')
    if ($pnpm) {
        $exe = $pnpm; $argList = @('run', $Task)
    } else {
        $pm = 'pnpm'
        try {
            $pkg = Get-Content -Raw -LiteralPath (Join-Path $RepoRoot 'package.json') | ConvertFrom-Json
            if ($pkg.packageManager -match '^pnpm@[0-9.]+$') { $pm = $pkg.packageManager }
        } catch { Write-Warn 'Could not read packageManager from package.json; using latest pnpm.' }
        $exe = Resolve-Tool @('npx.cmd', 'npx')
        if (-not $exe) { Stop-Deploy 1 'Neither pnpm nor npx found in PATH (install Node.js).' }
        $argList = @('--yes', $pm, 'run', $Task)
    }
    Push-Location -LiteralPath $WebDir
    try { return Invoke-Streamed -Exe $exe -ArgList $argList } finally { Pop-Location }
}

function Show-GitState {
    Write-Step 'Git state of apps/web'
    $git = Resolve-Tool @('git')
    if (-not $git) { Write-Warn 'git not found; cannot check for uncommitted changes.'; return }
    $status = Invoke-Native -Exe $git -ArgList @('-C', $RepoRoot, 'status', '--porcelain', '--', 'apps/web') -Quiet
    $changes = @($status.Out | Where-Object { $_ -ne '' })
    if ($changes.Count -gt 0) {
        Write-Warn "apps/web has uncommitted changes ($($changes.Count) paths): the deployed build will not match any commit."
    } else {
        $rev = Invoke-Native -Exe $git -ArgList @('-C', $RepoRoot, 'rev-parse', '--short', 'HEAD') -Quiet
        Write-Ok "apps/web is clean ($(@($rev.Out)[0]))"
    }
}

function Invoke-ChecksAndBuild {
    if (-not (Test-Path -LiteralPath $WebDir -PathType Container)) { Stop-Deploy 1 "apps/web not found at $WebDir" }
    if ($Config.SkipChecks) {
        Write-Warn '--skip-checks: skipping typecheck, lint and test.'
    } else {
        foreach ($task in @('typecheck', 'lint', 'test')) {
            Write-Step "pnpm $task (apps/web)"
            if ((Invoke-Pnpm $task) -ne 0) { Stop-Deploy $EXIT_CHECKS "'$task' failed; nothing was deployed." }
            Write-Ok $task
        }
    }
    Write-Step 'pnpm build (apps/web)'
    if ((Invoke-Pnpm 'build') -ne 0) { Stop-Deploy $EXIT_CHECKS 'build failed; nothing was deployed.' }
    Write-Ok 'build'
}

function Test-Dist {
    Write-Step 'Verifying dist/'
    $index = Join-Path $DistDir 'index.html'
    if (-not (Test-Path -LiteralPath $index -PathType Leaf)) { Stop-Deploy $EXIT_CHECKS 'dist/index.html not found.' }
    $html = [System.IO.File]::ReadAllText($index)
    foreach ($m in [regex]::Matches($html, '(?is)<script\b[^>]*>')) {
        if ($m.Value -notmatch '(?i)\ssrc=') { Stop-Deploy $EXIT_CHECKS "dist/index.html has an inline <script> (blocked by CSP script-src 'self'): $($m.Value)" }
    }
    if ($html -match '(?i)<[^>]+\son[a-z]+=') { Stop-Deploy $EXIT_CHECKS 'dist/index.html has inline event handlers (blocked by CSP).' }
    $maps = @(Get-ChildItem -LiteralPath $DistDir -Recurse -File -Filter '*.map')
    if ($maps.Count -gt 0) { Stop-Deploy $EXIT_CHECKS "Source maps found in dist (must not be published): $(($maps | Select-Object -First 5 | ForEach-Object { $_.Name }) -join ', ')" }
    $entry = [regex]::Match($html, 'src="(/assets/[^"]*\.js)"')
    if (-not $entry.Success) { Stop-Deploy $EXIT_CHECKS 'Could not find the entry script (/assets/*.js) in dist/index.html.' }
    $script:BuildAsset = $entry.Groups[1].Value
    $files = @(Get-ChildItem -LiteralPath $DistDir -Recurse -File)
    $kib = [math]::Ceiling((($files | Measure-Object -Property Length -Sum).Sum) / 1KB)
    Write-Ok "index.html ok, no inline scripts, no source maps ($($files.Count) files, $kib KiB, entry $($script:BuildAsset))"
}

function Select-DeployHost {
    Write-Step "Selecting SSH host ($($script:HostList -join ' '))"
    foreach ($h in $script:HostList) {
        $probeArgs = @($script:SshOpts) + @('-n', '-p', $Config.Port, '--', "$($Config.User)@$h", 'true')
        $r = Invoke-Native -Exe $script:Ssh -ArgList $probeArgs -Quiet
        if ($r.Code -eq 0) {
            $script:SelectedHost = $h
            Write-Ok "using $($Config.User)@${h}:$($Config.Port)"
            return
        }
        $reason = (@($r.Err | Where-Object { $_.Trim() -ne '' }) | Select-Object -Last 1)
        Write-Warn "$h unreachable: $reason"
    }
    Stop-Deploy $EXIT_REMOTE "No host reachable via key-based SSH ($($script:HostList -join ' ')). Check Tailscale/LAN, the key and known_hosts (connect once with: ssh $($Config.User)@<host>)."
}

function Confirm-Action([string]$Question) {
    if ($Config.Yes) { return }
    if ([Console]::IsInputRedirected) { Stop-Deploy $EXIT_USAGE 'No TTY to confirm; re-run with --yes.' }
    $answer = Read-Host "$Question [y/N]"
    if ($answer -notmatch '^[yYsS]$') { Stop-Deploy 1 'Aborted by user.' }
}

function Test-Http([string]$Expected) {
    if ($Config.SkipVerify) { Write-Warn '--skip-verify: HTTP checks skipped.'; return }
    $curl = Resolve-Tool @('curl.exe', 'curl')
    if (-not $curl) { Write-Warn 'curl not found; skipping HTTP checks.'; return }
    $url = $Config.VerifyUrl
    Write-Step "Verifying $url"

    $page = Invoke-Native -Exe $curl -ArgList @('-fsS', '--max-time', '15', "$url/") -Quiet
    $body = $page.Out -join "`n"
    if ($page.Code -ne 0) {
        Write-Warn "Could not fetch $url/ ($(@($page.Err) | Select-Object -Last 1)). Verify manually."
    } elseif ($Expected -and -not $body.Contains($Expected)) {
        Stop-Deploy $EXIT_VERIFY "$url/ does not reference $Expected (stale cache or wrong web root?)."
    } else {
        Write-Ok "index.html served with $(if ($Expected) { $Expected } else { 'expected content' })"
    }

    $health = Invoke-Native -Exe $curl -ArgList @('-sS', '-o', $(if ($IsWindowsHost) { 'NUL' } else { '/dev/null' }), '-w', '%{http_code}', '--max-time', '10', "$url/api/health") -Quiet
    $code = (@($health.Out) -join '').Trim()
    if ($code -eq '200') { Write-Ok '/api/health -> 200' } else { Write-Warn "/api/health -> $(if ($code -and $code -ne '000') { $code } else { 'no response' }) (API down? the static deploy is unaffected)." }

    $head = Invoke-Native -Exe $curl -ArgList @('-fsSI', '--max-time', '10', "$url/") -Quiet
    $csp = @($head.Out | Where-Object { $_ -match '^(?i)content-security-policy:' }) | Select-Object -First 1
    if (-not $csp) {
        Write-Warn "Content-Security-Policy header missing on $url/ (check the Caddyfile)."
    } elseif (-not $csp.Contains("script-src 'self'")) {
        Write-Warn "CSP present but without `"script-src 'self'`": $csp"
    } else {
        Write-Ok "CSP header present (script-src 'self')"
    }
    foreach ($h in @('strict-transport-security', 'x-content-type-options')) {
        if (-not (@($head.Out | Where-Object { $_ -match "^(?i)${h}:" }).Count)) { Write-Warn "Header $h missing." }
    }
    Write-Info "Open $url and check the browser console for CSP violations."
}

function Invoke-Rollback {
    Select-DeployHost
    Write-Step "Rollback on $($script:SelectedHost):$($Config.RemoteDir)"
    if (-not $Config.DryRun) { Confirm-Action "Restore the latest backup into $($Config.RemoteDir) on $($script:SelectedHost)?" }
    $dry = $(if ($Config.DryRun) { '1' } else { '0' })
    $r = Invoke-RemoteScript -TargetHost $script:SelectedHost -Script ($RemoteCommon + "`n" + $RemoteRollback) -Arguments @($Config.RemoteDir, $dry)
    if ($r.Code -ne 0) { Stop-Deploy $EXIT_TRANSFER 'Rollback failed (see remote messages above).' }
    $asset = Get-Kv 'JARVIS_ASSET' $r.Out
    if ($Config.DryRun) { Write-Ok "dry run: would restore a backup with entry $(if ($asset) { $asset } else { 'unknown' })"; return }
    Write-Ok "restored (entry $(if ($asset) { $asset } else { 'unknown' }))"
    Test-Http $asset
    Write-Ok 'Rollback finished.'
}

function Invoke-Deploy {
    Show-GitState
    Invoke-ChecksAndBuild
    Test-Dist
    Select-DeployHost

    Write-Step "Validating $($Config.RemoteDir) on $($script:SelectedHost)"
    $dry = $(if ($Config.DryRun) { '1' } else { '0' })
    $prep = Invoke-RemoteScript -TargetHost $script:SelectedHost -Script ($RemoteCommon + "`n" + $RemotePrepare) -Arguments @($Config.RemoteDir, $dry)
    if ($prep.Code -ne 0) { Stop-Deploy $EXIT_REMOTE 'Remote validation failed (see messages above).' }
    Write-Ok "writable by $($Config.User), rsync/tar present, $(Get-Kv 'JARVIS_BACKUPS' $prep.Out) backup(s) stored"

    if ($Config.DryRun) {
        Write-Ok "dry run: would upload dist/ ($($script:BuildAsset)) to $($Config.User)@$($script:SelectedHost):$($Config.RemoteDir), back up the current site and keep $($Config.Keep) backups."
        return
    }
    $stage = Get-Kv 'JARVIS_STAGE' $prep.Out
    if ($stage -notmatch '^/[A-Za-z0-9._/-]+/\.cache/jarvis-deploy/stage\.[A-Za-z0-9]+$') { Stop-Deploy $EXIT_REMOTE 'Unexpected remote staging path.' }
    $script:RemoteStage = $stage
    Confirm-Action "Deploy $($script:BuildAsset) to $($Config.User)@$($script:SelectedHost):$($Config.RemoteDir)?"

    Write-Step 'Packing dist/'
    $script:LocalTmp = Join-Path ([System.IO.Path]::GetTempPath()) ('jarvis-deploy.' + [guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory -Path $script:LocalTmp | Out-Null
    $archive = Join-Path $script:LocalTmp 'web.tar.gz'
    $tar = Resolve-Tool @((Join-Path $env:SystemRoot 'System32\tar.exe'), 'tar')
    if (-not $tar) { Stop-Deploy 1 'tar not found (Windows 10+ ships tar.exe).' }
    $t = Invoke-Native -Exe $tar -ArgList @('-czf', $archive, '-C', $DistDir, '.')
    if ($t.Code -ne 0) { Stop-Deploy $EXIT_TRANSFER 'tar failed.' }
    Write-Ok "$([math]::Ceiling((Get-Item -LiteralPath $archive).Length / 1KB)) KiB archive"

    Write-Step "Uploading to $($script:SelectedHost)"
    $scpArgs = @('-q') + @($script:SshOpts) + @('-P', $Config.Port, '--', $archive, "$($Config.User)@$($script:SelectedHost):$stage/web.tar.gz")
    $s = Invoke-Native -Exe $script:Scp -ArgList $scpArgs
    if ($s.Code -ne 0) { Stop-Deploy $EXIT_TRANSFER 'scp failed.' }
    Write-Ok 'uploaded'

    Write-Step 'Publishing (backup, assets, index.html, cleanup)'
    $r = Invoke-RemoteScript -TargetHost $script:SelectedHost -Script ($RemoteCommon + "`n" + $RemoteApply) -Arguments @($Config.RemoteDir, $stage, $Config.Keep)
    if ($r.Code -ne 0) { Stop-Deploy $EXIT_TRANSFER 'Remote publish failed (see messages above). Use --rollback if the site is broken.' }
    $script:RemoteStage = ''
    $deployed = Get-Kv 'JARVIS_ASSET' $r.Out
    if ($deployed -ne $script:BuildAsset) { Stop-Deploy $EXIT_VERIFY "Web root references '$deployed', expected '$($script:BuildAsset)'." }
    Write-Ok "published $($script:BuildAsset)"

    Test-Http $script:BuildAsset
    Write-Ok 'Deploy finished.'
}

# ------------------------------------------------------------------ main
$IsWindowsHost = [System.Environment]::OSVersion.Platform -eq [System.PlatformID]::Win32NT
$script:BuildAsset = ''
try {
    Read-Arguments
    Test-Config
    $script:Ssh = Resolve-Tool @('ssh.exe', 'ssh')
    $script:Scp = Resolve-Tool @('scp.exe', 'scp')
    if (-not $script:Ssh -or -not $script:Scp) { Stop-Deploy 1 'ssh/scp not found (install the Windows OpenSSH client).' }
    if ($Config.DryRun) { Write-Warn 'DRY RUN: nothing will be changed on the server.' }
    if ($Config.Rollback) { Invoke-Rollback } else { Invoke-Deploy }
    $script:ExitCode = 0
} catch {
    $msg = $_.Exception.Message
    if ($msg -ne 'JARVIS_DEPLOY_ABORT' -and $msg -ne 'JARVIS_DEPLOY_HELP') {
        if ($UseColor) { Write-Host 'FAIL ' -ForegroundColor Red -NoNewline } else { Write-Host 'FAIL ' -NoNewline }
        Write-Host "Unexpected error: $msg"
        $script:ExitCode = 1
    }
} finally {
    if ($script:RemoteStage -and $script:SelectedHost) {
        try {
            $c = Invoke-RemoteScript -TargetHost $script:SelectedHost -Script $RemoteCleanup -Arguments @($script:RemoteStage) -Quiet
            if ($c.Code -ne 0) { Write-Warn "Could not clean remote staging dir $($script:RemoteStage)" }
        } catch { Write-Warn "Could not clean remote staging dir $($script:RemoteStage)" }
    }
    if ($script:LocalTmp -and (Test-Path -LiteralPath $script:LocalTmp)) {
        Remove-Item -LiteralPath $script:LocalTmp -Recurse -Force -ErrorAction SilentlyContinue
    }
}
exit $script:ExitCode
