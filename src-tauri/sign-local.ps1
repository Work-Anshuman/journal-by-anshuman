# Signs a file with the self-signed "CN=Anshuman" certificate on this PC.
# Used by tauri.selfsign.conf.json. Only PCs that trust this certificate see a valid signature.
param([Parameter(Mandatory)][string]$Path)
$ErrorActionPreference = 'Stop'
$cert = Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Where-Object Subject -eq 'CN=Anshuman' | Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $cert) { throw 'Code-signing certificate CN=Anshuman not found in CurrentUser\My.' }
$sig = $null
foreach ($ts in 'http://timestamp.digicert.com', 'http://timestamp.sectigo.com') {
  try { $sig = Set-AuthenticodeSignature -FilePath $Path -Certificate $cert -HashAlgorithm SHA256 -TimestampServer $ts; break } catch { }
}
if (-not $sig) { $sig = Set-AuthenticodeSignature -FilePath $Path -Certificate $cert -HashAlgorithm SHA256 }
if ($sig.Status -ne 'Valid') { throw "Signing failed for ${Path}: $($sig.Status) $($sig.StatusMessage)" }
Write-Host "Signed $Path"
