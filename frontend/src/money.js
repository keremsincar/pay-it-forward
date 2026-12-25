const priceFormatter = new Intl.NumberFormat('en', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

export const MAX_BALANCE_CENTS = 999_999_999_999

export function formatMoney(cents) {
  return `${priceFormatter.format(cents / 100)} BAM`
}

export function parseMoney(input) {
  if (!/^(?:[0-9]+(?:\.[0-9]{0,2})?|\.[0-9]{1,2})$/.test(input)) return null
  const [units, fraction = ''] = input.split('.')
  const cents = Number(units) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) && cents > 0 && cents <= MAX_BALANCE_CENTS ? cents : null
}
