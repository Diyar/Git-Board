# Puts a "Git Board" shortcut on the desktop. Starts the built app, or the code itself when nothing was built yet.
# Run again after moving this folder, or after the first build.
$ErrorActionPreference = 'Stop'
$app = Split-Path -Parent $PSScriptRoot
$built = Join-Path $app 'dist\win-unpacked\Git Board.exe'
$useBuilt = Test-Path $built
$electron = Join-Path $app 'node_modules\electron\dist\electron.exe'
if (-not $useBuilt -and -not (Test-Path $electron)) { throw "Electron is not installed yet. Run 'npm install' and then 'npm start' once in $app." }
if (-not $useBuilt -and -not (Test-Path (Join-Path $app 'out\src\main\main.js'))) { throw "The code is not compiled yet. Run 'npm run compile' in $app." }
$file = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Git Board.lnk'
$link = (New-Object -ComObject WScript.Shell).CreateShortcut($file)
$link.TargetPath = if ($useBuilt) { $built } else { $electron }
$link.Arguments = if ($useBuilt) { '' } else { '"' + $app + '"' }
$link.WorkingDirectory = $app
$link.IconLocation = Join-Path $app 'assets\icon.ico'
$link.Description = 'One screen for the branches of all your projects'
$link.Save()
Write-Output "Created $file"
