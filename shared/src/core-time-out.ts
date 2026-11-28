export const CORE_TIME_OUT_ACTIONS = ["investigate", "heal", "fix", "shop", "work"] as const;
export type CoreTimeOutAction = (typeof CORE_TIME_OUT_ACTIONS)[number];

export const CORE_TIME_OUT_LABELS: Record<CoreTimeOutAction, string> = {
  investigate: "Investigating",
  heal: "Healing",
  fix: "Fixing",
  shop: "Shopping",
  work: "Working"
};

export interface CoreTimeOutHero {
  id: number;
  name: string;
  actions: { kind: CoreTimeOutAction; detail?: string }[];
  remaining: number;
  extend: boolean;
  contactArrivals?: string[];
}

export interface CoreTimeOut {
  id: string;
  revision: number;
  shot: string;
  showdown: boolean;
  allowance: number;
  heroes: CoreTimeOutHero[];
  shop?: CoreTimeOutShop;
  confidences?: CoreTimeOutConfidence[];
  repairs?: CoreObjectRepair[];
}

export interface CoreObjectRepair {
  id: string;
  name: string;
  difficulty?: CoreDifficulty;
  repairedBy?: string;
}

export interface CoreTimeOutConfidence {
  id: string;
  speakerId: number;
  listenerId: number;
  condition: string;
  label: string;
}

export interface CoreHeroHealingTarget {
  id: number;
  name: string;
  condition: string;
  label: string;
  attribute: "focus" | "smooth";
  difficulty: CoreDifficulty;
  modifier: number;
}

export interface CoreHeroHealingOption {
  sceneId: string;
  targets: CoreHeroHealingTarget[];
}

export interface CoreTimeOutShopSettings {
  seller: string;
  pricing: "standard" | "black-market";
  stock?: string[];
  usedArmorLost: number;
  acceptsResale?: boolean;
}

export interface CoreTimeOutCustomOffer {
  id: string;
  name: string;
  kind: "gear" | "service";
  price: number;
}

export interface CoreTimeOutShop extends CoreTimeOutShopSettings {
  custom: CoreTimeOutCustomOffer[];
  rideResale?: Record<number, number>;
  personalRidePrices?: Record<number, { quote: string; price: number }>;
}

export interface CoreTimeOutOffer {
  id: string;
  name: string;
  price: number;
  kind: "gear" | "service" | "ride";
}

export type CoreGearList = "inventory" | "storage";

export interface CoreTimeOutSaleSlot {
  list: CoreGearList;
  index: number;
  label: string;
}

export interface CoreTimeOutSaleItem extends CoreTimeOutSaleSlot {
  valueThirds: number;
}

export interface CoreTimeOutRideSaleRef {
  id: number;
  revision: number;
}

export interface CoreTimeOutSaleRide extends CoreTimeOutRideSaleRef {
  name: string;
  valueThirds: number;
}

export interface CoreTimeOutPersonalRideRef {
  heroId: number;
  quote: string;
}

export interface CoreTimeOutPersonalRide extends CoreTimeOutPersonalRideRef {
  name: string;
}

export const CORE_GEAR_PURCHASE_PRICES = "core.purchase-prices";

export function coreResalePayout(valueThirds: number) {
  return Math.floor(valueThirds / 9);
}

export interface CoreTimeOutView {
  scene: CoreTimeOut | null;
  yourHeroId?: number;
  healing: { id: number; name: string; conditions: { key: string; label: string }[] }[];
  heat?: number;
  heatEnabled?: boolean;
  heatLocked?: boolean;
  hasSupportingTreatment?: boolean;
  hasRideRepair?: boolean;
  hasObjectRepairRoll?: boolean;
  hasHeroHealingRoll?: boolean;
  confide?: { key: string; label: string }[];
  shopping?: {
    cash?: number;
    offers: CoreTimeOutOffer[];
    catalogue?: CoreTimeOutOffer[];
    resale?: CoreTimeOutSaleItem[];
    rideResale?: CoreTimeOutSaleRide[];
    sharedRides?: { id: number; name: string; originalPrice?: number }[];
    canBuyPersonalRide?: boolean;
    personalRide?: CoreTimeOutPersonalRide & { valueThirds?: number };
    personalRidesToPrice?: (CoreTimeOutPersonalRide & { heroName: string; price?: number })[];
  };
}

export interface CoreRideRepairTarget {
  kind: "shared" | "personal";
  id: number;
  name: string;
  armorLost: number;
}

export type CoreRepairTarget =
  CoreRideRepairTarget | { kind: "object"; id: string; name: string; difficulty: CoreDifficulty };

export interface CoreRepairOption {
  sceneId: string;
  targets: CoreRepairTarget[];
}

export type CoreTimeOutCommand =
  | { type: "start"; showdown: boolean; newDay?: boolean }
  | { type: "record"; kind: Exclude<CoreTimeOutAction, "heal">; detail?: string }
  | { type: "heal"; targetId: number; condition: string }
  | { type: "add-repair"; name: string; difficulty?: CoreDifficulty }
  | { type: "remove-repair"; id: string }
  | { type: "fix-object"; id: string }
  | { type: "new-recovery-day" }
  | { type: "ask-to-confide"; listenerId: number; condition: string }
  | { type: "answer-confide"; id: string; accept: boolean }
  | { type: "set-shop"; shop: CoreTimeOutShopSettings | null }
  | { type: "add-shop-offer"; offer: Omit<CoreTimeOutCustomOffer, "id"> }
  | { type: "remove-shop-offer"; id: string }
  | { type: "authorize-ride-sale"; id: number; originalPrice?: number }
  | { type: "withdraw-ride-sale"; id: number }
  | { type: "price-personal-ride"; ride: CoreTimeOutPersonalRideRef; originalPrice: number }
  | {
      type: "buy";
      itemIds: string[];
      destination: CoreGearList;
      personalRide?: boolean;
      expectedCash: number;
      expectedTotal: number;
    }
  | {
      type: "sell";
      slots: CoreTimeOutSaleSlot[];
      rides?: CoreTimeOutRideSaleRef[];
      personalRide?: CoreTimeOutPersonalRideRef;
      expectedCash: number;
      expectedPayout: number;
    }
  | { type: "pass" | "extend" | "end" }
  | { type: "vote"; agree: boolean };
import type { CoreDifficulty } from "./core-difficulty.js";
