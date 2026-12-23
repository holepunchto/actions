param([string]$Work, [switch]$Repack)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Assert-FileName([string]$name) {
  if (!$name -or $name -match '[<>:"/\\|?*\x00-\x1f]|[. ]$|^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)') {
    throw 'Invalid Windows file name.'
  }
}

function Assert-Archive($archive) {
  $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
  foreach ($entry in $archive.Entries) {
    $name = $entry.FullName.Replace('\', '/').TrimEnd('/')
    foreach ($part in $name.Split('/')) { Assert-FileName $part }
    $type = ($entry.ExternalAttributes -shr 16) -band 0xf000
    if ($type -notin 0, 0x4000, 0x8000 -or ($entry.ExternalAttributes -band 0x400) -or !$names.Add($name)) {
      throw 'Unexpected or duplicate archive entry.'
    }
  }
}

function Assert-Manifest($archive) {
  $settings = [Xml.XmlReaderSettings]::new()
  $settings.DtdProcessing = 'Prohibit'
  $settings.XmlResolver = $null
  $settings.CloseInput = $true
  $reader = [Xml.XmlReader]::Create($archive.GetEntry('AppxManifest.xml').Open(), $settings)
  $manifest = [Xml.XmlDocument]::new()
  try { $manifest.Load($reader) } finally { $reader.Dispose() }
  $identity = $manifest.Package.Identity
  if (!$env:PACKAGE_ID -or $identity.Name -cne $env:PACKAGE_ID) { throw 'Unexpected MSIX package name.' }
  $cert = Get-Item -LiteralPath "Cert:\CurrentUser\My\$env:WINDOWS_CERT_SHA1"
  if ($identity.Publisher -cne $cert.Subject) { throw 'MSIX publisher does not match the signing certificate.' }
}

Assert-FileName $env:FILE_NAME
if ($env:FILE_NAME -notmatch '\.(exe|msix|zip)$') { throw 'Expected an EXE, MSIX or ZIP.' }
$file = Join-Path $Work $env:FILE_NAME

if (!$Repack) {
  $inputFile = Get-Item -LiteralPath $env:INPUT_DIR -Force
  while ($true) {
    if ($inputFile.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected artifact link.' }
    if (!$inputFile.PSIsContainer) { break }
    $items = @(Get-ChildItem -LiteralPath $inputFile.FullName -Force)
    if ($items.Count -ne 1) { throw 'Expected exactly one artifact file.' }
    $inputFile = $items[0]
  }
  if ($inputFile.Name -cne $env:FILE_NAME) { throw 'Unexpected artifact name.' }
  [IO.File]::Copy($inputFile.FullName, $file)
}

if ($file -match '\.exe$') { return }

$mode = $Repack ? 'Update' : 'Read'
$archive = [IO.Compression.ZipFile]::Open($file, $mode)
try {
  Assert-Archive $archive
  if ($file -match '\.msix$') {
    Assert-Manifest $archive
    return
  }

  Assert-FileName $env:ZIP_EXECUTABLE
  if ($env:ZIP_EXECUTABLE -notmatch '\.exe$') { throw 'Specify the root executable in the ZIP.' }
  $entry = $archive.GetEntry($env:ZIP_EXECUTABLE)
  if (!$entry) { throw 'Missing ZIP executable.' }
  $exe = Join-Path $Work $env:ZIP_EXECUTABLE
  if ($Repack) {
    $entry.Delete()
    [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($archive, $exe, $env:ZIP_EXECUTABLE)
  } else {
    [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $exe)
  }
} finally {
  $archive.Dispose()
}
