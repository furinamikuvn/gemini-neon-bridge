@echo off
title Gemini Local ReadOnly MCP Server
REM Chinh sua ten tunnel va duong dan .venv theo may cua ban
start "Cloudflare Tunnel (my-mcp-tunnel)" cmd /k cloudflared tunnel run my-mcp-tunnel
"%~dp0.venv\Scripts\python.exe" "%~dp0readonly_mcp.py"
pause
