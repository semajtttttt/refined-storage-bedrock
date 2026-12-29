#!/usr/bin/env python3
"""Generate all Behavior Pack and Resource Pack JSON definitions from a single source of truth."""

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BP = ROOT / "RefinedStorage_BP"
RP = ROOT / "RefinedStorage_RP"

# Block definitions: (id_suffix, display_name, front_tex, side_tex, directional, light_emission)
BLOCKS = [
    ("machine_casing", "Machine Casing", "rs_machine_casing", "rs_machine_casing", False, 0),
    ("controller", "Controller", "rs_controller_front", "rs_controller_side", True, 7),
    ("cable", "Cable", "rs_cable", "rs_cable", False, 2),
    ("disk_drive", "Disk Drive", "rs_disk_drive_front", "rs_machine_casing", True, 4),
    ("grid", "Grid", "rs_grid_front", "rs_machine_casing", True, 5),
    ("crafting_grid", "Crafting Grid", "rs_crafting_grid_front", "rs_machine_casing", True, 5),
    ("fluid_grid", "Fluid Grid", "rs_fluid_grid_front", "rs_machine_casing", True, 5),
    ("importer", "Importer", "rs_importer_front", "rs_machine_casing", True, 2),
    ("exporter", "Exporter", "rs_exporter_front", "rs_machine_casing", True, 2),
    ("external_storage", "External Storage", "rs_external_storage_front", "rs_machine_casing", True, 3),
    ("fluid_importer", "Fluid Importer", "rs_fluid_importer_front", "rs_machine_casing", True, 2),
    ("fluid_exporter", "Fluid Exporter", "rs_fluid_exporter_front", "rs_machine_casing", True, 2),
    ("interface", "Interface", "rs_interface_front", "rs_machine_casing", True, 3),
    ("crafter", "Crafter", "rs_crafter_front", "rs_machine_casing", True, 3),
    ("block_placer", "Block Placer", "rs_block_placer_front", "rs_machine_casing", True, 2),
    ("fluid_placer", "Fluid Placer", "rs_fluid_placer_front", "rs_machine_casing", True, 2),
    ("fluid_absorber", "Fluid Absorber", "rs_fluid_absorber_front", "rs_machine_casing", True, 2),
    ("block_breaker", "Block Breaker", "rs_block_breaker_front", "rs_machine_casing", True, 2),
    ("pattern_terminal", "Pattern Terminal", "rs_pattern_terminal_front", "rs_machine_casing", True, 3),
    ("detector", "Detector", "rs_detector_front", "rs_machine_casing", True, 0),
    ("relay", "Relay", "rs_relay_front", "rs_relay_front", False, 2),
    ("wireless_transmitter", "Wireless Transmitter", "rs_wireless_transmitter", "rs_machine_casing", True, 2),
    ("storage_monitor", "Storage Monitor", "rs_storage_monitor_front", "rs_machine_casing", True, 3),
    ("disk_interface", "Disk Interface", "rs_disk_interface_front", "rs_machine_casing", True, 3),
    ("autocrafting_monitor", "Autocrafting Monitor", "rs_autocrafting_monitor_front", "rs_machine_casing", True, 3),
    ("autocrafter_manager", "Autocrafter Manager", "rs_autocrafter_manager_front", "rs_machine_casing", True, 3),
    ("security_manager", "Security Manager", "rs_security_manager_front", "rs_machine_casing", True, 2),
    ("network_transmitter", "Network Transmitter", "rs_network_transmitter", "rs_machine_casing", True, 2),
    ("network_receiver", "Network Receiver", "rs_network_receiver", "rs_machine_casing", True, 2),
    ("creative_controller", "Creative Controller", "rs_controller_front", "rs_controller_side", True, 15),
    # Placeable storage blocks (item + fluid)
    ("1k_storage_block", "1k Storage Block", "rs_storage_block_1k", "rs_storage_block_1k", False, 0),
    ("4k_storage_block", "4k Storage Block", "rs_storage_block_4k", "rs_storage_block_4k", False, 0),
    ("16k_storage_block", "16k Storage Block", "rs_storage_block_16k", "rs_storage_block_16k", False, 0),
    ("64k_storage_block", "64k Storage Block", "rs_storage_block_64k", "rs_storage_block_64k", False, 0),
    ("creative_storage_block", "Creative Storage Block", "rs_storage_block_creative", "rs_storage_block_creative", False, 0),
    ("64k_fluid_storage_block", "64k Fluid Storage Block", "rs_fluid_storage_block_64k", "rs_fluid_storage_block_64k", False, 0),
    ("256k_fluid_storage_block", "256k Fluid Storage Block", "rs_fluid_storage_block_256k", "rs_fluid_storage_block_256k", False, 0),
    ("1024k_fluid_storage_block", "1024k Fluid Storage Block", "rs_fluid_storage_block_1024k", "rs_fluid_storage_block_1024k", False, 0),
    ("4096k_fluid_storage_block", "4096k Fluid Storage Block", "rs_fluid_storage_block_4096k", "rs_fluid_storage_block_4096k", False, 0),
    ("creative_fluid_storage_block", "Creative Fluid Storage Block", "rs_fluid_storage_block_creative", "rs_fluid_storage_block_creative", False, 0),
    ("silicon_ore", "Silicon Ore", "rs_silicon_ore", "rs_silicon_ore", False, 0),
    ("deepslate_silicon_ore", "Deepslate Silicon Ore", "rs_deepslate_silicon_ore", "rs_deepslate_silicon_ore", False, 0),
]

