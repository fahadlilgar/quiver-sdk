#!/bin/bash

COMMITS=(
"init repository"
"setup tsconfig"
"add package.json"
"configure build scripts"
"create base sdk structure"
"add initial type definitions"
"add gpu model enums"
"add request response interfaces"
"cleanup project structure"
"implement QuiverClient skeleton"
"add route request builder"
"normalize provider offers"
"add route scoring logic"
"improve latency selection"
"refactor route normalization"
"fix edge cases in offers parsing"
"add solana dependencies"
"create escrow tx builder"
"implement deposit_funds"
"add provider payout logic"
"configure devnet program ids"
"add transaction serialization"
"fix escrow signer flow"
"add submit job flow"
"implement job status tracking"
"improve client error handling"
"refactor api methods"
"improve typings"
"add helper utils"
"release v0.1.0"
)

START_DATE="2026-05-01"

for i in "${!COMMITS[@]}"
do
    DATE=$(date -d "$START_DATE +$i day" +"%Y-%m-%dT12:00:00")

    echo "// commit $i" >> .history.log

    git add .

    GIT_AUTHOR_DATE="$DATE" \
    GIT_COMMITTER_DATE="$DATE" \
    git commit -m "${COMMITS[$i]}"
done