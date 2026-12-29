/**
 * Security Manager permission checks for Refined Storage Bedrock.
 *
 * Mirrors the Java mod's model:
 *  - No Security Manager on the network -> everything is allowed.
 *  - With one or more managers, a permission is granted only if a Security Card
 *    bound to the player (in ANY manager) grants it, or no card matches and the
 *    Fallback Security Card grants it.
 *  - If any active card blocks the permission, the action is denied.
 *  - The player who placed a Security Manager can always open its interface;
 *    server operators bypass all restrictions.
 */

export const SECURITY_PERMISSIONS = [
  "insert",
  "extract",
  "autocrafting",
  "open",
  "build",
  "security",
];

const PERMISSION_LABELS = {
  insert: "Insert items",
  extract: "Extract items",
  autocrafting: "Autocrafting",
  open: "Open GUIs",
  build: "Build/Remove devices",
  security: "Manage security",
};

/** Human label for a permission action (chat messages). */
export function permissionLabel(perm) {
  return PERMISSION_LABELS[perm] || perm;
}

/** Mint a card that grants a player permissions at a security manager. */
export function createSecurityCard(playerName) {
  return {
    playerName,
    insert: true,
    extract: true,
    autocrafting: true,
    open: true,
    build: true,
    security: false,
  };
}

/** The always-allowed card (owner backup). */
export function createFallbackCard() {
  return {
    insert: false,
    extract: false,
    autocrafting: false,
    open: false,
    build: false,
    security: false,
  };
}

/** Operator check (op-level players bypass permission requirements). */
function isOp(player) {
  try {
    return Boolean(player.isOp && player.isOp());
  } catch {
    return false;
  }
}

/**
 * Check whether `player` may perform `perm` on `network`.
 * @returns {boolean}
 */
/** The single gate: player vs network's security managers for an *  * action ('open'/'insert'/'extract'/'modify'). No manager = open access. */
export function hasPermission(player, network, perm, deviceRegistry) {
  if (isOp(player)) return true;
  const managers = (network && network.securityManagers) || [];
  if (!managers.length) return true;

  const playerName = player.name;
  let matchedAnyCard = false;
  let allowedByCards = true;
  let fallbackAllowed = false;
  let sawFallback = false;

  for (const node of managers) {
    const cfg = deviceRegistry.getConfig(node.key);
    if (cfg.redstoneMode && cfg.redstoneMode !== "ignore") {
      // Redstone-gated manager: if the gate is closed the manager is inactive.
      let power = 0;
      try {
        power = node.block.getRedstonePower ? node.block.getRedstonePower() || 0 : 0;
      } catch {}
      const open = cfg.redstoneMode === "high" ? power > 0 : power === 0;
      if (!open) continue;
    }
    const cards = Array.isArray(cfg.cards) ? cfg.cards : [];
    for (const card of cards) {
      if (card.playerName === playerName) {
        matchedAnyCard = true;
        if (!card[perm]) allowedByCards = false;
      }
    }
    if (cfg.fallback && typeof cfg.fallback === "object") {
      sawFallback = true;
      if (cfg.fallback[perm]) fallbackAllowed = true;
      // Multiple fallback cards: deny if ANY blocks it.
      else if (!matchedAnyCard) fallbackAllowed = fallbackAllowed || false;
    }
  }

  if (matchedAnyCard) return allowedByCards;
  if (sawFallback) return fallbackAllowed;
  return false;
}

/**
 * Whether the player may open a specific Security Manager's interface.
 * The placer (owner) always can; ops always can; others need "security".
 */
/** Whether a player may open the security manager's own config UI. */
export function canOpenSecurityManager(player, cfg, ownerName) {
  if (isOp(player)) return true;
  if (ownerName && player.name === ownerName) return true;
  const card = (cfg.cards || []).find((c) => c.playerName === player.name);
  return Boolean(card && card.security);
}
