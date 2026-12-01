@echo off
cd /d "%~dp0"

echo [1/2] Night Constellation (onedir) derleniyor...
pyinstaller --noconfirm NightConstellation.spec
if errorlevel 1 (
    echo onedir derlemesi basarisiz oldu.
    pause
    exit /b 1
)

echo [2/2] Night Constellation Ekran Koruyucu (.scr - onefile) derleniyor...
pyinstaller --noconfirm NightConstellation-scr.spec
if errorlevel 1 (
    echo .scr derlemesi basarisiz oldu.
    pause
    exit /b 1
)

if exist "dist\NightConstellation.exe" (
    copy /Y "dist\NightConstellation.exe" "dist\NightConstellation.scr" >nul
    echo.
    echo Basarili!
    echo - Uygulama (onedir): dist\NightConstellation\NightConstellation.exe
    echo - Ekran koruyucu:    dist\NightConstellation.scr
) else (
    echo dist\NightConstellation.exe bulunamadi.
)
pause
