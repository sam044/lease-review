// Reads the renter's answers. Anything unclear is null, so it is asked again or
// marked needs review, never guessed.
import { numbersIn } from "./text";

const DONT_KNOW =
  /\b(?:don'?t|do not|didn'?t) (?:\w+ )?know\b|\bno (?:idea|clue)\b|\b(?:not|un)\s?sure\b|\bidk\b|\bdunno\b|\bmaybe\b|\bhaven'?t decided\b|^[?.!\s]*$/i;

export const doesntKnow = (answer: string) => DONT_KNOW.test(answer.replace(/’/g, "'"));

const YES = /^(?:y|yes|yeah|yep|sure|i do|i will|we do|we will)\b/i;
const NO = /^(?:n|no|none|nope|i don'?t|i won'?t|we don'?t|we won'?t)\b/i;

function onlyNumber(answer: string): number | null {
  const numbers = numbersIn(answer);
  return numbers.length === 1 && Number.isInteger(numbers[0].value) ? numbers[0].value : null;
}

export const readYesNo = (answer: string) => (NO.test(answer) ? 0 : YES.test(answer) ? 1 : null);

export const readCount = (answer: string) =>
  /\b(?:and|plus|or)\b/i.test(answer) ? null : onlyNumber(answer) ?? (NO.test(answer) ? 0 : null);

// "2 roommates" leaves out the renter, so only a plain total counts.
export function readPeople(answer: string): number | null {
  if (/^(?:it'?s |it is )?(?:just|only) me\b[^a-z]*$|^(?:by )?myself[^a-z]*$|^alone[^a-z]*$/i.test(answer)) return 1;
  const total = /^(?:there (?:are|will be|is) |we are |we'?re |it'?s )?(?:\d+|[a-z-]+)(?: (?:of us|people|person|tenants?|residents?|adults?|total|in total|altogether|in all))*[.!]*$/i;
  const people = total.test(answer) ? onlyNumber(answer) : null;
  return people && people <= 20 ? people : null;
}
