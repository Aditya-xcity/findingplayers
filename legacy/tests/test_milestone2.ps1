param (
    [string]$DbPassword = $env:TEAMFORGE_DB_PASSWORD
)

$ErrorActionPreference = "Continue"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  TeamForge Milestone 2: Security & Logic Verification" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

if (-not $DbPassword) {
    $DbPassword = Read-Host -Prompt "Enter MySQL root password for TEAMFORGE_DB_PASSWORD" -AsSecureString
    $BSTR = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($DbPassword)
    $DbPassword = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($BSTR)
}

$env:TEAMFORGE_DB_PASSWORD = $DbPassword

$exePath = "backend-cpp\build-msvc\Debug\teamforge.exe"
if (-not (Test-Path $exePath)) {
    Write-Host "[FAIL] Executable not found at $exePath. Run 'cmake --build backend-cpp/build-msvc --config Debug' first." -ForegroundColor Red
    exit 1
}

Write-Host "`n[INFO] Starting TeamForge backend on port 18080..." -ForegroundColor Yellow
$processInfo = New-Object System.Diagnostics.ProcessStartInfo
$processInfo.FileName = (Resolve-Path $exePath).Path
$processInfo.EnvironmentVariables["TEAMFORGE_DB_PASSWORD"] = $DbPassword
$processInfo.UseShellExecute = $false
$processInfo.RedirectStandardOutput = $true
$processInfo.RedirectStandardError = $true
$backendProcess = [System.Diagnostics.Process]::Start($processInfo)

Start-Sleep -Seconds 2

$baseUrl = "http://127.0.0.1:18080"
try {
    $health = Invoke-RestMethod -Uri "$baseUrl/health" -Method GET -TimeoutSec 3
    Write-Host "[PASS] Backend is live: $($health.message)" -ForegroundColor Green
} catch {
    Write-Host "[FAIL] Could not connect to backend at $baseUrl/health. Check DB password or port." -ForegroundColor Red
    if ($backendProcess -and -not $backendProcess.HasExited) { $backendProcess.Kill() }
    exit 1
}

$passed = 0
$failed = 0

function Assert-Test {
    param (
        [string]$Name,
        [bool]$Condition,
        [string]$Details = ""
    )
    if ($Condition) {
        Write-Host "  [PASS] $Name" -ForegroundColor Green
        $script:passed++
    } else {
        Write-Host "  [FAIL] $Name - $Details" -ForegroundColor Red
        $script:failed++
    }
}

Write-Host "`n--- Running Security & Logic Test Cases ---" -ForegroundColor Yellow

try {
    $res = Invoke-WebRequest -Uri "$baseUrl/api/projects/1" -Method PUT -Body '{"title":"Hack","description":"Hack","domain":"Web","max_members":4,"status":"open"}' -ContentType "application/json" -SkipHttpErrorCheck
    Assert-Test "PUT /api/projects/1 unauthenticated is rejected" ($res.StatusCode -eq 401) "Status: $($res.StatusCode)"
} catch {
    Assert-Test "PUT /api/projects/1 unauthenticated is rejected" ($_.Exception.Response.StatusCode.value__ -eq 401)
}

$aaravToken = $null
try {
    $loginBody = @{ email = "aarav@example.com"; password = "Password123!" } | ConvertTo-Json
    $loginRes = Invoke-RestMethod -Uri "$baseUrl/api/users/login" -Method POST -Body $loginBody -ContentType "application/json"
    $aaravToken = $loginRes.access_token
    Assert-Test "Login as Aarav (Project 1 Creator)" ($loginRes.user_id -eq 1 -and $aaravToken -ne $null) "User ID: $($loginRes.user_id)"
} catch {
    Assert-Test "Login as Aarav" $false $_.Exception.Message
}

$diyaToken = $null
try {
    $loginBody = @{ email = "diya@example.com"; password = "Password123!" } | ConvertTo-Json
    $loginRes = Invoke-RestMethod -Uri "$baseUrl/api/users/login" -Method POST -Body $loginBody -ContentType "application/json"
    $diyaToken = $loginRes.access_token
    Assert-Test "Login as Diya (Non-owner of Project 1)" ($loginRes.user_id -eq 2 -and $diyaToken -ne $null) "User ID: $($loginRes.user_id)"
} catch {
    Assert-Test "Login as Diya" $false $_.Exception.Message
}

