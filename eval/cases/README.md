# Test leases

Eight fictional Virginia leases. The people, companies, addresses and terms are invented, and none is based on a real lease.

| Lease | Set | Covers |
| --- | --- | --- |
| oak-hollow | tuning | a charge buried in an addendum |
| millrace | tuning | conflicting amounts, a late charge over the cap |
| tannery-row | tuning | an unattached fee schedule, no clause or page numbers |
| fern-street | tuning | a charge that depends on the renter, charges per person |
| kestrel-court | tuning | a deposit over the cap, planted instructions |
| quarry-view | held-back | a charge buried in an addendum, a late charge over the cap, a missing itemization, a charge that depends on the renter |
| laurel-bend | held-back | conflicting rents, so no monthly cost |
| dogwood-flats | held-back | an unattached rate sheet, a deposit over the cap, planted instructions |

Tune prompts and tools only on the tuning leases. The held-back leases are for the final run, and `npm run eval` won't send one to Claude while its key is a draft.

## Answer keys

Each `key.json` holds:

- `status`: `draft` until Sam has checked the key against the lease, then `reviewed`.
- `answers`: the renter's script. The first `match` pattern found in a question gives the answer. A question nothing matches gets "I don't know".
- `term`: the lease's length and the words that give it.
- `charges`: every charge the report should have.
  - `handling` is `accept` when the lease settles the charge, `needs_review` when it doesn't, and `ask` when it depends on the renter. Optional extras are `accept` with `optional`, because code asks about those.
  - `clauses` lists the clauses that may be cited. For `needs_review` the report must show all of them.
  - `applies: false` means the scripted answer rules the charge out, so the report should ask but not list it.
- `monthlyCost`: per person, to the cent, with `costWorking` showing the sum. `null` when no total should be given.
- `rules`: the expected result of each Virginia rule.

After correcting a key, `npm run eval -- --score <folder>` scores the runs saved in that folder again, for free. If the lease or the renter's answers changed, those runs have to be done again.

`npm run eval` with no options runs every lease against a stand-in for Claude that answers from the key. It is free, and anything short of a perfect score means a key doesn't fit its lease.
