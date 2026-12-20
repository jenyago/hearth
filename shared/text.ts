/**
 * Normalises user-supplied text before it is stored.
 *
 * Text is stored raw (not HTML-encoded): React escapes on render and the map
 * escapes its marker HTML.
 */
export function cleanText(value: string): string {
  return (
    value
      .normalize("NFC")
      .replace(/[\p{Cc}\s]+/gu, " ")
      // Zero-width, bidi override and other format characters. ZWJ stays for emoji.
      .replace(/(?!\u200D)[\p{Cf}\p{Cs}]/gu, "")
      .trim()
  );
}
