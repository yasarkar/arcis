import { describe, expect, it } from 'vitest'
import { toCsvCell } from '../csv'
import { buildReportCsv } from '../reportExport'

describe('toCsvCell', () => {
  it.each(['=1+1', '+cmd', '-cmd', '@SUM(A1)', '  =1+1', '\t=1+1', '\u00a0=1+1', '\uff1d1+1', '-5+HYPERLINK("x")'])(
    'never lets a spreadsheet run %j',
    (value) => {
      expect(toCsvCell(value).replace(/^"/, '')).toMatch(/^'/)
    }
  )

  it.each([['-5', '-5'], [-12.5, '-12.5'], ['+3', '+3'], ['1e-7', '1e-7'], ['plain', 'plain'], [null, ''], [undefined, '']])(
    'keeps %j as it is',
    (value, expected) => {
      expect(toCsvCell(value)).toBe(expected)
    }
  )

  it('quotes separators, quotes and line breaks', () => {
    expect(toCsvCell('a,b')).toBe('"a,b"')
    expect(toCsvCell('a;=1+1')).toBe('"a;=1+1"')
    expect(toCsvCell('say "hi"\n')).toBe('"say ""hi""\n"')
  })

  it('protects the service report too', () => {
    expect(buildReportCsv('svc', { status: ' =HYPERLINK("https://x")' })).toContain(`"' =HYPERLINK(""https://x"")"`)
  })
})
