@echo off
rem Bấm đúp để làm sách nói VieNeu cho CẢ cuốn (DECISIONS 40), giọng Ngọc Huyền, bản int8.
rem Chạy trong một cửa sổ thu nhỏ; tắt giữa chừng cũng được: bấm lại là làm tiếp chương còn thiếu.
rem Mỗi chương xong là gửi lên kho R2 ngay. Nhật ký: C:\Users\Admin\Tools\vieneu\out\<sách>\nhat-ky.txt
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
set PY=C:\Users\Admin\Tools\vieneu\venv\Scripts\python.exe

if "%~1"=="chay" goto chay

set SACH=me-muoi
set /p SACH=Tên thư mục sách trên kệ (Enter = me-muoi):
echo Đang làm "%SACH%" trong cửa sổ thu nhỏ dưới thanh tác vụ. Cửa sổ này tự đóng.
start "VieNeu - %SACH%" /min cmd /k ""%~f0" chay %SACH%"
timeout /t 5 >nul
exit /b

:chay
cd /d "%~dp0..\.."
"%PY%" tools\vieneu\make_audio.py %~2
echo.
echo Đã dừng. Nhật ký: C:\Users\Admin\Tools\vieneu\out\%~2\nhat-ky.txt
