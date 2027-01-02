# Use the same trial directory for the game, editor and local accounts CLI.
$ErrorActionPreference = "Stop"
$binary = $env:DEVILS_TOYS_BIN
if (-not $binary) {
    $binary = Join-Path $PSScriptRoot "devils-toys.exe"
    if (-not (Test-Path -LiteralPath $binary) -and (Test-Path -LiteralPath (Join-Path $PSScriptRoot "../Cargo.toml"))) {
        $binary = Join-Path $PSScriptRoot "../target/release/devils-toys.exe"
    }
}
if (-not (Test-Path -LiteralPath $binary -PathType Leaf)) {
    throw "Cannot run $binary. Extract the package or build with npm run rust:build."
}
$previousHost = $env:HOST
$previousLauncher = $env:DEVILS_TABLES_LAUNCHER
$previousData = $env:DEVILS_TOYS_DATA_DIR
try {
    $env:DEVILS_TABLES_LAUNCHER = "powershell"
    if (-not $previousHost) { $env:HOST = "127.0.0.1" }
    if (-not $previousData) { $env:DEVILS_TOYS_DATA_DIR = Join-Path $HOME "devils-toys-trial" }
    if ($args.Count -eq 0) {
        & $binary serve
    } else {
        & $binary @args
    }
    $code = $LASTEXITCODE
} finally {
    $env:DEVILS_TABLES_LAUNCHER = $previousLauncher
    $env:HOST = $previousHost
    $env:DEVILS_TOYS_DATA_DIR = $previousData
}
exit $code
