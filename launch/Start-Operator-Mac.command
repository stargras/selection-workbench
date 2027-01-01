#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
command -v npm >/dev/null || { echo '请先安装 .nvmrc 指定的 Node.js，再从本机终端执行 npm run desktop。'; exit 1; }
if [ ! -d node_modules ]; then npm ci --ignore-scripts --no-audit --no-fund; fi
exec npm run desktop
