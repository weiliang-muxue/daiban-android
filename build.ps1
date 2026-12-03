param([switch]$SkipLint)
$ErrorActionPreference = 'Stop'
$projectRoot = $PSScriptRoot
$sdk = Join-Path $projectRoot 'build-tools\android-sdk'
$jdkRoot = Join-Path $projectRoot 'build-tools\jdk17'
if (Test-Path -LiteralPath $jdkRoot) {
    $env:JAVA_HOME = (Get-ChildItem -LiteralPath $jdkRoot -Directory | Select-Object -First 1).FullName
}
if (Test-Path -LiteralPath $sdk) { $env:ANDROID_HOME = $sdk }
if (!$env:DAIBAN_KEYSTORE) {
    $legacyKey = Join-Path $projectRoot '签名备份\原版签名.keystore'
    if (!(Test-Path -LiteralPath $legacyKey)) { throw 'Set DAIBAN_KEYSTORE and signing environment variables to your private key.' }
    $env:DAIBAN_KEYSTORE = $legacyKey
    $env:DAIBAN_STORE_PASSWORD = 'android'
    $env:DAIBAN_KEY_ALIAS = 'androiddebugkey'
    $env:DAIBAN_KEY_PASSWORD = 'android'
}
$gradle = Join-Path $projectRoot 'build-tools\gradle-8.7\bin\gradle.bat'
if (!(Test-Path -LiteralPath $gradle)) { $gradle = Join-Path $projectRoot '源码\android\gradlew.bat' }
Push-Location (Join-Path $projectRoot '源码\android')
try {
    $buildTasks = @(':app:assembleRelease')
    if (!$SkipLint) { $buildTasks += ':app:lintRelease' }
    & $gradle --no-daemon @buildTasks
    if ($LASTEXITCODE -ne 0) { throw 'Gradle build failed' }
    $outputDir = Join-Path $projectRoot 'exe'
    New-Item -ItemType Directory -Path $outputDir -Force | Out-Null
    $metadata = Get-Content -Raw -Encoding UTF8 'app/build/outputs/apk/release/output-metadata.json' | ConvertFrom-Json
    $versionName = $metadata.elements[0].versionName
    if ($versionName -notmatch '^\d+\.\d+\.\d+$') { throw 'Missing Android versionName in release metadata.' }
    $apkName = "每日任务-v$versionName.apk"
    $apk = Join-Path $outputDir $apkName
    Copy-Item -LiteralPath 'app\build\outputs\apk\release\app-release.apk' -Destination $apk
    $hash = (Get-FileHash -LiteralPath $apk -Algorithm SHA256).Hash.ToLowerInvariant()
    [IO.File]::WriteAllText((Join-Path $outputDir 'SHA256SUMS.txt'), "$hash  $apkName`n", [Text.UTF8Encoding]::new($false))
    Write-Output "APK: $apk"
} finally { Pop-Location }
