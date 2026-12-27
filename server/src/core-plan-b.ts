import { randomUUID } from "node:crypto";
import { z } from "zod";
import { CORE_PLAN_B_OPTIONS, type CorePlanBOption, type CorePlanBView } from "@devils-toys/shared";
import { readCoreMission, writeCoreMission } from "./core-heat.js";
import { readCoreParty } from "./core-party.js";
import { all, db } from "./db.js";

export const CORE_PLAN_B_STATE = "$director.core.plan-b";
const option = z.enum(CORE_PLAN_B_OPTIONS);
const identity = z.string().uuid();
const description = z.string().trim().min(1).max(280);
const revision = z.number().int().nonnegative();
const use = z.object({
  option,
  description,
  shot: z.string(),
  heroIdentity: identity.optional(),
  beneficiary: z.string().optional()
});
const proposalSchema = z.object({
  option,
  description,
  shotKey: z.string(),
  owner: identity,
  voters: z.array(identity),
  agreed: z.array(identity)
});
export const savedCampaign = z.object({
  key: z.string(),
  legacy: z.array(option),
  uses: z.array(use).max(3),
  proposal: proposalSchema.optional()
});
type Campaign = z.infer<typeof savedCampaign>;

export const planBInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("propose"), option, description, revision }).strict(),
  z.object({ type: z.literal("solo"), option, description, revision }).strict(),
  z.object({ type: z.literal("vote"), agree: z.boolean(), revision }).strict(),
  z.object({ type: z.literal("cancel"), revision }).strict()
]);

export class PlanBError extends Error {
  constructor(
    message: string,
    readonly status = 409
  ) {
    super(message);
  }
}

function groupLabel(group: Record<string, unknown>, key: string) {
  return typeof group[key] === "string" ? group[key].trim() : "";
}

function hasReplacement(group: Record<string, unknown>) {
  return CORE_PLAN_B_OPTIONS.some((key) => {
    const selected = group[`planB.${key}`];
    return selected !== undefined && selected !== "" && selected !== key;
  });
}

function stateFor(group: Record<string, unknown>) {
  const parsed = z.array(savedCampaign).safeParse(group[CORE_PLAN_B_STATE]);
  const ledger = parsed.success ? parsed.data : [];
  const mission = groupLabel(group, "mission");
  const shot = groupLabel(group, "shot");
  const key = mission.toLowerCase();
  const campaign: Campaign = ledger.find((entry) => entry.key === key) ?? {
    key,
    legacy: ledger.length ? [] : CORE_PLAN_B_OPTIONS.filter((entry) => group[entry] === true),
    uses: []
  };
  const shotKey = shot.toLowerCase();
  const spent = [...new Set([...campaign.legacy, ...campaign.uses.map(({ option }) => option)])];
  const shotSpent = campaign.uses.some(({ shot }) => shot.toLowerCase() === shotKey);
  return { campaign, ledger, mission, shot, shotKey, spent, shotSpent, replaced: hasReplacement(group) };
}

export function syncCorePlanBFlags(group: Record<string, unknown>) {
  if (!(CORE_PLAN_B_STATE in group)) return;
  const { spent, replaced } = stateFor(group);
  if (!replaced) for (const option of CORE_PLAN_B_OPTIONS) group[option] = spent.includes(option);
}

function participants(roomId: number, system: string, accountId: number, campaign: Campaign, shotKey: string) {
  const keys = new Map(
    all<{ character_id: number; identity: string }>(
      `SELECT p.character_id, p.identity FROM core_plan_b_heroes p JOIN memberships m
     ON m.active_character_id = p.character_id WHERE m.room_id = ?`,
      roomId
    ).map(({ character_id, identity }) => [character_id, identity])
  );
  const roster = readCoreParty(roomId, system).map(({ row }) => ({ ...row, identity: keys.get(row.id) }));
  const actor = roster.find(({ owner_account_id }) => owner_account_id === accountId);
  const forbidden = new Set(campaign.uses.map(({ heroIdentity }) => heroIdentity).filter((id) => id !== undefined));
  const voters = roster.filter(({ identity }) => !identity || !forbidden.has(identity));
  const saved = campaign.proposal;
  const proposal =
    saved?.shotKey === shotKey &&
    saved.voters.length === voters.length &&
    voters.every(({ identity }) => identity && saved.voters.includes(identity))
      ? saved
      : undefined;
  return { actor, lockedOut: Boolean(actor?.identity && forbidden.has(actor.identity)), voters, proposal };
}

