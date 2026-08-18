@echo off
setlocal
cd /d "%~dp0"

where npm >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js and npm are required.
  exit /b 1
)

if not exist "node_modules\terser\package.json" goto install
if not exist "node_modules\clean-css\package.json" goto install
goto build

:install
echo Installing build tools...
call npm ci
if errorlevel 1 exit /b 1

:build
call npm run build
exit /b %errorlevel%
