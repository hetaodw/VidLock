@echo off
chcp 65001 >nul
echo.
echo ╔══════════════════════════════════════════════════════════╗
echo ║          视频加密与授权播放系统                           ║
echo ╚══════════════════════════════════════════════════════════╝
echo.
echo  请选择要启动的程序:
echo.
echo  [1] 管理员端 - 加密视频、生成许可证
echo  [2] 用户端 - 播放加密视频
echo  [3] 退出
echo.
set /p choice="请输入选项: "

if "%choice%"=="1" goto admin
if "%choice%"=="2" goto viewer
if "%choice%"=="3" exit

:admin
echo.
echo 启动管理员端...
cd /d "%~dp0admin"
start "管理员端" cmd /k "node encrypt.js"
exit

:viewer
echo.
echo 启动用户端...
cd /d "%~dp0viewer"
start "用户端" cmd /k "node server.js"
exit
