# Lease Review

Reads a Virginia residential lease and tells the renter what it can make them pay, with every charge tied to the lease's own words.

## Language

**Renter**:
The person deciding whether to sign the lease, and the one who answers questions about their own situation.
_Avoid_: User, tenant, customer

**Charge**:
Any amount the lease can make the **Renter** pay. Every charge is either a **Scheduled charge** or a **Conditional charge**.
_Avoid_: Fee (except inside a charge's own name), cost

**Scheduled charge**:
A **Charge** with a known amount and timing that the **Renter** will pay, so it belongs in the monthly cost.
_Avoid_: Recurring fee, fixed fee

**Conditional charge**:
A **Charge** owed only if a stated event happens, such as paying late or leaving early. It is never part of the monthly cost.
_Avoid_: Penalty, potential fee

**Needs review**:
The standing of a **Charge** whose existence or amount the lease's text does not settle, because it is missing or contradicts itself. The **Renter**'s own answer cannot lift it.
_Avoid_: Unverified, low confidence, unknown

**Clause**:
The smallest separately identified passage of a lease, including its addenda. It carries the lease's own number where there is one, and a label marked as ours where there isn't.
_Avoid_: Section, paragraph, provision

**Citation**:
A **Clause** plus the exact words in it that support a **Charge**.
_Avoid_: Source, reference
