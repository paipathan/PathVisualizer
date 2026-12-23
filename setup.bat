@echo off
rem Builds Path Visualizer from this folder and installs it. Needs Node.js.
cd /d "%~dp0app"
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is not installed. Get the LTS version from https://nodejs.org, then run this again.
  pause
  exit /b 1
)
echo Downloading what the build needs. The first time takes a few minutes...
call npm ci || goto failed
echo Building...
if exist dist\PathVisualizer-Setup-*.exe del dist\PathVisualizer-Setup-*.exe
call npm run dist || goto failed
for %%f in (dist\PathVisualizer-Setup-*.exe) do start "" "%%f"
echo Done. Path Visualizer is installing and will be in your Start menu.
pause
exit /b 0
:failed
echo.
echo Setup failed. The messages above say why.
pause
exit /b 1
