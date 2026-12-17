# Starts everything needed for local development, each in its own window, skipping what is already running:
#   1. private dev MySQL on port 3307   (data in %USERPROFILE%\mysql-teamforge-dev - NEVER touches your MySQL on 3306)
#   2. Flask backend   http://127.0.0.1:5000
#   3. Vite frontend   http://127.0.0.1:5173
# Run via start.bat, or:  powershell -ExecutionPolicy Bypass -File scripts\start.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot

function Test-Port($port) { [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) }
function Wait-Until($seconds, [scriptblock]$test) {
    for ($i = 0; $i -lt $seconds; $i++) { if (& $test) { return $true }; Start-Sleep -Seconds 1 }
    return $false
}

if (-not (Test-Path "$root\backend\.env")) { throw "backend\.env is missing. Run scripts\setup.ps1 first." }
if (-not (Test-Path "$root\frontend\node_modules")) { throw "Frontend packages are missing. Run scripts\setup.ps1 first." }

# read DB settings from backend\.env
$cfg = @{}
Get-Content "$root\backend\.env" | ForEach-Object { if ($_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() } }
$dbPort = [int]$cfg["DB_PORT"]

# ---- 1. private dev MySQL (only when backend\.env points at port 3307) ----
if ($dbPort -eq 3307) {
    $mysqld = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysqld.exe"
    $base = "C:\Program Files\MySQL\MySQL Server 8.0"
    $data = Join-Path $env:USERPROFILE "mysql-teamforge-dev\data"
    if (Test-Port 3307) {
        Write-Host "Dev MySQL (3307) already running." -ForegroundColor DarkGray
    } elseif (-not (Test-Path "$data\mysql")) {
        throw "Dev MySQL data folder not found at $data. Create it once with: & '$mysqld' --initialize-insecure --basedir='$base' --datadir='$data'  then load database\schema.sql and seed.sql (setup.ps1 -LoadDatabase)."
    } else {
        Write-Host "Starting dev MySQL on port 3307 ..." -ForegroundColor Cyan
        $log = Join-Path $env:USERPROFILE "mysql-teamforge-dev"
        Start-Process -FilePath $mysqld -WindowStyle Hidden `
            -ArgumentList "--basedir=`"$base`"", "--datadir=`"$data`"", "--port=3307", "--bind-address=127.0.0.1", "--mysqlx=OFF", "--console" `
            -RedirectStandardOutput "$log\out.log" -RedirectStandardError "$log\err.log" | Out-Null
        if (-not (Wait-Until 40 { Test-Port 3307 })) { throw "Dev MySQL did not start. See $log\err.log" }
        Write-Host "Dev MySQL is up." -ForegroundColor Green
    }
}

# ---- 2. backend ----
if (Test-Port 5000) {
    Write-Host "Backend (5000) already running." -ForegroundColor DarkGray
} else {
    Write-Host "Starting backend ..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='TeamForge backend'; Set-Location '$root\backend'; python app.py" | Out-Null
}

# ---- 3. frontend ----
if (Test-Port 5173) {
    Write-Host "Frontend (5173) already running." -ForegroundColor DarkGray
} else {
    Write-Host "Starting frontend ..." -ForegroundColor Cyan
    Start-Process powershell -ArgumentList "-NoExit", "-Command", "`$host.UI.RawUI.WindowTitle='TeamForge frontend'; Set-Location '$root\frontend'; npm run dev" | Out-Null
}

$apiUp = Wait-Until 40 { try { (Invoke-RestMethod "http://127.0.0.1:5000/api/health" -TimeoutSec 2).ok } catch { $false } }
$webUp = Wait-Until 40 { Test-Port 5173 }
if ($apiUp) { Write-Host "Backend healthy:  http://127.0.0.1:5000/api/health" -ForegroundColor Green }
else { Write-Host "Backend did not answer - check its window (is MySQL up and backend\.env correct?)." -ForegroundColor Yellow }
if ($webUp) { Write-Host "Website:          http://127.0.0.1:5173" -ForegroundColor Green; Start-Process "http://127.0.0.1:5173" }
else { Write-Host "Frontend did not start - check its window." -ForegroundColor Yellow }
if (-not ($apiUp -and $webUp)) { exit 1 }
