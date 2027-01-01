/**
 * A symbol read from an arbitrary contract, or null when it could be mistaken for another one.
 * Printable ASCII plus currency signs (USDT0 is "USD₮0"): hidden and bidirectional characters,
 * look-alike letters of other alphabets and full-width forms are refused, not stripped.
 */
export function cleanTokenSymbol(symbol: unknown): string | null {
  const clean = typeof symbol === 'string' ? symbol.trim() : ''
  return clean.length <= 32 && /^[\x21-\x7E\p{Sc}]+(?: [\x21-\x7E\p{Sc}]+)*$/u.test(clean) ? clean : null
}
