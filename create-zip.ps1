# Chrome Extension ZIP Generator
# Auto-reads version from manifest.json, outputs to releases/

Write-Host "Chzzk Timetable Extension Packager" -ForegroundColor Cyan
Write-Host ""

$manifestPath = "manifest.json"
if (-not (Test-Path $manifestPath)) {
    Write-Host "ERROR: manifest.json not found" -ForegroundColor Red
    exit 1
}

$manifest = Get-Content $manifestPath -Raw -Encoding UTF8 | ConvertFrom-Json
$version = $manifest.version
Write-Host "Version: $version" -ForegroundColor Green
Write-Host ""

$tempDir = "chzzk-timetable-temp"
if (Test-Path $tempDir) {
    Remove-Item -Recurse -Force $tempDir
}
New-Item -ItemType Directory -Force -Path $tempDir | Out-Null

Write-Host "Copying files..." -ForegroundColor Yellow

$files = @(
    "manifest.json",
    "popup.html", "popup.js", "popup-sheets.js", "popup.css",
    "settings.html", "settings.js", "settings.css",
    "admin.html", "admin.js", "admin-service.js", "admin.css", "admin-config.js",
    "background.js",
    "content.js", "content.css", "timetable-modal.js", "timetable-modal.css",
    "external-upload.js", "external-upload.css",
    "channel-directory.js", "channel-search.js", "channel-search.css",
    "image-host.js",
    "platform.js", "utils.js", "image-fallback.js", "image-fallback.css",
    "qrcode-generator.js",
    "firebase-config.js", "firebase-service.js", "timetable-status.js",
    "privacy.html"
)

foreach ($file in $files) {
    if (Test-Path $file) {
        Copy-Item $file -Destination $tempDir
        Write-Host "  $file"
    } else {
        Write-Host "  MISSING: $file" -ForegroundColor Red
    }
}

# 배포판에는 키가 필요한 관리자 기능을 넣지 않는다:
# FlareBridge 호스트 권한을 매니페스트에서 뺀다 (기존 사용자에게 권한 재요청이 뜨지 않게)
$releaseManifest = Join-Path $tempDir "manifest.json"
$text = [System.IO.File]::ReadAllText((Resolve-Path $releaseManifest), [System.Text.Encoding]::UTF8)
$text = $text -replace ',\s*"https://flarebridge\.vercel\.app/\*"', ''
[System.IO.File]::WriteAllText((Resolve-Path $releaseManifest), $text, (New-Object System.Text.UTF8Encoding $false))
if ($text -match 'flarebridge') {
    Write-Host "ERROR: release manifest still has flarebridge permission" -ForegroundColor Red
    exit 1
}
Write-Host "  manifest.json: flarebridge permission removed for release"

# 실제 API 키가 든 image-host-config.js는 배포본에 넣지 않는다 (키 없는 템플릿으로 대체)
Copy-Item "image-host-config.example.js" -Destination (Join-Path $tempDir "image-host-config.js")
Write-Host "  image-host-config.js (example, no key)"

if (Test-Path "firebase-sdk") {
    Copy-Item -Recurse "firebase-sdk" -Destination $tempDir
    Write-Host "  firebase-sdk/"
}

# 아이콘 + 데모 이미지만 포함 (스크린샷/작업용 이미지는 제외)
if (Test-Path "images") {
    $imgDest = Join-Path $tempDir "images"
    New-Item -ItemType Directory -Force -Path $imgDest | Out-Null
    Get-ChildItem "images" -File |
        Where-Object { $_.Name -match '^(icon.*|timetable.*)\.png$' } |
        ForEach-Object {
            Copy-Item $_.FullName -Destination $imgDest
            Write-Host "  images/$($_.Name)"
        }
}

Write-Host ""
if (-not (Test-Path "releases")) {
    New-Item -ItemType Directory -Force -Path "releases" | Out-Null
}
$zipName = "releases/chzzk-timetable-v$version.zip"

if (Test-Path $zipName) {
    Remove-Item $zipName
}

Write-Host "Creating ZIP..." -ForegroundColor Yellow
Compress-Archive -Path "$tempDir\*" -DestinationPath $zipName -Force
Remove-Item -Recurse -Force $tempDir

if (Test-Path $zipName) {
    $size = (Get-Item $zipName).Length / 1MB
    Write-Host ""
    Write-Host "SUCCESS!" -ForegroundColor Green
    Write-Host "File: $zipName"
    Write-Host "Size: $([math]::Round($size, 2)) MB"
} else {
    Write-Host "FAILED" -ForegroundColor Red
}
