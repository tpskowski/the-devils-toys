import {
  groupAssetDefinitions,
  groupAssetSheet,
  groupPageForConfiguration,
  mergeSystemConfigurations,
  resolveSystemConfiguration,
  type GameSystem
} from "@devils-toys/shared";
import type { Campaign } from "./campaign-bundles.js";
import { db, one } from "./db.js";
import { systemOrThrow } from "./systems.js";
import { roomSystemConfiguration, systemForRoom } from "./system-composition.js";

export function validateCampaignAssetProfiles(campaign: Campaign, system: Pick<GameSystem, "groupPage">) {
  const definitions = groupAssetDefinitions(system.groupPage);
  for (const asset of campaign.assets) {
    const definition = definitions.find((definition) => definition.kind === asset.kind);
    if (!definition) continue; // Unknown kinds retain the existing explicit skip policy.
    try {
      groupAssetSheet(definition, asset.sheet);
    } catch (error) {
      throw new Error(`${asset.path}: ${(error as Error).message}`);
    }
  }
}

export function configurationForCampaignRoom(campaign: Campaign, systemId: string) {
  const input = campaign.room.systemConfiguration;
  if (!input) {
    const definition = systemOrThrow(systemId);
    const groupPage = definition.composition
      ? groupPageForConfiguration(definition, resolveSystemConfiguration(definition.composition))
      : definition.groupPage;
    validateCampaignAssetProfiles(campaign, { groupPage });
    return undefined;
  }
  if (campaign.manifest.system !== systemId)
    throw new Error("The campaign's book configuration belongs to a different game system.");
  const composition = systemOrThrow(systemId).composition;
  if (!composition) throw new Error("This installed system does not support the campaign's book configuration.");
  const resolved = resolveSystemConfiguration(composition, input);
  validateCampaignAssetProfiles(campaign, { groupPage: groupPageForConfiguration(systemOrThrow(systemId), resolved) });
  return resolved.configuration;
}

export function planCampaignConfiguration(campaign: Campaign, roomId: number) {
  if (!campaign.room.systemConfiguration) {
    if (campaign.assets.length) validateCampaignAssetProfiles(campaign, systemForRoom(roomId));
    return undefined;
  }
  const room = one<{ system: string }>("SELECT system FROM rooms WHERE id = ?", roomId);
  if (!room) throw new Error("Room not found.");
  const incoming = configurationForCampaignRoom(campaign, room.system)!;
  const state = roomSystemConfiguration(roomId)!;
  const resolved = mergeSystemConfigurations(state.definition.composition!, state.resolved.configuration, incoming);
  validateCampaignAssetProfiles(campaign, { groupPage: groupPageForConfiguration(state.definition, resolved) });
  return {
    resolved,
    changed: resolved.cacheKey !== state.resolved.cacheKey,
    additions: resolved.modules
      .filter((module) => !state.resolved.moduleIds.includes(module.id) && !["mechanic", "base"].includes(module.kind))
      .map((module) => module.label)
  };
}

/** Called within the campaign transaction, after revalidating the current room. */
export function applyCampaignConfiguration(campaign: Campaign, roomId: number) {
  const plan = planCampaignConfiguration(campaign, roomId);
  if (!plan?.changed) return false;
  db.prepare(
    `INSERT INTO room_system_configuration (room_id, configuration_json, revision) VALUES (?, ?, 1)
    ON CONFLICT(room_id) DO UPDATE SET configuration_json = excluded.configuration_json, revision = room_system_configuration.revision + 1`
  ).run(roomId, JSON.stringify(plan.resolved.configuration));
  return true;
}

export function campaignRulesPreview(campaign: Campaign, roomId: number) {
  if (!campaign.room.systemConfiguration) return undefined;
  const input = campaign.room.systemConfiguration;
  const system = systemOrThrow(campaign.manifest.system);
  const byId = new Map(system.composition?.modules.map((module) => [module.id, module]));
  const summary = {
    base: system.composition?.bases.find((base) => base.id === input.base)?.label ?? input.base,
    books: input.modules.map((id) => byId.get(id)?.label ?? id),
    resolutions: input.resolutions,
    modes: input.modes ?? {}
  };
  try {
    if (system.composition)
      summary.modes = resolveSystemConfiguration(system.composition, input).configuration.modes ?? {};
    const plan = planCampaignConfiguration(campaign, roomId)!;
    return { ...summary, additions: plan.additions, error: undefined };
  } catch (error) {
    return { ...summary, additions: [] as string[], error: (error as Error).message };
  }
}
