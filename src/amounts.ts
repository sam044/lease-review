// Amounts as a lease writes them, and what they come to in dollars.
import type { Charge, Ledger } from "./ledger";
import { dollars } from "./text";

export type AmountType = "dollars" | "percent_of_rent" | "percent_of_balance" | "months_of_rent";
export interface Amount {
  type: AmountType;
  value: number;
}

// The lease's one rent, or null when it needs review or there are several.
export function settledRent(ledger: Ledger): Charge | null {
  if (ledger.needsReview.some((c) => c.category === "base_rent")) return null;
  const rents = ledger.scheduled.filter((c) => c.category === "base_rent");
  return rents.length === 1 ? rents[0] : null;
}

// Null when an amount that depends on the rent can't be worked out. A share of
// the balance owed is given for one month's unpaid rent.
export function inDollars({ amount }: Charge, ledger: Ledger): number | null {
  if (amount.type === "dollars") return amount.value;
  const rent = settledRent(ledger);
  if (rent?.timing !== "monthly") return null;
  const cents = Math.round(rent.amount.value * (amount.type === "months_of_rent" ? amount.value * 100 : amount.value));
  return cents / 100;
}

export function describeAmount({ type, value }: Amount, worth: number | null): string {
  const also = (note = "") => (worth === null ? "" : ` (${dollars(worth)}${note})`);
  switch (type) {
    case "dollars":
      return dollars(value);
    case "percent_of_rent":
      return `${value}% of the monthly rent${also()}`;
    case "percent_of_balance":
      return `${value}% of the balance owed${also(" if a full month's rent is owed")}`;
    case "months_of_rent":
      return `${value} ${value === 1 ? "month's" : "months'"} rent${also()}`;
  }
}