# Item definitions: (id_suffix, display_name, max_stack_size, category)
ITEMS = [
    ("1k_storage_disk", "1k Storage Disk", 1, "items"),
    ("4k_storage_disk", "4k Storage Disk", 1, "items"),
    ("16k_storage_disk", "16k Storage Disk", 1, "items"),
    ("64k_storage_disk", "64k Storage Disk", 1, "items"),
    ("creative_storage_disk", "Creative Storage Disk", 1, "items"),
    ("64k_fluid_storage_disk", "64k Fluid Storage Disk", 1, "items"),
    ("256k_fluid_storage_disk", "256k Fluid Storage Disk", 1, "items"),
    ("1024k_fluid_storage_disk", "1024k Fluid Storage Disk", 1, "items"),
    ("4096k_fluid_storage_disk", "4096k Fluid Storage Disk", 1, "items"),
    ("creative_fluid_storage_disk", "Creative Fluid Storage Disk", 1, "items"),
    ("1k_storage_part", "1k Storage Part", 64, "items"),
    ("4k_storage_part", "4k Storage Part", 64, "items"),
    ("16k_storage_part", "16k Storage Part", 64, "items"),
    ("64k_storage_part", "64k Storage Part", 64, "items"),
    ("64k_fluid_storage_part", "64k Fluid Storage Part", 64, "items"),
    ("256k_fluid_storage_part", "256k Fluid Storage Part", 64, "items"),
    ("1024k_fluid_storage_part", "1024k Fluid Storage Part", 64, "items"),
    ("4096k_fluid_storage_part", "4096k Fluid Storage Part", 64, "items"),
    ("quartz_enriched_iron", "Quartz Enriched Iron", 64, "items"),
    ("silicon", "Silicon", 64, "items"),
    ("processor_binding", "Processor Binding", 64, "items"),
    ("basic_processor", "Basic Processor", 64, "items"),
    ("improved_processor", "Improved Processor", 64, "items"),
    ("advanced_processor", "Advanced Processor", 64, "items"),
    ("construction_core", "Construction Core", 64, "items"),
    ("destruction_core", "Destruction Core", 64, "items"),
    ("storage_housing", "Storage Housing", 64, "items"),
    ("wrench", "RS Wrench", 1, "equipment"),
    ("wireless_grid", "Wireless Grid", 1, "equipment"),
    ("wireless_crafting_grid", "Wireless Crafting Grid", 1, "equipment"),
    ("wireless_autocrafting_monitor", "Wireless Autocrafting Monitor", 1, "equipment"),
    ("creative_wireless_grid", "Creative Wireless Grid", 1, "equipment"),
    ("creative_wireless_crafting_grid", "Creative Wireless Crafting Grid", 1, "equipment"),
    ("creative_wireless_autocrafting_monitor", "Creative Wireless Autocrafting Monitor", 1, "equipment"),
    # max_stack_size 1: Bedrock forbids dynamic properties on stackable items,
    # and the encoded pattern's recipe lives in a dynamic prop. (Java RS
    # patterns don't stack either.)
    ("pattern", "Blank Pattern", 1, "items"),
    # Upgrades
    ("upgrade", "Upgrade", 64, "items"),
    ("speed_upgrade", "Speed Upgrade", 64, "items"),
    ("stack_upgrade", "Stack Upgrade", 64, "items"),
    ("range_upgrade", "Range Upgrade", 64, "items"),
    ("creative_range_upgrade", "Creative Range Upgrade", 64, "items"),
    ("autocrafting_upgrade", "Autocrafting Upgrade", 64, "items"),
    ("regulator_upgrade", "Regulator Upgrade", 64, "items"),
    ("fortune_upgrade", "Fortune Upgrade", 64, "items"),
    ("silk_touch_upgrade", "Silk Touch Upgrade", 64, "items"),
    # Cards
    ("network_card", "Network Card", 1, "items"),
    ("security_card", "Security Card", 1, "items"),
    ("fallback_security_card", "Fallback Security Card", 1, "items"),
    ("configuration_card", "Configuration Card", 1, "items"),
]

BLOCK_TEXTURE_NAMES = [
    "rs_machine_casing",
    "rs_controller_front",
    "rs_controller_side",
    "rs_cable",
    "rs_cable_geo",
    "rs_importer_geo",
    "rs_exporter_geo",
    "rs_fluid_importer_geo",
    "rs_fluid_exporter_geo",
    "rs_external_storage_geo",
    "rs_disk_drive_front",
    "rs_grid_front",
    "rs_crafting_grid_front",
    "rs_fluid_grid_front",
    "rs_importer_front",
    "rs_exporter_front",
    "rs_external_storage_front",
    "rs_fluid_importer_front",
    "rs_fluid_exporter_front",
    "rs_interface_front",
    "rs_crafter_front",
    "rs_block_placer_front",
    "rs_fluid_placer_front",
    "rs_fluid_absorber_front",
    "rs_block_breaker_front",
    "rs_pattern_terminal_front",
    "rs_detector_front",
    "rs_relay_front",
    "rs_wireless_transmitter",
    "rs_storage_monitor_front",
    "rs_disk_interface_front",
    "rs_autocrafting_monitor_front",
    "rs_autocrafter_manager_front",
    "rs_security_manager_front",
    "rs_network_transmitter",
    "rs_network_receiver",
    "rs_storage_block_1k",
    "rs_storage_block_4k",
    "rs_storage_block_16k",
    "rs_storage_block_64k",
    "rs_storage_block_creative",
    "rs_fluid_storage_block_64k",
    "rs_fluid_storage_block_256k",
    "rs_fluid_storage_block_1024k",
    "rs_fluid_storage_block_4096k",
    "rs_fluid_storage_block_creative",
    "rs_silicon_ore",
    "rs_deepslate_silicon_ore",
]


