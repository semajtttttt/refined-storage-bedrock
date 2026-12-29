#!/usr/bin/env python3
"""Generate invisible RS Container Entities (BP + RP) for real-time container UIs."""

import json
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BP_ENTITIES = ROOT / "RefinedStorage_BP" / "entities"
RP_ENTITY = ROOT / "RefinedStorage_RP" / "entity"
RP_MODELS = ROOT / "RefinedStorage_RP" / "models" / "entity"
RP_TEX_ENTITY = ROOT / "RefinedStorage_RP" / "textures" / "entity"

for d in (BP_ENTITIES, RP_ENTITY, RP_MODELS, RP_TEX_ENTITY):
    d.mkdir(parents=True, exist_ok=True)


def write_json(path: Path, data):
    """Write a JSON file with indent + trailing newline."""
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


def make_bp_container_entity(identifier: str, inventory_size: int):
    """BP entity JSON: invisible container with N slots for a screen."""
    return {
        "format_version": "1.26.20",
        "minecraft:entity": {
            "description": {
                "identifier": identifier,
                "is_spawnable": False,
                "is_summonable": True,
                "is_experimental": False,
            },
            "components": {
                "minecraft:inventory": {
                    "container_type": "container",
                    "inventory_size": inventory_size,
                },
                "minecraft:type_family": {
                    "family": ["rs_ui_container", "inanimate"]
                },
                "minecraft:persistent": {},
                "minecraft:knockback_resistance": {
                    "value": 1,
                },
                "minecraft:breathable": {
                    "breathes_water": True,
                },
                "minecraft:physics": {
                    "has_gravity": False,
                    "has_collision": False,
                },
                "minecraft:damage_sensor": {
                    "triggers": {
                        "deals_damage": "no",
                    }
                },
                "minecraft:collision_box": {
                    "width": 0.96,
                    "height": 0.96,
                },
            },
        },
    }


def make_rp_client_entity(identifier: str):
    """RP client-entity JSON wiring the screen's geometry/render."""
    return {
        "format_version": "1.10.0",
        "minecraft:client_entity": {
            "description": {
                "identifier": identifier,
                "materials": {
                    "default": "entity_alphatest",
                },
                "textures": {
                    "default": "textures/entity/rs_empty",
                },
                "geometry": {
                    "default": "geometry.rs_empty",
                },
                "render_controllers": ["controller.render.default"],
            }
        },
    }


def main():
    """Generate every rs:*_ui entity pair (BP + RP)."""
    # 1. BP Container Entities
    write_json(BP_ENTITIES / "rs_grid_ui.json", make_bp_container_entity("rs:grid_ui", 90))
    write_json(BP_ENTITIES / "rs_crafting_grid_ui.json", make_bp_container_entity("rs:crafting_grid_ui", 104))
    write_json(BP_ENTITIES / "rs_fluid_grid_ui.json", make_bp_container_entity("rs:fluid_grid_ui", 90))
    write_json(BP_ENTITIES / "rs_disk_drive_ui.json", make_bp_container_entity("rs:disk_drive_ui", 64))
    write_json(BP_ENTITIES / "rs_pattern_ui.json", make_bp_container_entity("rs:pattern_ui", 108))
    write_json(BP_ENTITIES / "rs_crafter_ui.json", make_bp_container_entity("rs:crafter_ui", 64))
    write_json(BP_ENTITIES / "rs_io_ui.json", make_bp_container_entity("rs:io_ui", 64))
    write_json(BP_ENTITIES / "rs_furnace_ui.json", make_bp_container_entity("rs:furnace_ui", 32))
    write_json(BP_ENTITIES / "rs_smithing_ui.json", make_bp_container_entity("rs:smithing_ui", 32))
    write_json(BP_ENTITIES / "rs_anvil_ui.json", make_bp_container_entity("rs:anvil_ui", 32))
    write_json(BP_ENTITIES / "rs_enchanting_ui.json", make_bp_container_entity("rs:enchanting_ui", 32))

    # 2. RP Client Entities (completely invisible inside the RS block)
    write_json(RP_ENTITY / "rs_grid_ui.entity.json", make_rp_client_entity("rs:grid_ui"))
    write_json(RP_ENTITY / "rs_crafting_grid_ui.entity.json", make_rp_client_entity("rs:crafting_grid_ui"))
    write_json(RP_ENTITY / "rs_fluid_grid_ui.entity.json", make_rp_client_entity("rs:fluid_grid_ui"))
    write_json(RP_ENTITY / "rs_disk_drive_ui.entity.json", make_rp_client_entity("rs:disk_drive_ui"))
    write_json(RP_ENTITY / "rs_pattern_ui.entity.json", make_rp_client_entity("rs:pattern_ui"))
    write_json(RP_ENTITY / "rs_crafter_ui.entity.json", make_rp_client_entity("rs:crafter_ui"))
    write_json(RP_ENTITY / "rs_io_ui.entity.json", make_rp_client_entity("rs:io_ui"))
    write_json(RP_ENTITY / "rs_furnace_ui.entity.json", make_rp_client_entity("rs:furnace_ui"))
    write_json(RP_ENTITY / "rs_smithing_ui.entity.json", make_rp_client_entity("rs:smithing_ui"))
    write_json(RP_ENTITY / "rs_anvil_ui.entity.json", make_rp_client_entity("rs:anvil_ui"))
    write_json(RP_ENTITY / "rs_enchanting_ui.entity.json", make_rp_client_entity("rs:enchanting_ui"))

    # 3. Empty geometry
    empty_geo = {
        "format_version": "1.12.0",
        "minecraft:geometry": [
            {
                "description": {
                    "identifier": "geometry.rs_empty",
                    "texture_width": 16,
                    "texture_height": 16,
                    "visible_bounds_width": 1,
                    "visible_bounds_height": 1,
                    "visible_bounds_offset": [0, 0.5, 0],
                },
                "bones": [
                    {
                        "name": "root",
                        "pivot": [0, 0, 0],
                    }
                ],
            }
        ],
    }
    write_json(RP_MODELS / "rs_empty.geo.json", empty_geo)

    # 4. 16x16 transparent entity texture
    img = Image.new("RGBA", (16, 16), (0, 0, 0, 0))
    img.save(RP_TEX_ENTITY / "rs_empty.png")

    print("Generated RS invisible container entities (rs:grid_ui, rs:disk_drive_ui).")


if __name__ == "__main__":
    main()
