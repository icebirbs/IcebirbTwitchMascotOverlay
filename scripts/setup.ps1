param(
  [switch]$SilentFirstRun,
  [switch]$NoLaunch,
  [switch]$NoShortcuts,
  [switch]$LaunchOnly
)

$ErrorActionPreference = 'Stop'
$RootDir = Split-Path -Parent $PSScriptRoot
$ExeName = "Icebirb's Chat Mascots.exe"
$ExePath = Join-Path $RootDir $ExeName
$CsSource = Join-Path $RootDir 'src\tray\TrayApp.cs'
$IcoPath = Join-Path $RootDir 'public\logo.ico'
$FallbackScript = Join-Path $RootDir 'scripts\tray-fallback.ps1'

function Write-Step([string]$msg) {
  if (-not $SilentFirstRun) {
    Write-Host "  -> $msg" -ForegroundColor Cyan
  }
}

function Find-NodeExe {
  $cmd = Get-Command node -ErrorAction SilentlyContinue
  if ($cmd -and (Test-Path $cmd.Source)) { return $cmd.Source }

  $candidates = @(
    (Join-Path $env:ProgramFiles 'nodejs\node.exe'),
    'C:\Program Files\nodejs\node.exe',
    'C:\Program Files (x86)\nodejs\node.exe',
    (Join-Path $env:LOCALAPPDATA 'Programs\nodejs\node.exe')
  )
  foreach ($c in $candidates) {
    if ($c -and (Test-Path $c)) { return $c }
  }
  return $null
}

# 1. Check or install Node.js LTS
$nodeExe = Find-NodeExe
if (-not $nodeExe) {
  Write-Step "Node.js not detected. Checking Windows Package Manager (winget)..."
  $wingetCmd = Get-Command winget -ErrorAction SilentlyContinue
  if ($wingetCmd) {
    Write-Step "Installing Node.js LTS automatically via winget..."
    & $wingetCmd.Source install --id OpenJS.NodeJS.LTS -e --accept-package-agreements --accept-source-agreements
    $machinePath = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $userPath = [Environment]::GetEnvironmentVariable('Path', 'User')
    $env:Path = "$machinePath;$userPath"
    $nodeExe = Find-NodeExe
  }

  if (-not $nodeExe) {
    $errMsg = "Node.js LTS is required. Please install it from https://nodejs.org/ and run Setup.bat again."
    if ($SilentFirstRun) {
      Add-Type -AssemblyName System.Windows.Forms
      [System.Windows.Forms.MessageBox]::Show($errMsg, "Icebirb's Chat Mascots Setup") | Out-Null
    } else {
      Write-Host ""
      Write-Host "  [!] $errMsg" -ForegroundColor Yellow
      Start-Process 'https://nodejs.org/'
    }
    exit 1
  }
}
Write-Step "Found Node.js: $nodeExe"

if ($LaunchOnly -and (Test-Path $ExePath)) {
  Start-Process -FilePath $ExePath -WorkingDirectory $RootDir
  exit 0
}

# 2. Install npm packages only if package.json declares runtime dependencies and node_modules is missing
$pkgPath = Join-Path $RootDir 'package.json'
if (Test-Path $pkgPath) {
  try {
    $pkg = Get-Content -Raw $pkgPath | ConvertFrom-Json
    $hasDeps = $false
    if ($pkg.PSObject.Properties['dependencies'] -and $pkg.dependencies) {
      $depNames = @($pkg.dependencies.PSObject.Properties.Name)
      if ($depNames.Count -gt 0) { $hasDeps = $true }
    }
    if ($hasDeps -and -not (Test-Path (Join-Path $RootDir 'node_modules'))) {
      $npmCmd = Join-Path (Split-Path -Parent $nodeExe) 'npm.cmd'
      if (-not (Test-Path $npmCmd)) {
        $npmFound = Get-Command npm -ErrorAction SilentlyContinue
        if ($npmFound) { $npmCmd = $npmFound.Source }
      }
      if ($npmCmd -and (Test-Path $npmCmd)) {
        Write-Step "Installing npm packages..."
        Push-Location $RootDir
        try {
          & $npmCmd install --no-fund --no-audit
        } finally {
          Pop-Location
        }
      }
    }
  } catch {
  }
}

