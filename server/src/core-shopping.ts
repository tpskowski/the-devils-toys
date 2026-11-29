import { createHash } from "node:crypto";
import {
  coreResalePayout,
  GROUP_ASSET_PROFILE_KEY,
  groupAssetDefinitions,
  startingGroupAssetSheet,
  type CoreGearList,
  type CoreTimeOutOffer,
  type CoreTimeOutSaleItem,
  type CoreTimeOutPersonalRideRef,
  type CoreTimeOutRideSaleRef,
  type CoreTimeOutSaleSlot,
  type CoreTimeOutShop,
  type SlotWeaponDetail
} from "@devils-toys/shared";
import { characterItemsFor } from "./character-items.js";
import { coreGearPrices, coreGearSlots, removeCoreGear, stowCoreGear } from "./core-gear.js";
import { writeCoreHero, type CorePartyHero } from "./core-party.js";
import { db } from "./db.js";
import { nextSortOrder } from "./group-rows.js";
import { systemForRoom } from "./system-composition.js";
import { coreAvailableSharedRides, readCoreRideArmor } from "./core-chase.js";

const ridePurchasePriceKey = "core.ride-purchase-price";
const personalRidePriceKey = "ride.purchase-price";

function initialRidePrice(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 3 ? value : undefined;
}

function personalRideFields(hero: CorePartyHero) {
  return hero.fields.filter(({ key }) => key.startsWith("ride.")).map(({ key }) => key);
}

function hasPersonalRide(hero: CorePartyHero) {
  return personalRideFields(hero).some((key) => {
    const value = hero.sheet[key];
    return (
      value === true ||
      (typeof value === "string" && value.trim() !== "") ||
      (typeof value === "number" && (key === "ride.speed" || value > 0))
    );
  });
}

export function canBuyPersonalRide(hero: CorePartyHero) {
  const keys = personalRideFields(hero);
  return keys.includes("ride.name") && keys.includes("ride.speed") && !hasPersonalRide(hero);
}

export function corePersonalRide(hero: CorePartyHero, shop: CoreTimeOutShop) {
  if (!hasPersonalRide(hero) || !readCoreRideArmor(hero.sheet, "ride.")) return;
  const name =
    typeof hero.sheet["ride.name"] === "string" && hero.sheet["ride.name"].trim()
      ? hero.sheet["ride.name"].trim()
      : `${hero.row.name}’s Ride`;
  const originalPrice = initialRidePrice(hero.sheet[personalRidePriceKey]);
  const recorded = personalRideFields(hero).map((key) => [key, hero.sheet[key]]);
  const quote = createHash("sha256")
    .update(JSON.stringify([hero.row.id, recorded, originalPrice]))
    .digest("hex");
  const priced = shop.personalRidePrices?.[hero.row.id];
  const price = originalPrice ?? (priced?.quote === quote ? initialRidePrice(priced.price) : undefined);
  return {
    heroId: hero.row.id,
    name,
    quote,
    originalPrice,
    ...(price === undefined ? {} : { valueThirds: price * 3 })
  };
}

export function coreResaleRides(roomId: number) {
  return coreAvailableSharedRides(roomId).map(({ row, sheet }) => ({
    row,
    id: row.id,
    name: row.name || "Shared Ride",
    originalPrice: initialRidePrice(sheet[ridePurchasePriceKey])
  }));
}

export function authorizedCoreResaleRides(roomId: number, shop: CoreTimeOutShop) {
  if (!shop.acceptsResale || !shop.rideResale) return [];
  return coreResaleRides(roomId).flatMap(({ row, id, name, originalPrice }) => {
    const authorizedPrice = initialRidePrice(shop.rideResale?.[id]);
    return authorizedPrice === undefined
      ? []
      : [{ row, id, name, revision: row.revision, valueThirds: (originalPrice ?? authorizedPrice) * 3 }];
  });
}

type Offer = CoreTimeOutOffer & {
  label?: string;
  copies?: number;
  weapon?: SlotWeaponDetail;
  ride?: { type: "bike" | "car" | "nautical"; used: boolean };
};
function sharedRideDefinition(roomId: number) {
  return groupAssetDefinitions(systemForRoom(roomId).groupPage).find(({ kind }) => kind === "ride");
}

