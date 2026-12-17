Option Explicit

Dim fso, shell, rootDir, exePath, setupScript, psCmd
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

rootDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = rootDir
exePath = fso.BuildPath(rootDir, "Icebirb's Chat Mascots.exe")

If fso.FileExists(exePath) Then
  shell.Run """" & exePath & """", 1, False
Else
  setupScript = fso.BuildPath(rootDir, "scripts\setup.ps1")
  psCmd = "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & setupScript & """ -SilentFirstRun"
  shell.Run psCmd, 0, False
End If
