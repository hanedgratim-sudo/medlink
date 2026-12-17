# Prints the four storage settings for ONE Neon branch and creates a read/write storage credential for it.
# Run in Windows PowerShell:  powershell -ExecutionPolicy Bypass -File .\neon-storage-setup.ps1 -ApiKey "..." -ProjectId "..." -BranchId "br-..."
param([Parameter(Mandatory=$true)][string]$ApiKey,[Parameter(Mandatory=$true)][string]$ProjectId,[Parameter(Mandatory=$true)][string]$BranchId)
[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12
$h=@{Authorization="Bearer $ApiKey"}
$base="https://console.neon.tech/api/v2/projects/$ProjectId/branches/$BranchId"
try{
  $s=Invoke-RestMethod -Uri "$base/storage" -Headers $h
  if(-not $s.enabled){Write-Host "Object storage is NOT enabled on this branch." -ForegroundColor Red;exit 1}
  $body=@{scopes=@('storage:read','storage:write');principal_type='user'}|ConvertTo-Json
  $c=Invoke-RestMethod -Method Post -Uri "$base/credentials" -Headers $h -ContentType 'application/json' -Body $body
}catch{
  Write-Host "FAILED: $($_.Exception.Message)" -ForegroundColor Red
  Write-Host "401 = API key wrong. 404 = wrong project or branch id, or object storage not available on this branch." -ForegroundColor Yellow
  exit 1}
Write-Host ""
Write-Host "Copy these four lines into Notepad NOW. The secret is shown only once. Do not save them inside the project folder." -ForegroundColor Yellow
Write-Host ""
Write-Host "AWS_ENDPOINT_URL_S3=$($s.s3_endpoint)"
Write-Host "AWS_REGION=$($s.region)"
Write-Host "AWS_ACCESS_KEY_ID=$($c.token_id)"
Write-Host "AWS_SECRET_ACCESS_KEY=$($c.s3_secret_access_key)"
Write-Host ""
Write-Host "force_path_style reported by Neon: $($s.force_path_style)"
