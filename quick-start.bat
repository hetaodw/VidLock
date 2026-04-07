@echo off
chcp 65001 >nul
setlocal enabledelayedexpansion

echo.
echo ╔══════════════════════════════════════════════════════════╗
echo ║          视频加密播放系统 - 一键启动                      ║
echo ╚══════════════════════════════════════════════════════════╝
echo.

set "video_path="
set "password="
set "expires=3600"

if "%~1" neq "" (
    set "video_path=%~1"
    echo 视频文件: %~1
) else (
    set /p "video_path=请输入视频文件路径: "
)

if not exist "%video_path%" (
    echo [错误] 文件不存在: %video_path%
    pause
    exit /b 1
)

set /p "password=请输入加密密码: "
if "%password%"=="" (
    echo [错误] 密码不能为空
    pause
    exit /b 1
)

set /p "expires=链接有效期(秒, 默认3600): "
if "%expires%"=="" set "expires=3600"

echo.
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo  [1/2] 启动播放端服务器...
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

cd /d "%~dp0player"

tasklist /FI "WINDOWTITLE eq Video Player*" 2>NUL | find "node.exe" >NUL
if %ERRORLEVEL% neq 0 (
    start "Video Player" cmd /c "node server.js"
    timeout /t 2 >nul
    echo       播放端服务器已启动: http://localhost:3000
) else (
    echo       播放端服务器已在运行
)

echo.
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo  [2/2] 加密视频并生成播放链接...
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

cd /d "%~dp0encryptor"
node encrypt.js "%video_path%" -p "%password%" -e %expires%

echo.
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo  完成! 浏览器将自动打开播放页面
echo ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
echo.
pause
