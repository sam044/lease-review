// Comparing the names given to charges, ignoring words any charge could have.
const GENERIC = new Set(["fee", "fees", "charge", "charges", "the", "and", "of", "for", "per", "a", "monthly", "month", "payment"]);

export const nameWords = (name: string) => name.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w && !GENERIC.has(w));
export const shareWord = (a: string, b: string) => nameWords(a).some((w) => nameWords(b).includes(w));

// Whether one name says no more than the other: "Trash fee" and "Trash removal".
export function namesOverlap(a: string, b: string): boolean {
  const [short, long] = [nameWords(a), nameWords(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((w) => long.includes(w));
}
