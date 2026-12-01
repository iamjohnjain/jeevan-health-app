import { describe, it, expect } from 'vitest'
import { csvField, toCsv } from './csvExport'

describe('csv', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvField('Eggs, scrambled')).toBe('"Eggs, scrambled"')
    expect(csvField('6" sub')).toBe('"6"" sub"')
    expect(csvField('line1\nline2')).toBe('"line1\nline2"')
  })
  it('rounds numbers and blanks missing values', () => {
    expect(csvField(211.4000001)).toBe('211.4')
    expect(csvField(undefined)).toBe('')
    expect(csvField(NaN)).toBe('')
  })
  it('neutralises spreadsheet formula injection but keeps negative numbers', () => {
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvField('@SUM(A1)')).toBe("'@SUM(A1)")
    expect(csvField('-0.4')).toBe('-0.4')
  })
  it('builds rows with CRLF', () => {
    expect(toCsv(['a', 'b'], [[1, 'x'], [2, 'y,z']])).toBe('a,b\r\n1,x\r\n2,"y,z"\r\n')
  })
})
