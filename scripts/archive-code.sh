#!/usr/bin/env bash
# L'archive de code livrée (AfriControl-1-code.zip, à la racine) : le code du commit courant, sans
# les archives de tuiles ni l'outillage du dépôt. À relancer à chaque livraison : une archive plus
# vieille que le code livre l'ancien poste (celle du 22 novembre 2026 avait trois semaines de
# corrections de retard).
set -euo pipefail
cd "$(dirname "$0")/.."
if ! git diff --quiet HEAD --; then
  echo "Des changements ne sont pas validés : les valider d'abord, l'archive est celle d'un commit." >&2
  exit 1
fi
git archive --format=zip -o AfriControl-1-code.zip HEAD -- \
  src scripts public migrations server .grok .gitattributes .prettierrc \
  AGENTS.md ARCHITECTURE.md LIREMOI.txt LICENSE eslint.config.mjs \
  package.json package-lock.json startup.sh tsconfig.json vite.config.ts
echo "AfriControl-1-code.zip : commit $(git rev-parse --short HEAD), $(unzip -l AfriControl-1-code.zip | tail -1 | awk '{print $2}') fichiers"