function planBHeroIdentity(hero: { id: number; identity?: string }) {
  if (hero.identity) return hero.identity;
  const identity = randomUUID();
  db.prepare("INSERT INTO core_plan_b_heroes (character_id, identity) VALUES (?, ?)").run(hero.id, identity);
  return identity;
}

export function corePlanBView(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean,
  group: Record<string, unknown>
): CorePlanBView {
  const { mission, shot, shotKey, campaign, ledger, spent, shotSpent, replaced } = stateFor(group);
  const { actor, lockedOut, voters, proposal } =
    mission && shot && !replaced
      ? participants(roomId, system, accountId, campaign, shotKey)
      : { actor: undefined, lockedOut: false, voters: [], proposal: undefined };
  return {
    mission,
    shot,
    spent,
    shotSpent,
    replaced,
    managed: ledger.length > 0,
    heroName: actor?.name,
    lockedOut,
    history: campaign.uses.map(({ option, shot, description, beneficiary }) => ({
      option,
      shot,
      description,
      beneficiary
    })),
    proposal: proposal && {
      option: proposal.option,
      description: proposal.description,
      voters: voters.map(({ identity, name }) => ({
        name,
        agreed: Boolean(identity && proposal.agreed.includes(identity))
      })),
      yourVote: Boolean(actor?.identity && proposal.agreed.includes(actor.identity)),
      canCancel: director || actor?.identity === proposal.owner
    }
  };
}

export function applyCorePlanB(
  roomId: number,
  system: string,
  accountId: number,
  director: boolean,
  input: z.infer<typeof planBInput>
) {
  const { group, revision } = readCoreMission(roomId);
  if (input.revision !== revision) throw new PlanBError("The group changed. Review Plan B and try again.");
  const { mission, shot, shotKey, campaign, ledger, spent, shotSpent, replaced } = stateFor(group);
  if (!mission || !shot) throw new PlanBError("Name the Mission and Current Shot before activating a Plan B.");
  if (replaced) throw new PlanBError("Use the table’s rules for the selected replacement Plan Bs.");
  if (shotSpent) throw new PlanBError("This Shot already used a Plan B.");
  const { actor, lockedOut, voters, proposal } = participants(roomId, system, accountId, campaign, shotKey);
  let activated: z.infer<typeof use> | undefined;
  if (input.type === "cancel") {
    if (!proposal) throw new PlanBError("This Plan B proposal is no longer available.");
    if (!director && actor?.identity !== proposal.owner)
      throw new PlanBError("Only the proposer or Director can withdraw it.", 403);
    campaign.proposal = undefined;
  } else {
    if (!actor || lockedOut)
      throw new PlanBError("An eligible active Hero is required to activate or agree to a Plan B.", 403);
    if (input.type === "vote") {
      if (!proposal || !actor.identity || spent.includes(proposal.option))
        throw new PlanBError("This Plan B proposal is no longer available.");
      const agreed = proposal.agreed.filter((id) => id !== actor.identity);
      if (input.agree) agreed.push(actor.identity);
      proposal.agreed = agreed;
      campaign.proposal = proposal;
    } else {
      if (spent.includes(input.option)) throw new PlanBError("This Plan B has already been spent in this campaign.");
      if (input.type === "solo") {
        activated = {
          option: input.option,
          shot,
          description: input.description,
          heroIdentity: planBHeroIdentity(actor),
          beneficiary: actor.name
        };
      } else {
        if (proposal) throw new PlanBError("Finish or withdraw the current proposal before making another.");
        const owner = planBHeroIdentity(actor);
        const voterKeys = voters.map((hero) => (hero.id === actor.id ? owner : planBHeroIdentity(hero)));
        campaign.proposal = {
          option: input.option,
          description: input.description,
          shotKey,
          owner,
          voters: voterKeys,
          agreed: [owner]
        };
      }
    }
    const current = campaign.proposal;
    if (!activated && current && current.voters.every((id) => current.agreed.includes(id)))
      activated = { option: current.option, shot, description: current.description };
    if (activated) {
      campaign.uses.push(activated);
      campaign.proposal = undefined;
    }
  }
  group[CORE_PLAN_B_STATE] = [...ledger.filter(({ key }) => key !== campaign.key), campaign];
  syncCorePlanBFlags(group);
  writeCoreMission(roomId, group);
  return { group, activated };
}
