$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js 22 or newer is required. Install it from https://nodejs.org/ and rerun this script." }
$major = [int]((node -p "process.versions.node.split('.')[0]").Trim())
if ($major -lt 22) { throw "Node.js 22 or newer is required." }
if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env" }
$envText = Get-Content ".env" -Raw
function New-Secret { node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))" }
foreach ($pair in @(@('TOKEN_ENCRYPTION_KEY','REPLACE_WITH_64_HEX_CHARACTERS'),@('OAUTH_STATE_SECRET','REPLACE_WITH_RANDOM_64_HEX_CHARACTERS'),@('SWORD_ADMIN_API_KEY','REPLACE_WITH_LONG_RANDOM_ADMIN_KEY'))) {
  if ($envText -match [regex]::Escape($pair[1])) { $envText = $envText.Replace($pair[1], (New-Secret)) }
}
Set-Content -Path ".env" -Value $envText -NoNewline
npm install
if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
npm run db:generate
if ($LASTEXITCODE -ne 0) { throw "Prisma client generation failed" }
npm run db:migrate -- --name init
if ($LASTEXITCODE -ne 0) { throw "Database migration failed" }
Write-Host "S.W.O.R.D. is ready. Starting at http://127.0.0.1:8080" -ForegroundColor Green
npm run dev
