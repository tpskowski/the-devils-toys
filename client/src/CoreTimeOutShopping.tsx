import { useState } from "react";
import {
  coreResalePayout,
  type CoreTimeOutCommand,
  type CoreTimeOutCustomOffer,
  type CoreTimeOutOffer,
  type CoreTimeOutSaleSlot,
  type CoreTimeOutRideSaleRef,
  type CoreTimeOutPersonalRideRef,
  type CoreTimeOutShop,
  type CoreTimeOutShopSettings,
  type CoreTimeOutView
} from "@devils-toys/shared";

type Submit = (command: CoreTimeOutCommand) => Promise<boolean>;
const newSeller = { seller: "", pricing: "standard", usedArmorLost: 0 } as const;
const newOffer = { name: "", kind: "gear", price: 1 } as const;

export function CoreTimeOutSeller({
  shop,
  catalogue,
  sharedRides,
  personalRidesToPrice,
  busy,
  submit
}: {
  shop?: CoreTimeOutShop;
  catalogue: CoreTimeOutOffer[];
  sharedRides: NonNullable<NonNullable<CoreTimeOutView["shopping"]>["sharedRides"]>;
  personalRidesToPrice: NonNullable<NonNullable<CoreTimeOutView["shopping"]>["personalRidesToPrice"]>;
  busy: boolean;
  submit: Submit;
}) {
  const [settings, setSettings] = useState<CoreTimeOutShopSettings>();
  const [offer, setOffer] = useState<Omit<CoreTimeOutCustomOffer, "id">>();
  const [ridePrices, setRidePrices] = useState<Record<number, number>>({});
  const [personalPrices, setPersonalPrices] = useState<Record<string, number>>({});
  return (
    <fieldset>
      <legend>Shopping seller</legend>
      {shop && (
        <p>
          {shop.seller} · {shop.pricing === "black-market" ? "Black Market" : "Standard prices"}
        </p>
      )}
      {!settings && (
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() =>
            setSettings(
              shop
                ? {
                    seller: shop.seller,
                    pricing: shop.pricing,
                    stock: shop.stock,
                    usedArmorLost: shop.usedArmorLost,
                    acceptsResale: shop.acceptsResale
                  }
                : newSeller
            )
          }
        >
          {shop ? "Edit seller" : "Open access to a seller"}
        </button>
      )}
      {settings && (
        <div className="character-sheet-fields">
          <label>
            Seller name{" "}
            <input
              value={settings.seller}
              maxLength={80}
              onChange={(event) => setSettings({ ...settings, seller: event.target.value })}
            />
          </label>
          <label>
            Prices{" "}
            <select
              value={settings.pricing}
              onChange={(event) =>
                setSettings({
                  ...settings,
                  pricing: event.target.value === "black-market" ? "black-market" : "standard"
                })
              }
            >
              <option value="standard">Standard</option>
              <option value="black-market">Black Market</option>
            </select>
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.acceptsResale ?? false}
              onChange={(event) => setSettings({ ...settings, acceptsResale: event.target.checked })}
            />{" "}
            Buys used gear
          </label>
          <label>
            <input
              type="checkbox"
              checked={settings.stock !== undefined}
              onChange={(event) => setSettings({ ...settings, stock: event.target.checked ? [] : undefined })}
            />{" "}
            Limit catalogue stock
          </label>
          {settings.stock !== undefined && (
            <label>
              Available stock
              <select
                multiple
                value={settings.stock}
                onChange={(event) =>
                  setSettings({
                    ...settings,
                    stock: Array.from(event.target.selectedOptions, ({ value }) => value)
                  })
                }
              >
                {catalogue.map(({ id, name, price }) => (
                  <option key={id} value={id}>
                    {name} · {price} Cash
                  </option>
                ))}
              </select>
            </label>
          )}
          {catalogue.some(({ kind }) => kind === "ride") && (
            <label>
              Starting Armor loss for two-bit Rides
              <select
                value={settings.usedArmorLost}
                onChange={(event) => setSettings({ ...settings, usedArmorLost: Number(event.target.value) })}
              >
                {[0, 1, 2].map((loss) => (
                  <option key={loss} value={loss}>
                    {loss}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || !settings.seller.trim()}
            onClick={async () => {
              if (await submit({ type: "set-shop", shop: settings })) setSettings(undefined);
            }}
          >
            Save seller
          </button>
          <button type="button" className="secondary-button" onClick={() => setSettings(undefined)}>
            Cancel seller edit
          </button>
        </div>
      )}
      {shop && (
        <>
          <button
            type="button"
            className="secondary-button"
            disabled={busy}
            onClick={async () => {
              if (await submit({ type: "set-shop", shop: null })) {
                setSettings(undefined);
                setOffer(undefined);
              }
            }}
          >
            Close seller
          </button>
          {shop.acceptsResale && sharedRides.length > 0 && (
            <fieldset>
              <legend>Shared Rides for resale</legend>
              {sharedRides.map(({ id, name, originalPrice }) => {
                const approvedPrice = shop.rideResale?.[id];
                const price = originalPrice ?? ridePrices[id];
                return (
                  <div key={id}>
                    <strong>{name}</strong>
                    {approvedPrice !== undefined ? (
                      <>
                        <span> · Authorized at an original price of {approvedPrice} Cash</span>
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={busy}
                          onClick={() => void submit({ type: "withdraw-ride-sale", id })}
                        >
                          Withdraw {name} sale
                        </button>
                      </>
                    ) : (
                      <>
                        {originalPrice === undefined ? (
                          <label>
                            Original price for {name}
                            <select
                              value={price ?? ""}
                              onChange={(event) => setRidePrices({ ...ridePrices, [id]: Number(event.target.value) })}
                            >
                              <option value="">Choose original price</option>
                              {[1, 2, 3].map((amount) => (
                                <option value={amount} key={amount}>
                                  {amount} Cash
                                </option>
                              ))}
                            </select>
                          </label>
                        ) : (
                          <span> · Purchased for {originalPrice} Cash</span>
                        )}
                        <button
                          type="button"
                          className="secondary-button"
                          disabled={busy || !price}
                          onClick={() =>
                            void submit({
                              type: "authorize-ride-sale",
                              id,
                              originalPrice: originalPrice === undefined ? price : undefined
                            })
                          }
                        >
                          Authorize {name} sale
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </fieldset>
          )}
          {shop.acceptsResale && personalRidesToPrice.length > 0 && (
            <fieldset>
              <legend>Personal Ride prices</legend>
              {personalRidesToPrice.map(({ heroId, name, quote, heroName, price }) => {
                const value = personalPrices[quote] ?? price;
                return (
                  <div key={quote}>
                    <label>
                      Original price for {name} ({heroName})
                      <select
                        value={value ?? ""}
                        onChange={(event) =>
                          setPersonalPrices({ ...personalPrices, [quote]: Number(event.target.value) })
                        }
                      >
                        <option value="">Choose original price</option>
                        {[1, 2, 3].map((amount) => (
                          <option value={amount} key={amount}>
                            {amount} Cash
                          </option>
                        ))}
                      </select>
                    </label>
                    <button
                      type="button"
                      className="secondary-button"
                      disabled={busy || !value || value === price}
                      onClick={() => {
                        if (value)
                          void submit({ type: "price-personal-ride", ride: { heroId, quote }, originalPrice: value });
                      }}
                    >
                      Save price for {name}
                    </button>
                  </div>
                );
              })}
            </fieldset>
          )}
          {shop.custom.length > 0 && (
            <ul aria-label="Custom offers">
              {shop.custom.map(({ id, name, price }) => (
                <li key={id}>
                  {name} · {price} Cash before discounts
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => void submit({ type: "remove-shop-offer", id })}
                  >
                    Remove {name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {offer ? (
            <div className="character-sheet-fields">
              <label>
                Offer name{" "}
                <input
                  value={offer.name}
                  maxLength={100}
                  onChange={(event) => setOffer({ ...offer, name: event.target.value })}
                />
              </label>
              <label>
                Offer type{" "}
                <select
                  value={offer.kind}
                  onChange={(event) =>
                    setOffer({ ...offer, kind: event.target.value === "service" ? "service" : "gear" })
                  }
                >
                  <option value="gear">Gear</option>
                  <option value="service">Service</option>
                </select>
              </label>
              <label>
                Standard price{" "}
                <select
                  value={offer.price}
                  onChange={(event) => setOffer({ ...offer, price: Number(event.target.value) })}
                >
                  {[1, 2, 3].map((price) => (
                    <option key={price} value={price}>
                      {price} Cash
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="secondary-button"
                disabled={busy || !offer.name.trim()}
                onClick={async () => {
                  if (await submit({ type: "add-shop-offer", offer })) setOffer(undefined);
                }}
              >
                Save offer
              </button>
              <button type="button" className="secondary-button" onClick={() => setOffer(undefined)}>
                Cancel offer
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="secondary-button"
              disabled={busy || shop.custom.length >= 20}
              onClick={() => setOffer(newOffer)}
            >
              Add custom offer
            </button>
          )}
        </>
      )}
    </fieldset>
  );
}

export function CoreTimeOutOrder({
  shop,
  shopping,
  busy,
  submit
}: {
  shop?: CoreTimeOutShop;
  shopping?: CoreTimeOutView["shopping"];
  busy: boolean;
  submit: Submit;
}) {
  const [itemId, setItemId] = useState("");
  const [order, setOrder] = useState<string[]>([]);
  const [destination, setDestination] = useState<"inventory" | "storage">("inventory");
  const [sale, setSale] = useState<CoreTimeOutSaleSlot[]>([]);
  const [rideSale, setRideSale] = useState<CoreTimeOutRideSaleRef[]>([]);
  const [personalPurchase, setPersonalPurchase] = useState(false);
  const [personalSale, setPersonalSale] = useState<CoreTimeOutPersonalRideRef>();
  if (!shop) return <p>Shopping opens when the Director confirms access to a seller.</p>;
  const offers = shopping?.offers ?? [];
  const selected = offers.find(({ id }) => id === itemId);
  const items = order.flatMap((id) => {
    const item = offers.find((offer) => offer.id === id);
    return item ? [item] : [];
  });
  const total = items.reduce((sum, { price }) => sum + price, 0);
  const cash = shopping?.cash;
  const resale = shopping?.resale ?? [];
  const sellItems = resale.filter((item) =>
    sale.some(({ list, index, label }) => list === item.list && index === item.index && label === item.label)
  );
  const resaleRides = shopping?.rideResale ?? [];
  const sellRides = resaleRides.filter((ride) =>
    rideSale.some(({ id, revision }) => id === ride.id && revision === ride.revision)
  );
  const personal = shopping?.personalRide;
  const sellPersonal =
    personal &&
    personalSale?.heroId === personal.heroId &&
    personalSale.quote === personal.quote &&
    personal.valueThirds !== undefined
      ? personal
      : undefined;
  const payout = coreResalePayout(
    [...sellItems, ...sellRides].reduce((sum, { valueThirds }) => sum + valueThirds, sellPersonal?.valueThirds ?? 0)
  );
  const ridesInOrder = items.filter(({ kind }) => kind === "ride").length;
  const canBuyPersonal = shopping?.canBuyPersonalRide && ridesInOrder === 1;
  return (
    <div className="character-sheet-fields">
      <p>
        {shop.seller} · {cash === undefined ? "Check the Hero’s Cash track" : `${cash} Cash available`}
      </p>
      <label>
        Seller’s offers{" "}
        <select value={selected?.id ?? ""} onChange={(event) => setItemId(event.target.value)}>
          <option value="">Choose an offer</option>
          {offers.map(({ id, name, price }) => (
            <option key={id} value={id}>
              {name} · {price} Cash
            </option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="secondary-button"
        disabled={busy || !selected || items.length >= 5}
        onClick={() => {
          if (selected) setOrder([...items.map(({ id }) => id), selected.id]);
        }}
      >
        Add to order
      </button>
      {items.length > 0 && (
        <>
          <ul aria-label="Shopping order">
            {items.map(({ id, name, price }, index) => (
              <li key={`${id}:${index}`}>
                {name} · {price} Cash
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => setOrder(items.filter((_, position) => position !== index).map(({ id }) => id))}
                >
                  Remove {name}
                </button>
              </li>
            ))}
          </ul>
          {items.some(({ kind }) => kind === "gear") && (
            <label>
              Put purchased gear in
              <select
                value={destination}
                onChange={(event) => setDestination(event.target.value === "storage" ? "storage" : "inventory")}
              >
                <option value="inventory">Gear</option>
                <option value="storage">Storage</option>
              </select>
            </label>
          )}
          {canBuyPersonal && (
            <label>
              <input
                type="checkbox"
                checked={personalPurchase}
                onChange={(event) => setPersonalPurchase(event.target.checked)}
              />
              Buy as my Hero’s personal Ride
            </label>
          )}
          {ridesInOrder > 0 && !(canBuyPersonal && personalPurchase) && (
            <p>Purchased Rides go into the party’s shared assets.</p>
          )}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || cash === undefined || total > cash}
            onClick={async () => {
              if (
                cash !== undefined &&
                (await submit({
                  type: "buy",
                  itemIds: items.map(({ id }) => id),
                  destination,
                  personalRide: canBuyPersonal && personalPurchase ? true : undefined,
                  expectedCash: cash,
                  expectedTotal: total
                }))
              ) {
                setOrder([]);
                setPersonalPurchase(false);
              }
            }}
          >
            Buy for {total} Cash
          </button>
        </>
      )}
      {shop.acceptsResale && (resale.length > 0 || resaleRides.length > 0 || personal) && (
        <fieldset>
          <legend>Resale</legend>
          {resale.length > 0 && (
            <label>
              Gear to sell
              <select
                multiple
                value={sellItems.map(({ list, index }) => `${list}:${index}`)}
                onChange={(event) => {
                  const selected = new Set(Array.from(event.target.selectedOptions, ({ value }) => value));
                  setSale(resale.filter(({ list, index }) => selected.has(`${list}:${index}`)));
                }}
              >
                {resale.map(({ list, index, label }) => (
                  <option key={`${list}:${index}`} value={`${list}:${index}`}>
                    {list === "inventory" ? "Gear" : "Storage"} {index + 1} · {label}
                  </option>
                ))}
              </select>
            </label>
          )}
          {resaleRides.length > 0 && (
            <label>
              Shared Rides to sell
              <select
                multiple
                value={sellRides.map(({ id }) => String(id))}
                onChange={(event) => {
                  const selected = new Set(Array.from(event.target.selectedOptions, ({ value }) => Number(value)));
                  setRideSale(resaleRides.filter(({ id }) => selected.has(id)));
                }}
              >
                {resaleRides.map(({ id, name }) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {personal &&
            (personal.valueThirds === undefined ? (
              <p>{personal.name} needs an original price from the Director.</p>
            ) : (
              <label>
                <input
                  type="checkbox"
                  checked={Boolean(sellPersonal)}
                  onChange={(event) =>
                    setPersonalSale(
                      event.target.checked ? { heroId: personal.heroId, quote: personal.quote } : undefined
                    )
                  }
                />
                Sell personal Ride · {personal.name}
              </label>
            ))}
          <p>Resale pays one third of the lot’s original price, rounded down to whole Cash.</p>
          {(sellItems.length > 0 || sellRides.length > 0 || sellPersonal) && payout === 0 && (
            <p>Add to the lot to reach a payout of 1 Cash.</p>
          )}
          {cash !== undefined && cash + payout > 5 && <p>Choose a smaller lot to stay within 5 Cash.</p>}
          <button
            type="button"
            className="secondary-button"
            disabled={busy || cash === undefined || payout < 1 || cash + payout > 5}
            onClick={async () => {
              if (
                cash !== undefined &&
                (await submit({
                  type: "sell",
                  slots: sellItems.map(({ list, index, label }) => ({ list, index, label })),
                  rides: sellRides.length ? sellRides.map(({ id, revision }) => ({ id, revision })) : undefined,
                  personalRide: sellPersonal ? { heroId: sellPersonal.heroId, quote: sellPersonal.quote } : undefined,
                  expectedCash: cash,
                  expectedPayout: payout
                }))
              ) {
                setSale([]);
                setRideSale([]);
                setPersonalSale(undefined);
              }
            }}
          >
            Sell for {payout} Cash
          </button>
        </fieldset>
      )}
    </div>
  );
}
