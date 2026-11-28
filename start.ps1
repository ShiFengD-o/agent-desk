$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new()

$projectDir = (Resolve-Path $PSScriptRoot).Path
if (-not $env:AGENT_DESK_HOME) {
    $env:AGENT_DESK_HOME = Join-Path $projectDir "data"
}
if (-not $env:AGENT_DESK_DATA_DIR) {
    $env:AGENT_DESK_DATA_DIR = $env:AGENT_DESK_HOME
}
if (-not $env:AGENT_DESK_APP_DIR) {
    $env:AGENT_DESK_APP_DIR = $projectDir
}

New-Item -ItemType Directory -Force -Path $env:AGENT_DESK_HOME | Out-Null
Set-Location -LiteralPath $projectDir
npm start
