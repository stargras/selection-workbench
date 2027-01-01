@echo off
setlocal
cd /d "%~dp0.."
where npm >nul 2>nul || (echo Install the Node.js version specified in .nvmrc first. & pause & exit /b 1)
if not exist node_modules call npm ci --ignore-scripts --no-audit --no-fund
if errorlevel 1 goto failed
call npm run desktop
if errorlevel 1 goto failed
exit /b 0
:failed
echo Start failed. Check Node version, package installation and desktop port availability.
pause
exit /b 1
