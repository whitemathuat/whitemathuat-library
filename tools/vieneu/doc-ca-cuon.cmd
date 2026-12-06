@echo off
rem Bấm đúp để làm sách nói VieNeu cho CẢ cuốn (DECISIONS 40, 45), bản int8.
rem Hỏi tên sách + giọng (1 Ngọc Linh, 2 Đoan Trang, 3 Mai Anh), rồi chạy trong một cửa sổ thu nhỏ;
rem cửa sổ đó hiện dòng %: chương đang làm và cả cuốn. Tắt giữa chừng cũng được: bấm lại là làm tiếp.
rem Mỗi chương xong là gửi lên kho R2 ngay. Nhật ký: C:\Users\Admin\Tools\vieneu\out\<sách>\nhat-ky.txt
chcp 65001 >nul
set PYTHONIOENCODING=utf-8
set PY=C:\Users\Admin\Tools\vieneu\venv\Scripts\python.exe

if "%~1"=="chay" goto chay

set SACH=me-muoi
set /p SACH=Tên thư mục sách trên kệ (Enter = me-muoi):
echo.
echo Chọn giọng:
echo   1. Ngọc Linh (nữ Bắc, kể chuyện)
echo   2. Đoan Trang (nữ Bắc, tự nhiên)
echo   3. Mai Anh (nữ Bắc, tin tức)
set GIONG=1
set /p GIONG=Gõ số rồi bấm Enter (Enter = 1):
if not "%GIONG%"=="1" if not "%GIONG%"=="2" if not "%GIONG%"=="3" (
  echo Không có giọng số "%GIONG%". Bấm đúp lại để chọn 1, 2 hoặc 3.
  pause
  exit /b
)
echo Đang làm "%SACH%" trong cửa sổ thu nhỏ dưới thanh tác vụ. Cửa sổ này tự đóng.
start "VieNeu - %SACH%" /min cmd /k ""%~f0" chay %SACH% %GIONG%"
timeout /t 5 >nul
exit /b

:chay
rem Số giọng -> tên giọng (giống VOICES trong make_audio.py)
if "%~3"=="1" set TEN=Ngọc Linh
if "%~3"=="2" set TEN=Đoan Trang
if "%~3"=="3" set TEN=Mai Anh
cd /d "%~dp0..\.."
"%PY%" tools\vieneu\make_audio.py %~2 --voice "%TEN%"
echo.
echo Đã dừng. Nhật ký: C:\Users\Admin\Tools\vieneu\out\%~2\nhat-ky.txt
