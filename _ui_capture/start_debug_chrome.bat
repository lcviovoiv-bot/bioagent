@echo off
chcp 65001 >nul
setlocal
REM ===========================================================================
REM  启动带调试端口的独立 Chrome，复用你现有登录态（复制一份配置，不动日常那个）
REM  双击本文件即可。这个窗口别关，采集完我来关。
REM ===========================================================================

set "SRC=%LOCALAPPDATA%\Google\Chrome\User Data"
set "DST=D:\Bioserver\_ui_capture\profile_cdp"
set "CHROME=C:\Program Files\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" set "CHROME=C:\Program Files (x86)\Google\Chrome\Application\chrome.exe"
if not exist "%CHROME%" goto nochrome

echo [1/3] 准备配置副本 ...
if not exist "%DST%\Local State" (
  echo       首次复制，约 1 分钟，请稍候 ...
  robocopy "%SRC%" "%DST%" /E /NFL /NDL /NJH /NJS /NC /NS /XD "Cache" "Code Cache" "GPUCache" "ShaderCache" "GrShaderCache" "DawnGraphiteCache" "DawnWebGPUCache" "Crashpad" "Service Worker" >nul
  echo       复制完成
) else (
  echo       已有副本，跳过
)

echo [2/3] 启动 Chrome（调试端口 9222）...
start "" "%CHROME%" --user-data-dir="%DST%" --remote-debugging-port=9222 --remote-allow-origins=* --no-first-run --no-default-browser-check --disable-features=LockProfileCookieDatabase --window-size=1680,1050 https://biomni.phylo.bio/

echo [3/3] 已启动。
echo.
echo   请在新打开的窗口里确认 biomni 是「已登录」状态。
echo   如果显示未登录，就在那个窗口登录一次（登录数据只写进副本）。
echo   确认好之后回到对话里说一声「好了」，我立刻开始抓全部页面。
echo.
pause
exit /b 0

:nochrome
echo [x] 没找到 chrome.exe。请右键编辑本文件，把 CHROME 改成你的实际路径。
pause
exit /b 1
