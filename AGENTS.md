# refined-storage-bedrock

Minecraft Bedrock addon packs (RefinedStorage, MysticalAgriculture, Orchard)
for the "Taylor World" BDS server.

## Verify after changes

- `python3 tests/validate_pack.py` — pack integrity
- `PATH="$HOME/.local/opt/node/bin:$PATH" npm test` — engine tests (node not on PATH)
- `python3 tools/gen_pack_recipes.py` — regenerate packRecipes.js when recipe JSONs change
- `bash tools/deploy_local.sh` — sync to local mcpelauncher

## Deploy + release

See the `mc-addon-release` Devin skill: validate → push to Forgejo
(`jtaylor91/refined-storage-bedrock`) → rsync packs into the Minepanel world
dir → `docker restart taylor-world-mc-1`.
