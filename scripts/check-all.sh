#!/usr/bin/env bash
# Gate completo: typecheck, pureza de la sim, unitarias, auditoría de escena, build y e2e. Se detiene al primer fallo.
set -e

cd "$(dirname "$0")/.."

step() {
  echo
  echo "==> $1"
}

step "1/6 typecheck"
npm run typecheck

step "2/6 pureza de la sim"
npm run purity

step "3/6 unitarias"
npm test

step "4/6 auditoría de escena (M5.6, ~2 s)"
npx tsx scripts/scene-audit.ts

step "5/6 build"
npm run build

step "6/6 e2e"
npm run e2e

echo
echo "check: todo en verde"
