/**
 * The word aligner removes punctuation inside tokens (3.14 -> 314, an email
 * address -> letters). This identity checks retained source characters only;
 * it never predicts how numbers, acronyms or punctuation should be spoken.
 * The full speech contract still carries the exact original transcript.
 */
export function alignmentTextIdentity(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
}
