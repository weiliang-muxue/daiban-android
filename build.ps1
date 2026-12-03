param([switch]$SkipLint)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$toolRoot = if ($env:DAIBAN_TOOL_ROOT) { $env:DAIBAN_TOOL_ROOT } else { $projectRoot }
if (!(Test-Path -LiteralPath (Join-Path $toolRoot 'build-tools')) -and (Test-Path -LiteralPath (Join-Path (Split-Path $projectRoot) 'build-tools'))) { $toolRoot = Split-Path $projectRoot }
$sdk = Join-Path $toolRoot 'build-tools\android-sdk'
$jdkRoot = Join-Path $toolRoot 'build-tools\jdk17'
if (Test-Path -LiteralPath $jdkRoot) {
    $env:JAVA_HOME = (Get-ChildItem -LiteralPath $jdkRoot -Directory | Select-Object -First 1).FullName
}
if (Test-Path -LiteralPath $sdk) { $env:ANDROID_HOME = $sdk }
if (!$env:DAIBAN_KEYSTORE) {
    $legacyKey = Join-Path $toolRoot '签名备份\原版签名.keystore'
    if (!(Test-Path -LiteralPath $legacyKey)) { throw 'Set DAIBAN_KEYSTORE and signing environment variables to your private key.' }
    $env:DAIBAN_KEYSTORE = $legacyKey
    $env:DAIBAN_STORE_PASSWORD = 'android'
    $env:DAIBAN_KEY_ALIAS = 'androiddebugkey'
    $env:DAIBAN_KEY_PASSWORD = 'android'
}
$gradle = Join-Path $toolRoot 'build-tools\gradle-8.7\bin\gradle.bat'
if (!(Test-Path -LiteralPath $gradle)) { $gradle = Join-Path $projectRoot '源码\android\gradlew.bat' }
& python (Join-Path $projectRoot 'tools\prepare_voice.py')
if ($LASTEXITCODE -ne 0) { throw 'Offline model preparation failed' }
Push-Location (Join-Path $projectRoot '源码\android')
try {
    $buildTasks = @(':app:assembleRelease')
    if (!$SkipLint) { $buildTasks += ':app:lintRelease' }
    & $gradle --no-daemon @buildTasks
    if ($LASTEXITCODE -ne 0) { throw 'Gradle build failed' }
    $outputDir = Join-Path $toolRoot 'exe'
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    $metadata = Get-Content -Raw -Encoding UTF8 'app/build/outputs/apk/release/output-metadata.json' | ConvertFrom-Json
    $versionName = $metadata.elements[0].versionName
    if ([string]::IsNullOrWhiteSpace($versionName) -or $versionName.IndexOfAny([IO.Path]::GetInvalidFileNameChars()) -ge 0) { throw 'Invalid Android versionName in release metadata.' }
    $apkName = "语音-v$versionName.apk"
    $apk = Join-Path $outputDir $apkName
    Copy-Item -LiteralPath 'app\build\outputs\apk\release\app-release.apk' -Destination $apk
    $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $outputDir 'VOICE-SHA256SUMS.txt'), "$hash  $apkName`n", [Text.UTF8Encoding]::new($false))
    Write-Output "APK: $apk"
} finally { Pop-Location }
