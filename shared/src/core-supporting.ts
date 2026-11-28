export const CORE_SUPPORT_ATTRIBUTES = ["brawn", "nerves", "smooth", "focus", "crime"] as const;
export type CoreSupportAttribute = (typeof CORE_SUPPORT_ATTRIBUTES)[number];

export interface CoreSupportingCharacter {
  id: string;
  name: string;
  help: string;
  flaw?: string;
  introduced: boolean;
  flawRevealed?: boolean;
  withParty: boolean;
  grit: number;
  fate: "active" | "awaiting-rescue" | "left-for-dead";
  attributes?: Record<CoreSupportAttribute, number>;
}

export interface CoreSupportingView {
  characters: CoreSupportingCharacter[];
  revision: number;
  rescueSpotlight?: number;
  canSacrifice: boolean;
}

export type CoreSupportingRollSource = Pick<CoreSupportingCharacter, "id" | "name" | "introduced"> & {
  attributes: Record<CoreSupportAttribute, number>;
};

export interface CoreTreatmentOption {
  sceneId: string;
  targets: { id: string; name: string; grit: number }[];
}
