#!/usr/bin/env bash
# Gate completo: typecheck, pureza de la sim, unitarias, build y e2e. Se detiene al primer fallo.
set -e

cd "$(dirname "$0")/.."

step() {
  echo
  echo "==> $1"
}

step "1/5 typecheck"
npm run typecheck

step "2/5 pureza de la sim"
npm run purity

step "3/5 unitarias"
npm test

step "4/5 build"
npm run build

step "5/5 e2e"
npm run e2e

echo
echo "check: todo en verde"
