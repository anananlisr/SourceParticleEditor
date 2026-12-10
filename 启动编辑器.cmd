@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where npm.cmd >nul 2>nul
if errorlevel 1 (
  echo 未找到 npm，请先安装 Node.js。
  pause
  exit /b 1
)
if not exist "node_modules\.bin\vite.cmd" (
  echo 未找到项目依赖。请在本目录运行 npm install，然后重新启动。
  pause
  exit /b 1
)

start "" /b powershell.exe -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 2; Start-Process 'http://localhost:5173'"
call npm.cmd run dev -- --port 5173 --strictPort
if errorlevel 1 (
  echo 编辑器启动失败，请查看上方错误信息。
  pause
  exit /b 1
)

