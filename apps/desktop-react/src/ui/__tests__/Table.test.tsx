import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../Table'

const css = `\n${readFileSync(path.join(__dirname, '../Table.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

describe('Table', () => {
  it('是真的 table:读屏拿得到表、列头、行、单元格与表题;外面一层可横向滚', () => {
    const { container } = render(
      <Table aria-label="Invoices">
        <TableCaption>Recent invoices.</TableCaption>
        <TableHeader>
          <TableRow>
            <TableHead>Invoice</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>INV001</TableCell>
          </TableRow>
        </TableBody>
        <TableFooter>
          <TableRow>
            <TableCell>Total</TableCell>
          </TableRow>
        </TableFooter>
      </Table>,
    )
    expect(screen.getByRole('table', { name: 'Invoices' })).toBeTruthy()
    expect(screen.getByRole('columnheader', { name: 'Invoice' })).toBeTruthy()
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(screen.getByRole('cell', { name: 'INV001' })).toBeTruthy()
    expect(container.firstElementChild?.tagName).toBe('DIV')
    expect(container.querySelector('table > caption')?.textContent).toBe('Recent invoices.')
  })

  it('照 vega 的数:表头 40 高左右 8 中等字;单元格四周 8;行间一条线、最后一行没有;页脚中等字浅底;表题在下方 16 浅色', () => {
    expect(block('.head {')).toMatch(/height:\s*var\(--ctl-h-lg\)/)
    expect(block('.head {')).toMatch(/padding:\s*0 var\(--sp-2\)/)
    expect(block('.head {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block('.cell {')).toMatch(/padding:\s*var\(--sp-2\)/)
    expect(block('.row {')).toMatch(/border-bottom:\s*var\(--bw-1\) solid var\(--line-1\)/)
    expect(block('.body > .row:last-child {')).toMatch(/border-bottom:\s*0/)
    expect(block('.footer {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block('.table {')).toMatch(/caption-side:\s*bottom/)
    expect(block('.caption {')).toMatch(/margin-top:\s*var\(--sp-4\)/)
  })
})