def write_json(path: Path, data):
    """Write a JSON file with indent + trailing newline."""
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")


CABLE_LIKE = {"cable", "importer", "exporter", "external_storage", "fluid_importer", "fluid_exporter"}
CABLE_STATES = ["rs:conn_n", "rs:conn_s", "rs:conn_e", "rs:conn_w", "rs:conn_u", "rs:conn_d"]


def generate_blocks():
    """Emit every RS block JSON (devices, cables, storage blocks)."""
    for suffix, _name, front_tex, side_tex, directional, light in BLOCKS:
        identifier = f"rs:{suffix}"
        description = {
            "identifier": identifier,
            "menu_category": {
                "category": "construction"
            }
        }
        cable_like = suffix in CABLE_LIKE
        # IO buses (importer/exporter/external_storage/fluid variants) get the
        # cable-neck model and can face all six directions; plain directional
        # blocks keep horizontal-only cardinal_direction.
        io_bus = cable_like and suffix != "cable"

        if directional:
            description["traits"] = {
                "minecraft:placement_direction": {
                    "enabled_states": ["minecraft:facing_direction" if io_bus else "minecraft:cardinal_direction"],
                    "y_rotation_offset": 180
                }
            }

        geo_tex = f"rs_{suffix}_geo" if cable_like else None

        material_instances = {
            "*": {
                "texture": geo_tex or side_tex,
                "render_method": "opaque"
            }
        }
        if not cable_like and front_tex != side_tex:
            material_instances["north"] = {
                "texture": front_tex,
                "render_method": "opaque"
            }

        components = {
            "minecraft:display_name": f"tile.{identifier}.name",
            "minecraft:geometry": "minecraft:geometry.full_block",
            "minecraft:material_instances": material_instances,
            "minecraft:destructible_by_mining": {
                "seconds_to_destroy": 1.2
            },
            "minecraft:destructible_by_explosion": {
                "explosion_resistance": 6.0
            },
            "minecraft:loot": f"loot_tables/blocks/{suffix}.json"
        }
        if light > 0:
            components["minecraft:light_emission"] = light

        if cable_like:
            description["states"] = {s: [False, True] for s in CABLE_STATES}
            # Custom components V2 (1.21.90+): declared directly in components.
            components["rs:cable_connections"] = {}
            if suffix == "cable":
                components["minecraft:geometry"] = {
                    "identifier": "geometry.rs_cable",
                    "bone_visibility": {
                        "arm_n": "q.block_state('rs:conn_n')",
                        "arm_s": "q.block_state('rs:conn_s')",
                        "arm_e": "q.block_state('rs:conn_e')",
                        "arm_w": "q.block_state('rs:conn_w')",
                        "arm_u": "q.block_state('rs:conn_u')",
                        "arm_d": "q.block_state('rs:conn_d')",
                    },
                }
            else:
                # Root bone_visibility = the north-facing map; the directional
                # permutations below remap arms to their real world side. Root
                # must also bind every arm or the base render shows all bones.
                components["minecraft:geometry"] = {
                    "identifier": "geometry.rs_io",
                    "bone_visibility": {
                        "arm_n": "q.block_state('rs:conn_n')",
                        "arm_s": "q.block_state('rs:conn_s')",
                        "arm_e": "q.block_state('rs:conn_e')",
                        "arm_w": "q.block_state('rs:conn_w')",
                        "arm_u": "q.block_state('rs:conn_u')",
                        "arm_d": "q.block_state('rs:conn_d')",
                    },
                }

        block_def = {
            "format_version": "1.21.120" if cable_like else "1.21.50",
            "minecraft:block": {
                "description": description,
                "components": components
            }
        }

        direction_rotations = {
            "north": [0, 0, 0],
            "south": [0, 180, 0],
            "east": [0, 270, 0],
            "west": [0, 90, 0],
        }

        # IO buses face all six directions. Model is authored with the plate on
        # -z (north); rotations tip it to each face. Pitch 90 = face up,
        # pitch 270 = face down (no yaw — horizontal arms keep world axes).
        io_rotations = {
            **direction_rotations,
            "up": [90, 0, 0],
            "down": [270, 0, 0],
        }

        # After a rotation, each model arm points at a different WORLD direction.
        # Remap bone_visibility so the arm shown matches the real neighbor state.
        # The arm under the plate still binds the face-side conn so a container
        # placed on the face shows a connector through the plate.
        io_arm_map = {
            "north": {"arm_n": "conn_n", "arm_s": "conn_s", "arm_e": "conn_e", "arm_w": "conn_w", "arm_u": "conn_u", "arm_d": "conn_d"},
            "south": {"arm_n": "conn_s", "arm_s": "conn_n", "arm_e": "conn_w", "arm_w": "conn_e", "arm_u": "conn_u", "arm_d": "conn_d"},
            "east": {"arm_n": "conn_e", "arm_s": "conn_w", "arm_e": "conn_s", "arm_w": "conn_n", "arm_u": "conn_u", "arm_d": "conn_d"},
            "west": {"arm_n": "conn_w", "arm_s": "conn_e", "arm_e": "conn_n", "arm_w": "conn_s", "arm_u": "conn_u", "arm_d": "conn_d"},
            "up":    {"arm_n": "conn_u", "arm_s": "conn_d", "arm_e": "conn_e", "arm_w": "conn_w", "arm_u": "conn_s", "arm_d": "conn_n"},
            "down":  {"arm_n": "conn_d", "arm_s": "conn_u", "arm_e": "conn_e", "arm_w": "conn_w", "arm_u": "conn_n", "arm_d": "conn_s"},
        }

        if suffix == "detector":
            # Emits real redstone via a powered permutation, toggled by script.
            block_def["format_version"] = "1.21.120"
            description["states"] = {"rs:powered": [False, True]}
            # Root-level producer (power 0) keeps this valid on format 1.26.20+,
            # where permutation-level producers require a root declaration.
            components["minecraft:redstone_producer"] = {"power": 0}
            block_def["minecraft:block"]["permutations"] = [
                {
                    "condition": (
                        f"q.block_state('minecraft:cardinal_direction') == '{direction}'"
                        f" && q.block_state('rs:powered') == {str(powered).lower()}"
                    ),
                    "components": {
                        "minecraft:transformation": {"rotation": rotation},
                        "minecraft:redstone_producer": {"power": 15 if powered else 0},
                    },
                }
                for direction, rotation in direction_rotations.items()
                for powered in (False, True)
            ]
        elif directional:
            perms = []
            dir_state = "minecraft:facing_direction" if io_bus else "minecraft:cardinal_direction"
            rotations = io_rotations if io_bus else direction_rotations
            for direction, rotation in rotations.items():
                perm_components = {"minecraft:transformation": {"rotation": rotation}}
                if cable_like:
                    perm_components["minecraft:geometry"] = {
                        "identifier": "geometry.rs_io",
                        "bone_visibility": {
                            arm: f"q.block_state('rs:{state}')"
                            for arm, state in io_arm_map[direction].items()
                        },
                    }
                perms.append({
                    "condition": f"q.block_state('{dir_state}') == '{direction}'",
                    "components": perm_components,
                })
            block_def["minecraft:block"]["permutations"] = perms

        write_json(BP / "blocks" / f"{suffix}.json", block_def)

        # Loot table (ores drop 1-3 rs:silicon directly; machines drop themselves)
        if suffix in ("silicon_ore", "deepslate_silicon_ore"):
            loot = {
                "pools": [
                    {
                        "rolls": 1,
                        "entries": [
                            {
                                "type": "item",
                                "name": "rs:silicon",
                                "weight": 1,
                                "functions": [
                                    {"function": "set_count", "count": {"min": 1, "max": 3}}
                                ]
                            }
                        ]
                    }
                ]
            }
        else:
            loot = {
                "pools": [
                    {
                        "rolls": 1,
                        "entries": [
                            {
                                "type": "item",
                                "name": identifier,
                                "weight": 1
                            }
                        ]
                    }
                ]
            }
        write_json(BP / "loot_tables" / "blocks" / f"{suffix}.json", loot)


