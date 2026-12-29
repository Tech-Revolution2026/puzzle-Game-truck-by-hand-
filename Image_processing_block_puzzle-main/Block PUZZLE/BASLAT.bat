@echo off
chcp 65001 >nul
title El Kontrollü Block Puzzle — Masaüstü & Telefon
cd /d "%~dp0"
python telefon_sunucu.py
pause
