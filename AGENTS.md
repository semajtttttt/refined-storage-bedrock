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

## Third-party pack patches (live world only, reapplied by hand)

`Taylor World/resource_packs/` also carries vendored packs we patch in place
(WAILA_rp, Minimap_RP). If either is ever reinstalled from its .mcpack, reapply:

- `WAILA_rp/ui/hud_screen.json` — visibility binding must hide Minimap's wire
  titles; the check must read `#text` (WAILA's own `binding_name_override`
  renames `#hud_title_text_string` to `#text`, so reading the original name
  silently matches nothing and re-shows the title). Use a single `not(or-chain)`
  (the `and`-chained form did not reliably hide — kept to the same expression
  shape Minimap uses):
  `(not ((('%.6s' * #text) = '_r4ui:') or (('%.4s' * #text) = 'ifat')
  or (('%.4s' * #text) = 'atn:') or (('%.4s' * #hud_title_text_string) = 'ifat')
  or (('%.4s' * #hud_title_text_string) = 'atn:')
  or (('%.6s' * #hud_title_text_string) = '_r4ui:')))`
- `WAILA_rp/ui/r4isen1920/waila/main.r4ui` — `main` tooltip panel gets
  `"ignored": "(('%.4s' * $title_text = 'ifat') or ('%.4s' * $title_text = 'atn:'))"`
- `Minimap_RP/ui/hud_screen.json` — `hud_title_text` hide rule extended to
  also check `#text` for `ifat`/`atn:`, AND a `hud_title_text/title_frame`
  modification adds a fresh `global -> #hud_title_text_string` binding plus
  `#visible` hide for `ifat`/`atn:` (belt-and-suspenders: works even if the
  panel-level merged bindings never fire, since title_frame is untouched by
  WAILA's binding_name_override).
- Bump each patched pack's manifest version + its pin in
  `world_resource_packs.json`, and mirror the patch into
  `~/Games/mcpelauncher/data/mcpelauncher/games/com.mojang/resource_packs/`
  (`WAILA_rp`, `Minimap2D&`).