export function coreShoppingCatalogue(system: string, roomId: number): Offer[] {
  const { inventory = [] } = characterItemsFor(system, roomId);
  const items = inventory.flatMap((item): Offer[] => {
    const price = /^([123])\s*\$$/.exec(item.cost.trim());
    if (!price || !item.id.startsWith(`${system}/core/gear/`)) return [];
    return [
      {
        id: item.id,
        name: item.name,
        kind: "gear",
        price: Number(price[1]),
        label: item.label,
        weapon: item.weapon ? { weapon: true, damage: item.damage, traits: item.traits, range: item.range } : undefined
      }
    ];
  });
  const pistol = inventory.find(({ id, weapon }) => id === `${system}/core/gear/pistol` && weapon);
  if (pistol) {
    const traits = [...new Set([...(pistol.traits ?? []), "Jam"])];
    items.push({
      id: "two-bit:pistols",
      name: "Two-bit pistols (3)",
      kind: "gear",
      price: 1,
      copies: 3,
      label: `Two-bit pistol (${[pistol.spec, "Jam"].filter(Boolean).join(", ")})`,
      weapon: { weapon: true, traits, range: pistol.range, damage: pistol.damage }
    });
  }
  const definition = sharedRideDefinition(roomId);
  if (!definition || (definition.profiles?.length && !definition.profiles.some(({ id }) => id === "core")))
    return items;
  const rides = [
    { type: "bike", name: "Motorbike" },
    { type: "car", name: "Car" },
    { type: "nautical", name: "Boat" }
  ] as const;
  return [
    ...items,
    ...rides.flatMap(({ type, name }) =>
      [false, true].map((used): Offer => ({
        id: `ride:${type}:${used ? "used" : "common"}`,
        name: used ? `Two-bit ${name.toLowerCase()}` : name,
        kind: "ride",
        price: used ? 1 : 3,
        ride: { type, used }
      }))
    )
  ];
}

export function coreShoppingOffers(catalogue: Offer[], shop: CoreTimeOutShop) {
  const stock = shop.stock === undefined ? undefined : new Set(shop.stock);
  return [...catalogue.filter(({ id }) => !stock || stock.has(id)), ...shop.custom].map((offer): Offer => ({
    ...offer,
    price: shop.pricing === "black-market" ? Math.max(1, offer.price - 1) : offer.price
  }));
}

export function coreShoppingCash(hero: CorePartyHero) {
  const cashMeter = hero.fields.find(({ key, meter }) => key === "cash" && meter?.max === 5);
  const cash = hero.sheet.cash ?? cashMeter?.defaultValue;
  if (cashMeter && typeof cash === "number" && Number.isInteger(cash) && cash >= 0 && cash <= 5) return cash;
}

export class ShoppingError extends Error {}

function checkedBalance(hero: CorePartyHero, expectedCash: number) {
  const cash = coreShoppingCash(hero);
  if (cash === undefined || cash !== expectedCash) throw new ShoppingError("Cash changed. Review the Hero’s balance.");
  return cash;
}

export function coreShoppingResale(
  hero: CorePartyHero,
  catalogue: Offer[],
  shop: CoreTimeOutShop
): CoreTimeOutSaleItem[] {
  if (!shop.acceptsResale) return [];
  const prices = coreGearPrices(hero.sheet);
  const offers: Offer[] = [...catalogue, ...shop.custom];
  const gear = offers.filter(({ kind }) => kind === "gear");
  return (["inventory", "storage"] as const).flatMap((list) => {
    const size = hero.definition.lists.find(({ key }) => key === list)?.slots.length ?? 0;
    return coreGearSlots(hero.sheet, list)
      .slice(0, size)
      .flatMap((label, index): CoreTimeOutSaleItem[] => {
        if (typeof label !== "string" || !label.trim()) return [];
        const paid = prices[list]?.[index];
        if (
          paid?.label === label &&
          Number.isInteger(paid.valueThirds) &&
          paid.valueThirds >= 1 &&
          paid.valueThirds <= 9
        )
          return [{ list, index, label, valueThirds: paid.valueThirds }];
        const match =
          gear.find((offer) => offer.label === label) ??
          gear.find(({ name }) => name.toLowerCase() === label.trim().toLowerCase());
        return match ? [{ list, index, label, valueThirds: (match.price * 3) / (match.copies ?? 1) }] : [];
      });
  });
}

