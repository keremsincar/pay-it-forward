import { describe, expect, it } from 'vitest'
import { formatMoney, parseMoney } from './money.js'

describe('money', () => {
  it('formats cents as BAM', () => {
    expect(formatMoney(350)).toBe('3.50 BAM')
    expect(formatMoney(123456)).toBe('1,234.56 BAM')
  })

  it('parses amounts without floating point errors', () => {
    expect(parseMoney('19.99')).toBe(1999)
    expect(parseMoney('.5')).toBe(50)
  })

  it.each(['', '0', '-5', '1.234', '1,50', 'abc'])('rejects %j', input => {
    expect(parseMoney(input)).toBeNull()
  })
})
