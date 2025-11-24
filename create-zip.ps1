# Chrome Extension ZIP Generator
# Auto-reads version from manifest.json

Write-Host "Chzzk Timetable Extension Packager" -ForegroundColor Cyan
Write-Host ""

$manifestPath = "manifest.json"
if (-not (Test-Path $manifestPath)) {
    Write-Host "ERROR: manifest.json not found" -ForegroundColor Red
    Read-Host "Press Enter to exit"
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
    "popup.html", "popup.js", "popup.css",
    "admin.html", "admin.js", "admin.css", "admin-config.js",
    "background.js",
    "content.js", "content.css",
    "utils.js",
    "firebase-config.js", "firebase-service.js",
    "privacy.html"
)

foreach ($file in $files) {
    if (Test-Path $file) {
        Copy-Item $file -Destination $tempDir
        Write-Host "  $file"
    }
}

if (Test-Path "firebase-sdk") {
    Copy-Item -Recurse "firebase-sdk" -Destination $tempDir
    Write-Host "  firebase-sdk/"
}

if (Test-Path "images") {
    Copy-Item -Recurse "images" -Destination $tempDir
    Write-Host "  images/"
}

Write-Host ""
$zipName = "chzzk-timetable-v$version.zip"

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

Write-Host ""
Read-Host "Press Enter to exit"
