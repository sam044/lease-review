// The monthly cost per person, worked out by True Cost's calculator from
// charges the ledger accepted. No amount here comes from Claude.
import { itemize, monthlyEquivalent, summarize } from "../vendor/true-cost/cost";
import type { Apartment, Fee, FeeCategory, Frequency, Setup } from "../vendor/true-cost/types";
import { inDollars, settledRent } from "./amounts";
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

// Only scheduled charges get here, and the ledger holds those to the
// categories and timings the calculator knows.
function toFee(charge: Charge, dollars: number): Fee {
  return {
    id: charge.name,
    name: charge.name,
    category: charge.category as FeeCategory,
    amount: dollars * (charge.quantity ?? 1),
    frequency: charge.timing as Frequency,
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

// Why the lease itself allows no total, whatever the renter answers.
export function unsettledCost(ledger: Ledger): string[] {
  const reasons: string[] = [];
  const { term } = ledger;
  const rents = ledger.scheduled.filter((c) => c.category === "base_rent");
  if (ledger.needsReview.some((c) => c.category === "base_rent")) reasons.push("The rent needs review.");
  else if (rents.length === 0) reasons.push("No rent was found in the lease.");
  else if (rents.length > 1) reasons.push("The lease sets more than one rent, so there is no single monthly rent to use.");
  if (rents.length === 1 && ledger.scheduled.some((c) => inDollars(c, ledger) === null)) {
    reasons.push("Some charges are set as a share of a monthly rent, and the lease doesn't give the rent by the month.");
  }
  if (!term) reasons.push("The lease's length wasn't established.");
  else if (!term.settled) reasons.push(`The lease's length needs review. ${term.reason}`);
  return reasons;
}

export function workOutCost(ledger: Ledger): Cost {
  const reasons = unsettledCost(ledger);
  const { term, people } = ledger;
  const shared = ledger.scheduled.some((c) => c.basis === "per_unit" && c.quantity !== 0);
  if (shared && people === null) reasons.push("It isn't known how many people will share the rent.");
  const rent = settledRent(ledger);
  if (reasons.length || !term?.settled || !rent) return { available: false, reasons };

  const setup: Setup = { people: people ?? 1, leaseMonths: term.months };
  // The calculator takes rent as a monthly advertised price.
  const monthlyRent = monthlyEquivalent({ ...toFee(rent, rent.amount.value), basis: "per_person" }, setup);
  const apartment: Apartment = {
    id: "lease",
    name: "Lease",
    advertised: { amount: monthlyRent, basis: rent.basis, quote: rent.citation.quote },
    utilities: unknownUtilities,
    fees: ledger.scheduled.filter((c) => c !== rent).map((c) => toFee(c, inDollars(c, ledger)!)),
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
