#!/bin/sh
set -eu
cd "$(dirname "$0")"
printf 'import "./assets/js/app.js"; import "./assets/js/pdf-export.js";' |
  "${ESBUILD:-esbuild}" --bundle --format=esm --minify --target=es2022 --outfile=assets/lesson.js