def generate_items():
    """Emit every RS item JSON (parts, disks, upgrades, tools)."""
    for suffix, _name, max_stack, category in ITEMS:
        identifier = f"rs:{suffix}"
        item_def = {
            "format_version": "1.21.50",
            "minecraft:item": {
                "description": {
                    "identifier": identifier,
                    "menu_category": {
                        "category": category
                    }
                },
                "components": {
                    "minecraft:icon": f"rs_{suffix}",
                    "minecraft:display_name": {
                        "value": f"item.{identifier}.name"
                    },
                    "minecraft:max_stack_size": max_stack
                }
            }
        }
        write_json(BP / "items" / f"{suffix}.json", item_def)


def shaped(recipe_id, pattern, key, result_item, count=1, unlock=None):
    """Shaped recipe JSON (pattern/key/result) with unlock context."""
    unlock_item = unlock or next(iter(key.values()))
    return {
        "format_version": "1.20.10",
        "minecraft:recipe_shaped": {
            "description": {"identifier": f"rs:{recipe_id}"},
            "tags": ["crafting_table"],
            "pattern": pattern,
            "key": {k: {"item": v} for k, v in key.items()},
            "unlock": [{"item": unlock_item}],
            "result": {"item": result_item, "count": count}
        }
    }


def shapeless(recipe_id, ingredients, result_item, count=1, unlock=None):
    """Shapeless recipe JSON with unlock context."""
    unlock_item = unlock or ingredients[0]
    return {
        "format_version": "1.20.10",
        "minecraft:recipe_shapeless": {
            "description": {"identifier": f"rs:{recipe_id}"},
            "tags": ["crafting_table"],
            "ingredients": [{"item": i} for i in ingredients],
            "unlock": [{"item": unlock_item}],
            "result": {"item": result_item, "count": count}
        }
    }


def furnace(recipe_id, input_item, output_item):
    """Furnace recipe JSON."""
    return {
        "format_version": "1.20.10",
        "minecraft:recipe_furnace": {
            "description": {"identifier": f"rs:{recipe_id}"},
            "tags": ["furnace", "blast_furnace"],
            "input": input_item,
            "output": output_item
        }
    }


