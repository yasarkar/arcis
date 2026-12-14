export interface TokenAmountDisplay {
  text: string
  exact: string
}

interface TokenAmountDisplayOptions {
  decimals: number
  unitPriceUsd?: number | null
  useGrouping?: boolean
}

const MAX_DISPLAY_DECIMALS = 8

/** Format a decimal token amount for display without rounding or converting it to a number. */
export function formatTokenAmountDisplay(
  amount: string,
  { decimals, unitPriceUsd, useGrouping = false }: TokenAmountDisplayOptions,
): TokenAmountDisplay {
  const match = /^(-?)(?=\d|\.\d)(\d*)(?:\.(\d*))?$/.exec(amount)
  if (!match) return { text: amount, exact: amount }

  const [, sign, whole, fraction = ''] = match
  const integer = whole.replace(/^0+(?=\d)/, '') || '0'
  const isFractional = integer === '0'
  const firstNonzero = fraction.search(/[1-9]/)
  const hasValue = !isFractional || firstNonzero >= 0
  const hasPrice = unitPriceUsd != null && Number.isFinite(unitPriceUsd) && unitPriceUsd > 0
  // Leave two extra digits for sub-unit amounts. When price is missing, preserve
  // more digits as the first nonzero digit moves farther from the decimal point.
  const preferredDecimals = hasPrice
    ? (isFractional ? 4 : 2) + Math.max(0, Math.ceil(Math.log10(unitPriceUsd / 2)))
    : 4 + (isFractional ? 2 * Math.max(0, firstNonzero) : 0)
  const tokenDecimals = Number.isInteger(decimals) && decimals >= 0 ? decimals : MAX_DISPLAY_DECIMALS
  const places = Math.min(preferredDecimals, tokenDecimals, MAX_DISPLAY_DECIMALS)

  if (isFractional && hasValue && firstNonzero >= places) {
    const threshold = places === 0 ? '1' : `0.${'0'.repeat(places - 1)}1`
    return { text: sign ? `>-${threshold}` : `<${threshold}`, exact: amount }
  }

  const displayedInteger = useGrouping ? integer.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : integer
  const displayedFraction = fraction.slice(0, places).replace(/0+$/, '')
  const text = `${hasValue ? sign : ''}${displayedInteger}${displayedFraction ? `.${displayedFraction}` : ''}`
  return { text, exact: amount }
}
