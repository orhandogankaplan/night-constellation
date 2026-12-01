@echo off
setlocal
for /f "delims=" %%V in ('py -3 -c "import version; print(version.APP_VERSION)"') do set APP_VERSION=%%V
if "%APP_VERSION%"=="" set APP_VERSION=2.0.0
iscc /DAppVersion=%APP_VERSION% "%~dp0NightConstellation.iss"