def generate_recipes():
    """Emit every RS crafting/furnace recipe JSON."""
    recipes = {
        # Materials & Processors
        "quartz_enriched_iron": shaped(
            "quartz_enriched_iron",
            ["II", "IQ"],
            {"I": "minecraft:iron_ingot", "Q": "minecraft:quartz"},
            "rs:quartz_enriched_iron", 4, unlock="minecraft:quartz"
        ),
        "silicon": furnace("silicon", "minecraft:quartz", "rs:silicon"),
        "silicon_from_ore": furnace("silicon_from_ore", "rs:silicon_ore", "rs:silicon"),
        "silicon_from_deepslate_ore": furnace("silicon_from_deepslate_ore", "rs:deepslate_silicon_ore", "rs:silicon"),
        "processor_binding": shaped(
            "processor_binding",
            ["STS"],
            {"S": "minecraft:string", "T": "minecraft:slime_ball"},
            "rs:processor_binding", 8, unlock="minecraft:slime_ball"
        ),
        "basic_processor": shapeless(
            "basic_processor",
            ["rs:processor_binding", "minecraft:iron_ingot", "rs:silicon", "minecraft:redstone"],
            "rs:basic_processor", 1, unlock="rs:silicon"
        ),
        "improved_processor": shapeless(
            "improved_processor",
            ["rs:processor_binding", "minecraft:gold_ingot", "rs:silicon", "minecraft:redstone"],
            "rs:improved_processor", 1, unlock="rs:silicon"
        ),
        "advanced_processor": shapeless(
            "advanced_processor",
            ["rs:processor_binding", "minecraft:diamond", "rs:silicon", "minecraft:redstone"],
            "rs:advanced_processor", 1, unlock="rs:silicon"
        ),
        "construction_core": shapeless(
            "construction_core",
            ["rs:basic_processor", "minecraft:glowstone_dust"],
            "rs:construction_core", 1, unlock="rs:basic_processor"
        ),
        "destruction_core": shapeless(
            "destruction_core",
            ["rs:basic_processor", "minecraft:quartz"],
            "rs:destruction_core", 1, unlock="rs:basic_processor"
        ),
        # Machine Casing & Core Blocks
        "machine_casing": shaped(
            "machine_casing",
            ["QQQ", "QSQ", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "S": "minecraft:stone"},
            "rs:machine_casing", 1, unlock="rs:quartz_enriched_iron"
        ),
        "cable": shaped(
            "cable",
            ["QQQ", "GRG", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "G": "minecraft:glass", "R": "minecraft:redstone"},
            "rs:cable", 12, unlock="rs:quartz_enriched_iron"
        ),
        "controller": shaped(
            "controller",
            ["QSQ", "SMS", "QAQ"],
            {"Q": "rs:quartz_enriched_iron", "S": "rs:silicon", "M": "rs:machine_casing", "A": "rs:advanced_processor"},
            "rs:controller", 1, unlock="rs:machine_casing"
        ),
        "disk_drive": shaped(
            "disk_drive",
            ["QCQ", "QMQ", "QAQ"],
            {"Q": "rs:quartz_enriched_iron", "C": "minecraft:chest", "M": "rs:machine_casing", "A": "rs:advanced_processor"},
            "rs:disk_drive", 1, unlock="rs:machine_casing"
        ),
        "grid": shaped(
            "grid",
            ["IPG", "CMG", "IDG"],
            {
                "I": "rs:improved_processor",
                "P": "rs:construction_core",
                "D": "rs:destruction_core",
                "C": "rs:quartz_enriched_iron",
                "M": "rs:machine_casing",
                "G": "minecraft:glass"
            },
            "rs:grid", 1, unlock="rs:machine_casing"
        ),
        "crafting_grid": shapeless(
            "crafting_grid",
            ["rs:grid", "minecraft:crafting_table", "rs:advanced_processor"],
            "rs:crafting_grid", 1, unlock="rs:grid"
        ),
        "fluid_grid": shapeless(
            "fluid_grid",
            ["rs:grid", "minecraft:bucket", "rs:advanced_processor"],
            "rs:fluid_grid", 1, unlock="rs:grid"
        ),
        "importer": shaped(
            "importer",
            [" C ", "QDQ", " P "],
            {"C": "rs:cable", "Q": "rs:quartz_enriched_iron", "D": "rs:destruction_core", "P": "rs:improved_processor"},
            "rs:importer", 1, unlock="rs:cable"
        ),
        "exporter": shaped(
            "exporter",
            [" C ", "QKQ", " P "],
            {"C": "rs:cable", "Q": "rs:quartz_enriched_iron", "K": "rs:construction_core", "P": "rs:improved_processor"},
            "rs:exporter", 1, unlock="rs:cable"
        ),
        "external_storage": shaped(
            "external_storage",
            ["KCD", "QHQ", " P "],
            {
                "K": "rs:construction_core",
                "C": "rs:cable",
                "D": "rs:destruction_core",
                "Q": "rs:quartz_enriched_iron",
                "H": "minecraft:chest",
                "P": "rs:improved_processor"
            },
            "rs:external_storage", 1, unlock="rs:cable"
        ),
        "fluid_importer": shapeless(
            "fluid_importer",
            ["rs:importer", "minecraft:bucket"],
            "rs:fluid_importer", 1, unlock="rs:importer"
        ),
        "fluid_exporter": shapeless(
            "fluid_exporter",
            ["rs:exporter", "minecraft:bucket"],
            "rs:fluid_exporter", 1, unlock="rs:exporter"
        ),
        "interface": shaped(
            "interface",
            ["QIQ", "KMD", "QIQ"],
            {
                "Q": "rs:quartz_enriched_iron",
                "I": "rs:importer",
                "K": "rs:construction_core",
                "M": "rs:machine_casing",
                "D": "rs:destruction_core"
            },
            "rs:interface", 1, unlock="rs:machine_casing"
        ),
        # Storage Housing, Parts & Disks
        "storage_housing": shaped(
            "storage_housing",
            ["GRG", "R R", "QQQ"],
            {"G": "minecraft:glass", "R": "minecraft:redstone", "Q": "rs:quartz_enriched_iron"},
            "rs:storage_housing", 1, unlock="rs:quartz_enriched_iron"
        ),
        "1k_storage_part": shaped(
            "1k_storage_part",
            ["SQS", "GRG", "SGS"],
            {"S": "rs:silicon", "Q": "rs:quartz_enriched_iron", "G": "minecraft:glass", "R": "minecraft:redstone"},
            "rs:1k_storage_part", 1, unlock="rs:silicon"
        ),
        "4k_storage_part": shaped(
            "4k_storage_part",
            ["PQP", "RSR", "PRP"],
            {"P": "rs:basic_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:1k_storage_part", "S": "minecraft:redstone"},
            "rs:4k_storage_part", 1, unlock="rs:1k_storage_part"
        ),
        "16k_storage_part": shaped(
            "16k_storage_part",
            ["PQP", "RSR", "PRP"],
            {"P": "rs:improved_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:4k_storage_part", "S": "minecraft:redstone"},
            "rs:16k_storage_part", 1, unlock="rs:4k_storage_part"
        ),
        "64k_storage_part": shaped(
            "64k_storage_part",
            ["PQP", "RSR", "PRP"],
            {"P": "rs:advanced_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:16k_storage_part", "S": "minecraft:redstone"},
            "rs:64k_storage_part", 1, unlock="rs:16k_storage_part"
        ),
        "64k_fluid_storage_part": shaped(
            "64k_fluid_storage_part",
            ["SQS", "BRB", "SBS"],
            {"S": "rs:silicon", "Q": "rs:quartz_enriched_iron", "B": "minecraft:bucket", "R": "minecraft:redstone"},
            "rs:64k_fluid_storage_part", 1, unlock="rs:silicon"
        ),
        "256k_fluid_storage_part": shaped(
            "256k_fluid_storage_part",
            ["PQP", "RBR", "PRP"],
            {"P": "rs:basic_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:64k_fluid_storage_part", "B": "minecraft:bucket"},
            "rs:256k_fluid_storage_part", 1, unlock="rs:64k_fluid_storage_part"
        ),
        "1024k_fluid_storage_part": shaped(
            "1024k_fluid_storage_part",
            ["PQP", "RBR", "PRP"],
            {"P": "rs:improved_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:256k_fluid_storage_part", "B": "minecraft:bucket"},
            "rs:1024k_fluid_storage_part", 1, unlock="rs:256k_fluid_storage_part"
        ),
        "4096k_fluid_storage_part": shaped(
            "4096k_fluid_storage_part",
            ["PQP", "RBR", "PRP"],
            {"P": "rs:advanced_processor", "Q": "rs:quartz_enriched_iron", "R": "rs:1024k_fluid_storage_part", "B": "minecraft:bucket"},
            "rs:4096k_fluid_storage_part", 1, unlock="rs:1024k_fluid_storage_part"
        ),
        # Tools
        "wrench": shaped(
            "wrench",
            ["Q Q", "QPQ", " Q "],
            {"Q": "rs:quartz_enriched_iron", "P": "rs:basic_processor"},
            "rs:wrench", 1, unlock="rs:basic_processor"
        ),
        "wireless_grid": shaped(
            "wireless_grid",
            ["QEQ", "QGQ", "QAQ"],
            {"Q": "rs:quartz_enriched_iron", "E": "minecraft:ender_pearl", "G": "rs:grid", "A": "rs:advanced_processor"},
            "rs:wireless_grid", 1, unlock="rs:grid"
        ),
        "wireless_crafting_grid": shapeless(
            "wireless_crafting_grid",
            ["rs:wireless_grid", "minecraft:crafting_table", "rs:advanced_processor"],
            "rs:wireless_crafting_grid", 1, unlock="rs:wireless_grid"
        ),
        "crafter": shaped(
            "crafter",
            ["QAQ", "CMC", "QIQ"],
            {
                "Q": "rs:quartz_enriched_iron",
                "A": "rs:advanced_processor",
                "C": "rs:construction_core",
                "M": "rs:machine_casing",
                "I": "rs:crafting_grid"
            },
            "rs:crafter", 1, unlock="rs:crafting_grid"
        ),
        "block_placer": shaped(
            "block_placer",
            ["QKQ", "QMQ", "QCQ"],
            {"Q": "rs:quartz_enriched_iron", "K": "rs:construction_core", "M": "rs:machine_casing", "C": "minecraft:piston"},
            "rs:block_placer", 1, unlock="rs:construction_core"
        ),
        "fluid_placer": shapeless(
            "fluid_placer",
            ["rs:block_placer", "minecraft:bucket"],
            "rs:fluid_placer", 1, unlock="rs:block_placer"
        ),
        "fluid_absorber": shapeless(
            "fluid_absorber",
            ["rs:block_breaker", "minecraft:bucket"],
            "rs:fluid_absorber", 1, unlock="rs:block_breaker"
        ),
        "block_breaker": shaped(
            "block_breaker",
            ["QDQ", "QMQ", "QPQ"],
            {"Q": "rs:quartz_enriched_iron", "D": "rs:destruction_core", "M": "rs:machine_casing", "P": "minecraft:diamond_pickaxe"},
            "rs:block_breaker", 1, unlock="rs:destruction_core"
        ),
        "pattern_terminal": shaped(
            "pattern_terminal",
            ["QPQ", "PCP", "QPQ"],
            {"Q": "rs:quartz_enriched_iron", "P": "minecraft:paper", "C": "rs:machine_casing"},
            "rs:pattern_terminal", 1, unlock="rs:machine_casing"
        ),
        "pattern": shapeless(
            "pattern",
            ["minecraft:paper", "rs:quartz_enriched_iron"],
            "rs:pattern", 1, unlock="rs:quartz_enriched_iron"
        ),
        # --- Networking machines ---
        "detector": shaped(
            "detector",
            ["QCQ", "RMR", "QPQ"],
            {"Q": "rs:quartz_enriched_iron", "C": "minecraft:comparator", "R": "minecraft:redstone", "M": "rs:machine_casing", "P": "rs:improved_processor"},
            "rs:detector", 1, unlock="rs:machine_casing"
        ),
        "relay": shaped(
            "relay",
            ["QQQ", "R R", "CCC"],
            {"Q": "rs:quartz_enriched_iron", "R": "minecraft:repeater", "C": "rs:cable"},
            "rs:relay", 1, unlock="rs:cable"
        ),
        "wireless_transmitter": shaped(
            "wireless_transmitter",
            [" E ", "QMQ", " A "],
            {"E": "minecraft:ender_pearl", "Q": "rs:quartz_enriched_iron", "M": "rs:machine_casing", "A": "rs:advanced_processor"},
            "rs:wireless_transmitter", 1, unlock="minecraft:ender_pearl"
        ),
        "network_transmitter": shaped(
            "network_transmitter",
            ["QEQ", "EME", "QAQ"],
            {"Q": "rs:quartz_enriched_iron", "E": "minecraft:ender_pearl", "M": "rs:machine_casing", "A": "rs:advanced_processor"},
            "rs:network_transmitter", 1, unlock="minecraft:ender_pearl"
        ),
        "network_receiver": shaped(
            "network_receiver",
            ["QEQ", "EME", "QBQ"],
            {"Q": "rs:quartz_enriched_iron", "E": "minecraft:ender_pearl", "M": "rs:machine_casing", "B": "rs:basic_processor"},
            "rs:network_receiver", 1, unlock="minecraft:ender_pearl"
        ),
        "network_card": shaped(
            "network_card",
            ["QQQ", "PIP", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "P": "minecraft:paper", "I": "rs:improved_processor"},
            "rs:network_card", 1, unlock="rs:improved_processor"
        ),
        # --- Monitoring / automation ---
        "storage_monitor": shaped(
            "storage_monitor",
            ["QGQ", "GMG", "QBQ"],
            {"Q": "rs:quartz_enriched_iron", "G": "minecraft:glass", "M": "rs:machine_casing", "B": "rs:basic_processor"},
            "rs:storage_monitor", 1, unlock="rs:machine_casing"
        ),
        "disk_interface": shapeless(
            "disk_interface",
            ["rs:importer", "rs:disk_drive", "rs:exporter"],
            "rs:disk_interface", 1, unlock="rs:disk_drive"
        ),
        "autocrafting_monitor": shapeless(
            "autocrafting_monitor",
            ["rs:crafter", "minecraft:glass", "rs:basic_processor"],
            "rs:autocrafting_monitor", 1, unlock="rs:crafter"
        ),
        "autocrafter_manager": shaped(
            "autocrafter_manager",
            ["QAQ", "CMC", "QAQ"],
            {"Q": "rs:quartz_enriched_iron", "A": "rs:advanced_processor", "C": "rs:crafter", "M": "rs:machine_casing"},
            "rs:autocrafter_manager", 1, unlock="rs:crafter"
        ),
        "wireless_autocrafting_monitor": shapeless(
            "wireless_autocrafting_monitor",
            ["rs:wireless_grid", "rs:autocrafting_monitor"],
            "rs:wireless_autocrafting_monitor", 1, unlock="rs:autocrafting_monitor"
        ),
        # --- Security ---
        "security_manager": shaped(
            "security_manager",
            ["QCQ", "SMS", "QCQ"],
            {"Q": "rs:quartz_enriched_iron", "C": "minecraft:chest", "S": "rs:silicon", "M": "rs:machine_casing"},
            "rs:security_manager", 1, unlock="rs:machine_casing"
        ),
        "security_card": shaped(
            "security_card",
            ["QQQ", "PIP", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "P": "minecraft:paper", "I": "rs:advanced_processor"},
            "rs:security_card", 1, unlock="rs:advanced_processor"
        ),
        "fallback_security_card": shapeless(
            "fallback_security_card",
            ["rs:security_card", "minecraft:dirt"],
            "rs:fallback_security_card", 1, unlock="rs:security_card"
        ),
        "configuration_card": shapeless(
            "configuration_card",
            ["minecraft:paper", "rs:quartz_enriched_iron", "rs:basic_processor"],
            "rs:configuration_card", 1, unlock="rs:basic_processor"
        ),
        # --- Upgrades ---
        "upgrade": shaped(
            "upgrade",
            ["QRQ", "RGR", "QRQ"],
            {"Q": "rs:quartz_enriched_iron", "R": "minecraft:redstone", "G": "minecraft:glass"},
            "rs:upgrade", 1, unlock="rs:quartz_enriched_iron"
        ),
        "speed_upgrade": shapeless(
            "speed_upgrade",
            ["rs:upgrade", "rs:improved_processor", "minecraft:sugar"],
            "rs:speed_upgrade", 1, unlock="rs:upgrade"
        ),
        "stack_upgrade": shapeless(
            "stack_upgrade",
            ["rs:upgrade", "rs:advanced_processor", "minecraft:ender_pearl"],
            "rs:stack_upgrade", 1, unlock="rs:upgrade"
        ),
        "range_upgrade": shapeless(
            "range_upgrade",
            ["rs:upgrade", "rs:improved_processor", "minecraft:ender_pearl"],
            "rs:range_upgrade", 1, unlock="rs:upgrade"
        ),
        "autocrafting_upgrade": shapeless(
            "autocrafting_upgrade",
            ["rs:upgrade", "minecraft:crafting_table", "rs:advanced_processor"],
            "rs:autocrafting_upgrade", 1, unlock="rs:upgrade"
        ),
        "regulator_upgrade": shapeless(
            "regulator_upgrade",
            ["rs:upgrade", "minecraft:comparator", "rs:improved_processor"],
            "rs:regulator_upgrade", 1, unlock="rs:upgrade"
        ),
        "fortune_upgrade": shapeless(
            "fortune_upgrade",
            ["rs:upgrade", "minecraft:diamond", "rs:improved_processor"],
            "rs:fortune_upgrade", 1, unlock="rs:upgrade"
        ),
        "silk_touch_upgrade": shapeless(
            "silk_touch_upgrade",
            ["rs:upgrade", "minecraft:web", "rs:improved_processor"],
            "rs:silk_touch_upgrade", 1, unlock="rs:upgrade"
        ),
    }

    # Storage blocks: machine casing frame around the matching storage part.
    for tier in ["1k", "4k", "16k", "64k"]:
        recipes[f"{tier}_storage_block"] = shaped(
            f"{tier}_storage_block",
            ["QQQ", "QPQ", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "P": f"rs:{tier}_storage_part"},
            f"rs:{tier}_storage_block", 1, unlock=f"rs:{tier}_storage_part"
        )
    for tier in ["64k", "256k", "1024k", "4096k"]:
        recipes[f"{tier}_fluid_storage_block"] = shaped(
            f"{tier}_fluid_storage_block",
            ["QQQ", "QPQ", "QQQ"],
            {"Q": "rs:quartz_enriched_iron", "P": f"rs:{tier}_fluid_storage_part"},
            f"rs:{tier}_fluid_storage_block", 1, unlock=f"rs:{tier}_fluid_storage_part"
        )

    # Storage disk recipes (housing + part)
    for tier in ["1k", "4k", "16k", "64k"]:
        recipes[f"{tier}_storage_disk"] = shapeless(
            f"{tier}_storage_disk",
            ["rs:storage_housing", f"rs:{tier}_storage_part"],
            f"rs:{tier}_storage_disk", 1, unlock=f"rs:{tier}_storage_part"
        )
    for tier in ["64k", "256k", "1024k", "4096k"]:
        recipes[f"{tier}_fluid_storage_disk"] = shapeless(
            f"{tier}_fluid_storage_disk",
            ["rs:storage_housing", f"rs:{tier}_fluid_storage_part"],
            f"rs:{tier}_fluid_storage_disk", 1, unlock=f"rs:{tier}_fluid_storage_part"
        )

    for name, data in recipes.items():
        write_json(BP / "recipes" / f"{name}.json", data)

    print(f"Generated {len(recipes)} recipes.")