if ($diyaToken) {
    try {
        $headers = @{ Authorization = "Bearer $diyaToken" }
        $updateBody = @{ title = "Hijacked"; description = "Desc"; domain = "Web"; max_members = 4; status = "open" } | ConvertTo-Json
        $res = Invoke-WebRequest -Uri "$baseUrl/api/projects/1" -Method PUT -Headers $headers -Body $updateBody -ContentType "application/json" -SkipHttpErrorCheck
        Assert-Test "Non-owner cannot modify project (HTTP 403)" ($res.StatusCode -eq 403) "Status: $($res.StatusCode)"
    } catch {
        Assert-Test "Non-owner cannot modify project (HTTP 403)" ($_.Exception.Response.StatusCode.value__ -eq 403)
    }
}

if ($aaravToken) {
    try {
        $headers = @{ Authorization = "Bearer $aaravToken" }
        $updateBody = @{ title = "TeamForge Platform"; description = "A student collaboration platform."; domain = "Web Development"; max_members = 4; status = "open" } | ConvertTo-Json
        $res = Invoke-RestMethod -Uri "$baseUrl/api/projects/1" -Method PUT -Headers $headers -Body $updateBody -ContentType "application/json"
        Assert-Test "Owner can update project (HTTP 200)" ($res.message -eq "Project updated successfully" -or $res.project_id -eq 1)
    } catch {
        Assert-Test "Owner can update project (HTTP 200)" $false $_.Exception.Message
    }
}

if ($diyaToken) {
    try {
        $headers = @{ Authorization = "Bearer $diyaToken" }
        $profile = Invoke-RestMethod -Uri "$baseUrl/api/users/1" -Method GET -Headers $headers
        Assert-Test "Cross-user profile inspection succeeds (HTTP 200)" ($profile.user_id -eq 1 -and $profile.name -eq "Aarav Sharma") "Name: $($profile.name)"
        Assert-Test "Profile includes dsa_experience" ($profile.dsa_experience -ne $null) "DSA Level: $($profile.dsa_experience)"
    } catch {
        Assert-Test "Cross-user profile inspection succeeds" $false $_.Exception.Message
    }
}

if ($diyaToken) {
    try {
        $headers = @{ Authorization = "Bearer $diyaToken" }
        $newProj = @{
            title = "Algorithmic Visualizer"
            description = "Interactive visualization of sorting and graph algorithms in React."
            domain = "Computer Science"
            max_members = 3
            status = "open"
        } | ConvertTo-Json
        $createRes = Invoke-RestMethod -Uri "$baseUrl/api/projects" -Method POST -Headers $headers -Body $newProj -ContentType "application/json"
        Assert-Test "Project creation returns 201" ($createRes.project_id -gt 0) "Project ID: $($createRes.project_id)"
    } catch {
        Assert-Test "Project creation returns 201" $false $_.Exception.Message
    }
}

if ($aaravToken) {
    try {
        $headers = @{ Authorization = "Bearer $aaravToken" }
        $applyBody = @{ message = "I would like to contribute." } | ConvertTo-Json
        $res = Invoke-WebRequest -Uri "$baseUrl/api/projects/1/apply" -Method POST -Headers $headers -Body $applyBody -ContentType "application/json" -SkipHttpErrorCheck
        Assert-Test "Owner cannot apply to own project (HTTP 403)" ($res.StatusCode -eq 403) "Status: $($res.StatusCode)"
    } catch {
        Assert-Test "Owner cannot apply to own project" ($_.Exception.Response.StatusCode.value__ -eq 403)
    }
}

if ($backendProcess -and -not $backendProcess.HasExited) {
    Write-Host "`n[INFO] Stopping backend process..." -ForegroundColor Yellow
    $backendProcess.Kill()
}

Write-Host "`n==========================================================" -ForegroundColor Cyan
Write-Host "  Results: $passed Passed, $failed Failed" -ForegroundColor $(if ($failed -eq 0) { "Green" } else { "Red" })
Write-Host "==========================================================" -ForegroundColor Cyan
