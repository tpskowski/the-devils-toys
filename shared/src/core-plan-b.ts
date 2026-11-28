export const CORE_PLAN_B_OPTIONS = ["backup", "bullet", "bluff"] as const;
export type CorePlanBOption = (typeof CORE_PLAN_B_OPTIONS)[number];
export const CORE_PLAN_B_LABELS: Record<CorePlanBOption, string> = {
  backup: "Backup",
  bullet: "Bullet",
  bluff: "Bluff"
};

export interface CorePlanBUse {
  option: CorePlanBOption;
  shot: string;
  beneficiary?: string;
  description: string;
}

export interface CorePlanBView {
  mission: string;
  shot: string;
  replaced: boolean;
  managed: boolean;
  shotSpent: boolean;
  spent: CorePlanBOption[];
  history: CorePlanBUse[];
  heroName?: string;
  lockedOut: boolean;
  proposal?: {
    option: CorePlanBOption;
    description: string;
    voters: { name: string; agreed: boolean }[];
    yourVote: boolean;
    canCancel: boolean;
  };
}

export type CorePlanBCommand =
  | { type: "propose" | "solo"; option: CorePlanBOption; description: string }
  | { type: "vote"; agree: boolean }
  | { type: "cancel" };