def generate_resource_pack_meta():
    """Emit RP blocks.json + terrain/item texture indexes."""
    terrain_texture = {
        "resource_pack_name": "refined_storage_rp",
        "texture_name": "atlas.terrain",
        "padding": 8,
        "num_mip_levels": 4,
        "texture_data": {
            tex: {"textures": f"textures/blocks/{tex}"}
            for tex in BLOCK_TEXTURE_NAMES
        }
    }
    write_json(RP / "textures" / "terrain_texture.json", terrain_texture)

    item_texture = {
        "resource_pack_name": "refined_storage_rp",
        "texture_name": "atlas.items",
        "texture_data": {
            f"rs_{suffix}": {"textures": f"textures/items/rs_{suffix}"}
            for suffix, *_ in ITEMS
        }
    }
    write_json(RP / "textures" / "item_texture.json", item_texture)

    blocks_json = {"format_version": "1.21.40"}
    for suffix, _name, front_tex, side_tex, _dir, _light in BLOCKS:
        blocks_json[f"rs:{suffix}"] = {
            "sound": "metal",
            "textures": side_tex if front_tex == side_tex else {
                "north": front_tex,
                "south": side_tex,
                "east": side_tex,
                "west": side_tex,
                "up": side_tex,
                "down": side_tex
            }
        }
    write_json(RP / "blocks.json", blocks_json)

    lang_lines = [
        "pack.name=Refined Storage Bedrock",
        "pack.description=Digital item and fluid storage network with cross-addon compatibility.",
    ]
    for suffix, name, *_ in BLOCKS:
        lang_lines.append(f"tile.rs:{suffix}.name={name}")
    for suffix, name, *_ in ITEMS:
        lang_lines.append(f"item.rs:{suffix}.name={name}")

    lang_path = RP / "texts" / "en_US.lang"
    lang_path.parent.mkdir(parents=True, exist_ok=True)
    lang_path.write_text("\n".join(lang_lines) + "\n", encoding="utf-8")


def main():
    """Generate all block/item/recipe definitions for the pack."""
    generate_blocks()
    generate_items()
    generate_recipes()
    generate_resource_pack_meta()
    print(f"Generated {len(BLOCKS)} blocks, {len(ITEMS)} items, and RP metadata.")


if __name__ == "__main__":
    main()
