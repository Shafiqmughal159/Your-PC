param(
    [string]$SigningPropertiesPath = $env:YOURPC_SIGNING_PROPERTIES
)

$ErrorActionPreference = 'Stop'
$RepoRoot = Split-Path $PSScriptRoot -Parent
$AndroidDir = Join-Path $RepoRoot 'apps\android'
$GradleHome = Join-Path $RepoRoot 'storage\gradle-home'
$Wrapper = Join-Path $AndroidDir 'gradlew.bat'

if (-not $SigningPropertiesPath) {
    throw 'Provide -SigningPropertiesPath or set YOURPC_SIGNING_PROPERTIES to a private signing properties file.'
}
if (-not (Test-Path -LiteralPath $SigningPropertiesPath -PathType Leaf)) {
    throw "Signing properties file not found: $SigningPropertiesPath"
}

$env:YOURPC_SIGNING_PROPERTIES = (Resolve-Path -LiteralPath $SigningPropertiesPath).Path
$env:GRADLE_USER_HOME = $GradleHome
New-Item -ItemType Directory -Path $GradleHome -Force | Out-Null

Push-Location $AndroidDir
try {
    & $Wrapper --no-daemon --max-workers=1 --console=plain assembleRelease
    $BuildExit = $LASTEXITCODE
} finally {
    Pop-Location
}
if ($BuildExit -ne 0) { exit $BuildExit }

$Apk = Join-Path $AndroidDir 'app\build\outputs\apk\release\app-release.apk'
if (-not (Test-Path -LiteralPath $Apk)) {
    throw "Gradle reported success but signed release APK is missing: $Apk"
}

$Info = Get-Item -LiteralPath $Apk
Write-Host 'ANDROID_SIGNED_RELEASE_BUILD_SUCCESS'
Write-Host "APK_PATH=$($Info.FullName)"
Write-Host "APK_SIZE_BYTES=$($Info.Length)"
