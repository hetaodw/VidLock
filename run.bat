@echo off
chcp 65001 >nul
echo.
echo ========================================
echo   视频加密播放系统
echo ========================================
echo.
echo [1] 启动播放端服务器
echo [2] 加密视频文件
echo [3] 退出
echo.
set /p choice="请选择: "

if "%choice%"=="1" goto start_player
if "%choice%"=="2" goto encrypt
if "%choice%"=="3" exit

:start_player
echo.
echo 启动播放端服务器...
cd /d %~dp0player
start "Video Player" cmd /k "node server.js"
timeout /t 2 >nul
start http://localhost:3000
echo 播放端已启动: http://localhost:3000
pause
exit

:encrypt
echo.
set /p input_file="请输入视频文件路径: "
if not exist "%input_file%" (
    echo 文件不存在!
    pause
    exit
)
set /p password="请输入加密密码: "
set /p expires="链接有效期(秒, 默认3600): "
if "%expires%"=="" set expires=3600

echo.
echo 正在加密...
cd /d %~dp0encryptor
node encrypt.js "%input_file%" -p "%password%" -e %expires%

echo.
echo 加密完成! 请先启动播放端服务器, 然后打开生成的播放链接。
pause
exit