export function sellCoreShoppingOrder(
  roomId: number,
  system: string,
  hero: CorePartyHero,
  shop: CoreTimeOutShop,
  order: {
    slots: CoreTimeOutSaleSlot[];
    rides?: CoreTimeOutRideSaleRef[];
    personalRide?: CoreTimeOutPersonalRideRef;
    expectedCash: number;
    expectedPayout: number;
  }
) {
  if (!shop.acceptsResale) throw new ShoppingError("This seller is not buying gear.");
  const cash = checkedBalance(hero, order.expectedCash);
  const available = coreShoppingResale(hero, coreShoppingCatalogue(system, roomId), shop);
  const seen = new Set<string>();
  const items = order.slots.map(({ list, index, label }) => {
    const key = `${list}:${index}`;
    const item = available.find((item) => item.list === list && item.index === index && item.label === label);
    if (!item || seen.has(key)) throw new ShoppingError("Review the gear slots in this sale.");
    seen.add(key);
    return item;
  });
  const ridesAvailable = order.rides?.length ? authorizedCoreResaleRides(roomId, shop) : [];
  const rideIds = new Set<number>();
  const rides = (order.rides ?? []).map(({ id, revision }) => {
    const ride = ridesAvailable.find((candidate) => candidate.id === id && candidate.revision === revision);
    if (!ride || rideIds.has(id)) throw new ShoppingError("Review the shared Rides authorized for this sale.");
    rideIds.add(id);
    return ride;
  });
  const personal = order.personalRide ? corePersonalRide(hero, shop) : undefined;
  if (
    order.personalRide &&
    (!personal ||
      personal.heroId !== order.personalRide.heroId ||
      personal.quote !== order.personalRide.quote ||
      personal.valueThirds === undefined)
  )
    throw new ShoppingError("Review the Hero’s personal Ride and its original price.");
  const payout = coreResalePayout(
    [...items, ...rides].reduce((sum, { valueThirds }) => sum + valueThirds, personal?.valueThirds ?? 0)
  );
  if (payout !== order.expectedPayout) throw new ShoppingError("The resale price changed. Review the current payout.");
  if (cash + payout > 5) throw new ShoppingError("This sale would exceed the Hero’s Cash limit.");
  for (const { list, index } of items) removeCoreGear(hero.sheet, list, index);
  for (const { id, revision } of rides) {
    if (
      !db.prepare("DELETE FROM group_assets WHERE id = ? AND room_id = ? AND revision = ?").run(id, roomId, revision)
        .changes
    )
      throw new ShoppingError("A shared Ride changed before the sale.");
    delete shop.rideResale![id];
  }
  if (personal) {
    for (const key of personalRideFields(hero)) delete hero.sheet[key];
    delete hero.sheet[personalRidePriceKey];
    if (shop.personalRidePrices) delete shop.personalRidePrices[hero.row.id];
  }
  hero.sheet.cash = cash + payout;
  writeCoreHero(hero);
  return {
    detail: `${shop.seller} · Sold ${[...items.map(({ label }) => label), ...rides.map(({ name }) => name), ...(personal ? [personal.name] : [])].join(", ")} · Gained ${payout} Cash`,
    portraits: rides.flatMap(({ row }) => (row.portrait_stored_name ? [row.portrait_stored_name] : []))
  };
}

export function buyCoreShoppingOrder(
  roomId: number,
  system: string,
  hero: CorePartyHero,
  shop: CoreTimeOutShop,
  order: {
    itemIds: string[];
    destination: CoreGearList;
    personalRide?: boolean;
    expectedCash: number;
    expectedTotal: number;
  }
) {
  const balance = checkedBalance(hero, order.expectedCash);
  const available = coreShoppingOffers(coreShoppingCatalogue(system, roomId), shop);
  const offers = order.itemIds.map((id) => {
    const offer = available.find((entry) => entry.id === id);
    if (!offer) throw new ShoppingError("An item in the order is no longer on offer.");
    return offer;
  });
  const total = offers.reduce((sum, offer) => sum + offer.price, 0);
  if (total !== order.expectedTotal) throw new ShoppingError("The order price changed. Review its current total.");
  if (total > balance) throw new ShoppingError("This order costs more Cash than the Hero has.");
  if (order.personalRide && (offers.filter(({ ride }) => ride).length !== 1 || !canBuyPersonalRide(hero)))
    throw new ShoppingError("Choose one Ride and an empty personal Ride sheet.");

  const gear = offers.flatMap((offer) =>
    offer.kind === "gear"
      ? Array.from({ length: offer.copies ?? 1 }, () => ({
          label: offer.label ?? offer.name,
          valueThirds: (offer.price * 3) / (offer.copies ?? 1),
          weapon: offer.weapon
        }))
      : []
  );
  try {
    stowCoreGear(hero.definition, hero.sheet, order.destination, gear);
  } catch (error) {
    throw new ShoppingError((error as Error).message);
  }
  for (const offer of offers) {
    if (!offer.ride) continue;
    if (order.personalRide) {
      Object.assign(hero.sheet, {
        "ride.name": offer.name,
        [`ride.type.${offer.ride.type}`]: true,
        "ride.speed": offer.ride.used ? 0 : 1,
        "ride.armor-capacity": 3,
        "ride.armor-lost": offer.ride.used ? shop.usedArmorLost : 0,
        [personalRidePriceKey]: offer.price
      });
      continue;
    }
    const definition = sharedRideDefinition(roomId);
    if (!definition) throw new ShoppingError("This room no longer has a shared Ride sheet.");
    const sheet = startingGroupAssetSheet(definition, {
      ...(definition.profiles?.length ? { [GROUP_ASSET_PROFILE_KEY]: "core" } : {}),
      [`type.${offer.ride.type}`]: true,
      speed: offer.ride.used ? 0 : 1,
      [ridePurchasePriceKey]: offer.price,
      "armor-capacity": 3,
      "armor-lost": offer.ride.used ? shop.usedArmorLost : 0
    });
    db.prepare(
      "INSERT INTO group_assets (room_id, kind, name, sort_order, sheet_json) VALUES (?, 'ride', ?, ?, ?)"
    ).run(roomId, offer.name, nextSortOrder("group_assets", roomId), JSON.stringify(sheet));
  }
  hero.sheet.cash = balance - total;
  writeCoreHero(hero);
  return `${shop.seller} · ${offers.map(({ name }) => name).join(", ")} · ${total} Cash`;
}
