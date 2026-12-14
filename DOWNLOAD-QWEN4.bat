@echo off
rem Download Qwen4-35B-A3B (Unsloth GGUF files) into "G:\Nostroma Models\models\Qwen4-35B-A3B".
rem Default size: UD-Q4_K_XL (36.2 GB download). Other sizes: DOWNLOAD-QWEN4.bat --quant UD-IQ3_XXS
rem List the sizes first: DOWNLOAD-QWEN4.bat --list
rem The picture reader is included; add --no-mmproj to skip it.
setlocal
title Nostroma - download Qwen4
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo  Nostroma is not set up here yet: run START-HERE.bat first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" tools\fetch_qwen4.py --dir "G:\Nostroma Models\models\Qwen4-35B-A3B" %*
set "RC=%ERRORLEVEL%"
echo.
pause
exit /b %RC%
