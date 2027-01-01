#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
command -v npm >/dev/null || { echo '请先安装 .nvmrc 指定的 Node.js。'; exit 1; }
if [ ! -d node_modules ]; then npm ci --ignore-scripts --no-audit --no-fund; fi
exec npm run demo
