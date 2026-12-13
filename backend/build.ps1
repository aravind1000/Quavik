param([Parameter(ValueFromRemainingArguments=$true)][string[]]$MavenArgs)
$ErrorActionPreference='Stop'
$toolRoot=Join-Path $PSScriptRoot '.tools'
$mavenVersion='3.9.11'
$expectedHash='03e2d65d4483a3396980629f260e25cac0d8b6f7f2791e4dc20bc83f9514db8d0f05b0479e699a5f34679250c49c8e52e961262ded468a20de0be254d8207076'
$mavenPath=Join-Path $toolRoot "apache-maven-$mavenVersion\bin\mvn.cmd"
if (!(Test-Path -LiteralPath $mavenPath)) {
    New-Item -ItemType Directory -Force -Path $toolRoot | Out-Null
    $archive=Join-Path $toolRoot 'maven.zip'
    $uri="https://repo.maven.apache.org/maven2/org/apache/maven/apache-maven/$mavenVersion/apache-maven-$mavenVersion-bin.zip"
    & curl.exe -fL $uri -o $archive
    if ($LASTEXITCODE -ne 0) { throw 'Maven download failed' }
    if ((Get-FileHash -Algorithm SHA512 -LiteralPath $archive).Hash.ToLowerInvariant() -ne $expectedHash) { throw 'Maven archive SHA512 mismatch' }
    Expand-Archive -LiteralPath $archive -DestinationPath $toolRoot -Force
}
$settings=Join-Path $toolRoot 'settings.xml'
$localRepo=(Join-Path $PSScriptRoot '.m2').Replace('\','/')
"<settings xmlns=`"http://maven.apache.org/SETTINGS/1.2.0`"><localRepository>$localRepo</localRepository><proxies/><mirrors/></settings>" | Set-Content -Encoding UTF8 -LiteralPath $settings
Push-Location $PSScriptRoot
try { & $mavenPath -s $settings @MavenArgs; exit $LASTEXITCODE } finally { Pop-Location }
