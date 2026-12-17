# One-time setup for TeamForge on Windows.   Run from the repo root:   powershell -ExecutionPolicy Bypass -File scripts\setup.ps1
# Optional switch:  -LoadDatabase   (drops + recreates teamforge_db from database\schema.sql and database\seed.sql)
param([switch]$LoadDatabase)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

function Need($cmd, $hint) {
    if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { throw "$cmd was not found. $hint" }
}
Need python "Install Python 3.10+ from https://www.python.org (tick 'Add to PATH')."
Need node   "Install Node.js 18+ from https://nodejs.org."
Need npm    "Install Node.js 18+ from https://nodejs.org."

Write-Host "==> Installing backend packages" -ForegroundColor Cyan
python -m pip install -r backend\requirements.txt
if ($LASTEXITCODE -ne 0) { throw "pip install failed" }

Write-Host "==> Installing frontend packages" -ForegroundColor Cyan
Push-Location frontend
npm install --no-audit --no-fund
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "npm install failed" }
Pop-Location

$envFile = "backend\.env"
if (-not (Test-Path $envFile)) {
    Write-Host "==> Creating backend\.env (with a fresh random JWT secret)" -ForegroundColor Cyan
    $secret = python -c "import secrets; print(secrets.token_hex(32))"
    (Get-Content backend\.env.example) -replace '^JWT_SECRET_KEY=.*$', "JWT_SECRET_KEY=$secret" | Set-Content $envFile -Encoding utf8
    Write-Host "    EDIT backend\.env and set DB_PASSWORD (and DB_PORT if MySQL is not on 3306)." -ForegroundColor Yellow
}

if ($LoadDatabase) {
    $cfg = @{}
    Get-Content $envFile | ForEach-Object { if ($_ -match '^\s*([A-Z_]+)\s*=\s*(.*)$') { $cfg[$Matches[1]] = $Matches[2].Trim() } }
    $mysql = (Get-Command mysql -ErrorAction SilentlyContinue).Source
    if (-not $mysql) { $mysql = "C:\Program Files\MySQL\MySQL Server 8.0\bin\mysql.exe" }
    if (-not (Test-Path $mysql)) { throw "mysql.exe not found. Add MySQL's bin folder to PATH." }
    $env:MYSQL_PWD = $cfg["DB_PASSWORD"]
    Write-Host "==> Loading schema + seed into MySQL at $($cfg['DB_HOST']):$($cfg['DB_PORT']) (this DROPS teamforge_db)" -ForegroundColor Cyan
    foreach ($f in "database\schema.sql", "database\seed.sql") {
        cmd /c "`"$mysql`" --host=$($cfg['DB_HOST']) --port=$($cfg['DB_PORT']) --user=$($cfg['DB_USER']) < $f"
        if ($LASTEXITCODE -ne 0) { Remove-Item Env:MYSQL_PWD; throw "Loading $f failed" }
    }
    Remove-Item Env:MYSQL_PWD
    Write-Host "    Database ready. Demo login: aditya@example.com / Password123!" -ForegroundColor Green
}

Write-Host "`nSetup finished. Start the app with:  powershell -ExecutionPolicy Bypass -File scripts\start.ps1" -ForegroundColor Green
