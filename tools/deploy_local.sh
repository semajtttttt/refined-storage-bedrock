#!/usr/bin/env bash
set -euo pipefail

PROJECT_DIR="/var/home/jtaylor91/Documents/refined-storage-bedrock"
MOJANG_DIR="/var/home/jtaylor91/Games/mcpelauncher/data/mcpelauncher/games/com.mojang"

PACKS=(RefinedStorage_BP MysticalAgriculture_BP Orchard_BP)
RPACKS=(RefinedStorage_RP MysticalAgriculture_RP Orchard_RP)

for p in "${PACKS[@]}"; do
  rsync -a --delete "$PROJECT_DIR/$p/" "$MOJANG_DIR/behavior_packs/$p/"
done
for p in "${RPACKS[@]}"; do
  rsync -a --delete "$PROJECT_DIR/$p/" "$MOJANG_DIR/resource_packs/$p/"
done

for world_dir in "$MOJANG_DIR"/minecraftWorlds/*; do
  [ -d "$world_dir" ] || continue
  for p in "${PACKS[@]}"; do
    if [ -d "$world_dir/behavior_packs/$p" ]; then
      rsync -a --delete "$PROJECT_DIR/$p/" "$world_dir/behavior_packs/$p/"
    fi
  done
  for p in "${RPACKS[@]}"; do
    if [ -d "$world_dir/resource_packs/$p" ]; then
      rsync -a --delete "$PROJECT_DIR/$p/" "$world_dir/resource_packs/$p/"
    fi
  done
done

echo "Synced all pack pairs (RefinedStorage, MysticalAgriculture, Orchard) to mcpelauncher."
