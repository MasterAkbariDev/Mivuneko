param(
  [string]$Root = "$PSScriptRoot/../.local",
  [string]$ConfigPath = "$PSScriptRoot/../.local/local-runtime.json",
  [string]$StorageManager = "$PSScriptRoot/voice-storage.py",
  [string]$Worker = "$PSScriptRoot/../services/local-runtime/worker.py",
  [switch]$ComputerOnly
)
$ErrorActionPreference = 'Stop'
$Root = [IO.Path]::GetFullPath($Root)
$ConfigPath = [IO.Path]::GetFullPath($ConfigPath)
New-Item -ItemType Directory -Path $Root -Force | Out-Null
New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($ConfigPath)) -Force | Out-Null
function Check-Exit { if ($LASTEXITCODE -ne 0) { throw "The runtime setup failed with exit code $LASTEXITCODE. Your previous setup is unchanged." } }
function Emit-Progress([int]$pct, [string]$msg) { Write-Output "PROGRESS:${pct}:${msg}" }

$old = $null
$preservedModel = ''
if (Test-Path -LiteralPath $ConfigPath) {
  try {
    $old = Get-Content -LiteralPath $ConfigPath -Raw | ConvertFrom-Json
    if ($old.model_dir -and (Test-Path -LiteralPath (Join-Path $old.model_dir 'config.json'))) {
      $preservedModel = $old.model_dir
    }
  } catch { $old = $null }
}

$env:PIP_NO_CACHE_DIR = '1'
$env:HF_HUB_DISABLE_XET = '1'

# Locate Python 3.12 (prefer py launcher, fall back to python on PATH).
$hostPy = $null
if (Get-Command py -ErrorAction SilentlyContinue) {
  & py -3.12 -c "import sys; assert sys.version_info >= (3,10)" 2>$null
  if ($LASTEXITCODE -eq 0) { $hostPy = @('py', '-3.12') }
}
if (-not $hostPy -and (Get-Command python -ErrorAction SilentlyContinue)) {
  & python -c "import sys; assert sys.version_info >= (3,10)" 2>$null
  if ($LASTEXITCODE -eq 0) { $hostPy = @('python') }
}
if (-not $hostPy) { throw 'Python 3.10+ (3.12 recommended) was not found. Install Python and retry.' }

$prefix = if ($ComputerOnly) { 'computer-' } else { 'voice-' }
$id = $prefix + [guid]::NewGuid().ToString('N')
$version = Join-Path $Root "versions/$id"
New-Item -ItemType Directory -Path $version -Force | Out-Null
$ownerTag = if ($ComputerOnly) { 'mivuneko-computer-v1' } else { 'mivuneko-voice-v1' }
@{owner=$ownerTag;id=$id} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $version '.mivuneko-component.json') -Encoding UTF8
$venv = Join-Path $version 'environment'
$python = Join-Path $venv 'Scripts/python.exe'
$model = if ($preservedModel) { $preservedModel } else { Join-Path $version 'model' }

Emit-Progress 10 'Creating an isolated Python environment…'
if ($hostPy.Count -eq 2) {
  & $hostPy[0] $hostPy[1] -m venv --without-pip $venv; Check-Exit
} else {
  & $hostPy[0] -m venv --without-pip $venv; Check-Exit
}

if (-not $ComputerOnly -and $null -ne $old -and $old.python -and (Test-Path -LiteralPath $old.python)) {
  $oldEnvironment = [IO.Directory]::GetParent([IO.Directory]::GetParent($old.python).FullName).FullName
  $oldPackages = Join-Path $oldEnvironment 'Lib/site-packages'
  if (Test-Path -LiteralPath $oldPackages) {
    Emit-Progress 22 'Reusing installed libraries in the isolated candidate…'
    & robocopy.exe $oldPackages (Join-Path $venv 'Lib/site-packages') /E /XJ /R:1 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw 'Could not copy existing libraries. The active runtime is unchanged.' }
  }
}

if (!(Test-Path -LiteralPath (Join-Path $venv 'Lib/site-packages/pip/__init__.py'))) {
  Emit-Progress 28 'Bootstrapping pip…'
  & $python -m ensurepip; Check-Exit
}

if ($ComputerOnly) {
  Emit-Progress 50 'Installing desktop automation libraries (~60 MB)…'
  & $python -m pip install --upgrade pip; Check-Exit
  & $python -m pip install pywinauto==0.6.9 'pillow>=11.2.1' send2trash; Check-Exit
  Emit-Progress 85 'Verifying window and desktop automation…'
  & $python -c 'import pywinauto, PIL, send2trash; print("ok")'; Check-Exit
  $configValue = @{ python = $python; model_dir = $preservedModel } | ConvertTo-Json
  $tempConfig = "$ConfigPath.part"
  [IO.File]::WriteAllText($tempConfig, $configValue, [Text.UTF8Encoding]::new($false))
  Move-Item -LiteralPath $tempConfig -Destination $ConfigPath -Force
  Emit-Progress 100 'Computer skill runtime ready'
  exit 0
}

Emit-Progress 35 'Installing local voice and computer libraries…'
& $python -m pip install --upgrade pip; Check-Exit
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  Emit-Progress 48 'Installing NVIDIA acceleration (PyTorch CUDA)…'
  & $python -m pip install --upgrade torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cu128; Check-Exit
} else {
  Emit-Progress 48 'Installing CPU PyTorch…'
  & $python -m pip install --upgrade torch==2.8.0 torchaudio==2.8.0 --index-url https://download.pytorch.org/whl/cpu; Check-Exit
}
Emit-Progress 68 'Installing Qwen3-TTS and automation libraries…'
& $python -m pip install qwen-tts==0.1.1 pywinauto==0.6.9 'pillow>=11.2.1' send2trash sherpa-onnx; Check-Exit
if (-not $preservedModel) {
  Emit-Progress 78 'Downloading the expressive Qwen3-TTS model…'
  & $python -c 'from huggingface_hub import snapshot_download; import sys; snapshot_download("Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice", local_dir=sys.argv[1])' $model; Check-Exit
}
$candidate = Join-Path $version 'candidate.json'
[IO.File]::WriteAllText($candidate,(@{python=$python;model_dir=$model} | ConvertTo-Json),[Text.UTF8Encoding]::new($false))
Emit-Progress 90 'Verifying real speech before switching runtimes…'
& $python $StorageManager activate --app ([IO.Path]::GetDirectoryName($ConfigPath)) --config $ConfigPath --candidate $candidate --worker $Worker; Check-Exit
Emit-Progress 96 'Cleaning verified download archives and obsolete versions…'
& $python $StorageManager cleanup --app ([IO.Path]::GetDirectoryName($ConfigPath)) --config $ConfigPath --worker $Worker
if ($LASTEXITCODE -ne 0) { Emit-Progress 98 'Runtime is ready. Some storage could not be cleaned; retry from Settings.' }
Emit-Progress 100 'Local voice and computer runtime ready'