# Verify server script syntax
$serverScript = Join-Path $RootDir 'src\server\index.js'
& $nodeExe --check $serverScript
if ($LASTEXITCODE -ne 0) {
  throw "Server health check failed for $serverScript"
}
Write-Step "Verified overlay server health."

# 3. Compile native Windows System Tray executable (zero terminal window)
$cscCandidates = @(
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'),
  (Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe')
)
$cscExe = $null
foreach ($c in $cscCandidates) {
  if (Test-Path $c) { $cscExe = $c; break }
}

$builtExe = $false
if ($cscExe -and (Test-Path $CsSource)) {
  Write-Step "Building native Windows System Tray launcher ($ExeName)..."
  $runningTray = Get-Process -Name "Icebirb's Chat Mascots" -ErrorAction SilentlyContinue
  if ($runningTray -and (Test-Path $ExePath)) {
    Write-Step "Tray launcher is already running; keeping active binary."
    $builtExe = $true
  } else {
    $cscArgs = @(
      '/nologo',
      '/optimize+',
      '/target:winexe',
      "/out:$ExePath",
      '/r:System.dll',
      '/r:System.Drawing.dll',
      '/r:System.Windows.Forms.dll'
    )
    if (Test-Path $IcoPath) {
      $cscArgs += "/win32icon:$IcoPath"
    }
    $cscArgs += $CsSource

    $cscOutput = & $cscExe @cscArgs 2>&1
    if ($LASTEXITCODE -eq 0 -and (Test-Path $ExePath)) {
      $builtExe = $true
      Write-Step "Built $ExeName successfully."
    } else {
      Write-Host "  [Note] Native tray build skipped ($cscOutput); using PowerShell tray mode." -ForegroundColor Yellow
    }
  }
}

# 4. Create 1-Click Desktop & Start Menu shortcuts
if (-not $NoShortcuts -and -not $SilentFirstRun) {
  try {
    $wsh = New-Object -ComObject WScript.Shell
    $targetPath = if ($builtExe) { $ExePath } else { Join-Path $RootDir "Start Icebirb's Chat Mascots.vbs" }

    $shortcutLocations = @(
      [Environment]::GetFolderPath('Desktop'),
      (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs')
    )

    foreach ($dir in $shortcutLocations) {
      if ($dir -and (Test-Path $dir)) {
        $lnkPath = Join-Path $dir "Icebirb's Chat Mascots.lnk"
        $sc = $wsh.CreateShortcut($lnkPath)
        $sc.TargetPath = $targetPath
        $sc.WorkingDirectory = $RootDir
        $sc.Description = "Start Icebirb's Chat Mascots in the System Tray"
        if (Test-Path $IcoPath) {
          $sc.IconLocation = "$IcoPath,0"
        }
        $sc.Save()
      }
    }
    Write-Step "Created 'Icebirb's Chat Mascots' shortcut on Desktop and Start Menu."
  } catch {
    Write-Host "  [Note] Could not create Desktop/Start Menu shortcuts: $($_.Exception.Message)" -ForegroundColor Yellow
  }
}

# 5. Launch into System Tray
if (-not $NoLaunch) {
  Write-Step "Starting Icebirb's Chat Mascots in the Windows System Tray..."
  if ($builtExe -and (Test-Path $ExePath)) {
    Start-Process -FilePath $ExePath -WorkingDirectory $RootDir
  } else {
    Start-Process -FilePath 'powershell.exe' -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$FallbackScript`"" -WorkingDirectory $RootDir -WindowStyle Hidden
  }
}
