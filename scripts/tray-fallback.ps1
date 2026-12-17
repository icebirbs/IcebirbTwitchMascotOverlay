param(
  [switch]$Silent
)

$ErrorActionPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$RootDir = Split-Path -Parent $PSScriptRoot
$Port = if ($env:PORT) { [int]$env:PORT } else { 3000 }
$DashboardUrl = "http://localhost:$Port/config"
$OverlayUrl = "http://localhost:$Port/overlay"
$IcoPath = Join-Path $RootDir 'public\logo.ico'
$ServerScript = Join-Path $RootDir 'src\server\index.js'

$createdNew = $false
$mutex = New-Object System.Threading.Mutex($true, 'Local\IcebirbsChatMascots_TrayMutex_v2', [ref]$createdNew)
if (-not $createdNew) {
  if (-not $Silent) { Start-Process $DashboardUrl }
  exit 0
}

$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
$nodeExe = if ($nodeCmd) { $nodeCmd.Source } else { 'C:\Program Files\nodejs\node.exe' }
if (-not (Test-Path $nodeExe)) {
  [System.Windows.Forms.MessageBox]::Show(
    "Node.js was not found. Please run Setup.bat once to install Node.js LTS.",
    "Icebirb's Chat Mascots",
    [System.Windows.Forms.MessageBoxButtons]::OK,
    [System.Windows.Forms.MessageBoxIcon]::Warning
  ) | Out-Null
  exit 1
}

$psi = New-Object System.Diagnostics.ProcessStartInfo
$psi.FileName = $nodeExe
$psi.Arguments = "`"$ServerScript`""
$psi.WorkingDirectory = $RootDir
$psi.UseShellExecute = $false
$psi.CreateNoWindow = $true
$psi.WindowStyle = [System.Diagnostics.ProcessWindowStyle]::Hidden
$nodeProc = [System.Diagnostics.Process]::Start($psi)

$tray = New-Object System.Windows.Forms.NotifyIcon
$tray.Icon = if (Test-Path $IcoPath) { New-Object System.Drawing.Icon($IcoPath) } else { [System.Drawing.SystemIcons]::Application }
$tray.Text = "Icebirb's Chat Mascots (localhost:$Port)"
$tray.Visible = $true

$menu = New-Object System.Windows.Forms.ContextMenuStrip
$openItem = $menu.Items.Add('Open Config Dashboard')
$openItem.Add_Click({ Start-Process $DashboardUrl })
$copyItem = $menu.Items.Add('Copy OBS Browser Source URL')
$copyItem.Add_Click({ [System.Windows.Forms.Clipboard]::SetText($OverlayUrl) })
$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator)) | Out-Null
$quitItem = $menu.Items.Add("Quit Icebirb's Chat Mascots")
$quitItem.Add_Click({
  if ($nodeProc -and -not $nodeProc.HasExited) { $nodeProc.Kill() }
  $tray.Visible = $false
  $tray.Dispose()
  [System.Windows.Forms.Application]::Exit()
})

$tray.ContextMenuStrip = $menu
$tray.Add_DoubleClick({ Start-Process $DashboardUrl })

if (-not $Silent) {
  Start-Sleep -Milliseconds 500
  Start-Process $DashboardUrl
}

[System.Windows.Forms.Application]::Run()
if ($nodeProc -and -not $nodeProc.HasExited) { $nodeProc.Kill() }
$mutex.Dispose()
