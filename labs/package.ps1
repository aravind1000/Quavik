$ErrorActionPreference = 'Stop'
$LabRoot = [IO.Path]::GetFullPath($PSScriptRoot)
$LabIds = @('the-last-seat','the-slow-catalogue','the-half-finished-order','the-stale-profile','the-retry-spiral')
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem
foreach ($LabId in $LabIds) {
  $ManifestPath = Join-Path $LabRoot "$LabId/manifest.json"
  $Manifest = Get-Content -LiteralPath $ManifestPath -Raw | ConvertFrom-Json
  if ($Manifest.id -ne $LabId -or $Manifest.contentVersion -isnot [int] -or $Manifest.contentVersion -lt 1 -or $Manifest.contentVersion -gt 1000000) { throw 'Invalid authored lab version' }
  $VersionRoot = [IO.Path]::GetFullPath((Join-Path $LabRoot "$LabId/versions/$($Manifest.contentVersion)"))
  if (-not $VersionRoot.StartsWith($LabRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid version boundary' }
  New-Item -ItemType Directory -Path $VersionRoot -Force | Out-Null
  $VersionManifest = Join-Path $VersionRoot 'manifest.json'
  if (Test-Path -LiteralPath $VersionManifest) {
    if ((Get-Content -LiteralPath $VersionManifest -Raw) -ne (Get-Content -LiteralPath $ManifestPath -Raw)) { throw "Refusing to replace historical manifest $LabId version $($Manifest.contentVersion)" }
  } else { Copy-Item -LiteralPath $ManifestPath -Destination $VersionManifest }
  foreach ($Variant in @('starter','reference')) {
    $ProjectRoot = [IO.Path]::GetFullPath((Join-Path $LabRoot "$LabId/$Variant"))
    if (-not $ProjectRoot.StartsWith($LabRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Invalid project boundary' }
    $ArchivePath = Join-Path $LabRoot "$LabId/$Variant.zip"
    $Stream = [IO.File]::Open($ArchivePath,[IO.FileMode]::Create)
    try {
      $Zip = New-Object IO.Compression.ZipArchive($Stream,[IO.Compression.ZipArchiveMode]::Create)
      try {
        foreach ($File in (Get-ChildItem -LiteralPath $ProjectRoot -Recurse -File | Sort-Object FullName)) {
          $Relative = $File.FullName.Substring($ProjectRoot.Length + 1).Replace('\','/')
          if ($Relative.StartsWith('target/') -or (($File.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0)) { continue }
          $Entry = $Zip.CreateEntry($Relative,[IO.Compression.CompressionLevel]::Optimal)
          $Entry.LastWriteTime = [DateTimeOffset]::Parse('2026-01-01T00:00:00Z')
          $Input = [IO.File]::OpenRead($File.FullName)
          try { $Output = $Entry.Open(); try { $Input.CopyTo($Output) } finally { $Output.Dispose() } } finally { $Input.Dispose() }
        }
      } finally { $Zip.Dispose() }
    } finally { $Stream.Dispose() }
    $VersionArchive = Join-Path $VersionRoot "$Variant.zip"
    if (Test-Path -LiteralPath $VersionArchive) {
      if ((Get-FileHash -LiteralPath $VersionArchive -Algorithm SHA256).Hash -ne (Get-FileHash -LiteralPath $ArchivePath -Algorithm SHA256).Hash) { throw "Refusing to replace historical archive $LabId/$Variant version $($Manifest.contentVersion). Publish a new content version." }
    } else { Copy-Item -LiteralPath $ArchivePath -Destination $VersionArchive }
    Write-Output "Packaged $LabId/$Variant.zip"
  }
}
