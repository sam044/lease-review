// The monthly cost per person, worked out by True Cost's calculator from
// charges the ledger accepted. No amount here comes from Claude.
import { itemize, monthlyEquivalent, summarize } from "../vendor/true-cost/cost";
import type { Apartment, Fee, Setup } from "../vendor/true-cost/types";
import type { Citation } from "./citations";
import type { Charge, Ledger } from "./ledger";

export interface CostLine {
  name: string;
  monthly: number; // per person
  note: string | null; // how it was worked out
  refundable: boolean;
}

export type Cost =
  | { available: false; reasons: string[] }
  | {
      available: true;
      perPerson: number;
      leaseTotal: number; // per person
      people: number | null; // null when every charge is per person
      months: number;
      term: Citation;
      rent: number;
      lines: CostLine[];
    };

function toFee(charge: Charge, dollars: number): Fee {
  return {
    id: charge.name,
    name: charge.name,
    category: charge.category,
    amount: dollars * (charge.quantity ?? 1),
    frequency: charge.timing,
    basis: charge.basis,
    mandatory: charge.optional ? "no" : "yes",
    counted: charge.quantity !== 0,
    refundable: charge.refund !== null,
    quote: charge.citation.quote,
    source: "ai",
    confidence: "high",
  };
}

const unknownUtilities = { electric: "unknown", water: "unknown", gas: "unknown", internet: "unknown", trash: "unknown" } as const;

export const rents = (ledger: Ledger) => ledger.charges.filter((c) => c.category === "base_rent");

// Why the lease itself allows no total, whatever the renter answers.
export function unsettledCost(ledger: Ledger): string[] {
  const reasons: string[] = [];
  const { term } = ledger;
  if (ledger.needsReview.some((c) => c.category === "base_rent")) reasons.push("The rent needs review.");
  else if (rents(ledger).length === 0) reasons.push("No rent was found in the lease.");
  else if (rents(ledger).length > 1) reasons.push("The lease sets more than one rent, so there is no single monthly rent to use.");
  if (!term) reasons.push("The lease's length wasn't established.");
  else if (!term.settled) reasons.push(`The lease's length needs review. ${term.reason}`);
  return reasons;
}

export function workOutCost(ledger: Ledger): Cost {
  const reasons = unsettledCost(ledger);
  const { term, people } = ledger;
  const shared = ledger.charges.some((c) => c.basis === "per_unit" && c.quantity !== 0);
  if (shared && people === null) reasons.push("It isn't known how many people will share the rent.");
  if (reasons.length || !term?.settled) return { available: false, reasons };

  const setup: Setup = { people: people ?? 1, leaseMonths: term.months };
  const [rent] = rents(ledger);
  // The calculator takes rent as a monthly advertised price.
  const monthlyRent = monthlyEquivalent({ ...toFee(rent, rent.amount.value), basis: "per_person" }, setup);
  const apartment: Apartment = {
    id: "lease",
    name: "Lease",
    advertised: { amount: monthlyRent, basis: rent.basis, quote: rent.citation.quote },
    utilities: unknownUtilities,
    fees: ledger.charges.filter((c) => c !== rent).map((c) => toFee(c, c.amount.value)),
    reviewed: true,
  };
  const summary = summarize(apartment, setup);
  return {
    available: true,
    perPerson: summary.trueMonthly,
    leaseTotal: summary.leaseTotal,
    people: shared ? people : null,
    months: term.months,
    term: term.citation,
    rent: summary.breakdown.rent,
    lines: itemize(apartment, setup).lines.map(({ fee, monthly, note }) => ({
      name: fee.name,
      monthly,
      note,
      refundable: fee.refundable,
    })),
  };
}
