# Build the Android APK with a project-isolated Gradle cache.
$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path $PSScriptRoot -Parent
$AndroidDir = Join-Path $RepoRoot 'apps\android'
$GradleHome = Join-Path $RepoRoot 'storage\gradle-home'
$Wrapper = Join-Path $AndroidDir 'gradlew.bat'
$Apk = Join-Path $AndroidDir 'app\build\outputs\apk\debug\app-debug.apk'

if (-not (Test-Path $Wrapper)) { throw "Gradle wrapper not found: $Wrapper" }
New-Item -ItemType Directory -Path $GradleHome -Force | Out-Null
$env:GRADLE_USER_HOME = $GradleHome
Push-Location $AndroidDir
try {
    & $Wrapper --no-daemon --max-workers=1 assembleDebug
    $BuildExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($BuildExit -ne 0) { exit $BuildExit }
if (-not (Test-Path $Apk)) { throw "Gradle reported success but APK is missing: $Apk" }
$Info = Get-Item $Apk
Write-Host "ANDROID_BUILD_SUCCESS"
Write-Host "APK_PATH=$($Info.FullName)"
Write-Host "APK_SIZE_BYTES=$($Info.Length)"
