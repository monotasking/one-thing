import { Badge } from '../ui/Badge'
import type { BadgeVariant } from '../ui/Badge'
import { Table, TableBody, TableCaption, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '../ui/Table'
import s from './TableLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

const INVOICES = [
  ['INV001', 'Paid', '$250.00', 'Credit Card'],
  ['INV002', 'Pending', '$150.00', 'PayPal'],
  ['INV003', 'Unpaid', '$350.00', 'Bank Transfer'],
  ['INV004', 'Paid', '$450.00', 'Credit Card'],
  ['INV005', 'Paid', '$550.00', 'PayPal'],
  ['INV006', 'Pending', '$200.00', 'Bank Transfer'],
  ['INV007', 'Unpaid', '$300.00', 'Credit Card'],
]

const STATUS: Record<string, BadgeVariant> = { Paid: 'secondary', Pending: 'outline', Unpaid: 'destructive' }

function Head() {
  return (
    <TableHeader>
      <TableRow>
        <TableHead className={s.w100}>Invoice</TableHead>
        <TableHead>Status</TableHead>
        <TableHead>Method</TableHead>
        <TableHead className={s.right}>Amount</TableHead>
      </TableRow>
    </TableHeader>
  )
}

export function TableLab() {
  return (
    <ExampleWrapper>
      <Example title="Basic">
        <Table>
          <TableCaption>A list of your recent invoices.</TableCaption>
          <Head />
          <TableBody>
            {INVOICES.map(([invoice, status, amount, method]) => (
              <TableRow key={invoice}>
                <TableCell className={s.strong}>{invoice}</TableCell>
                <TableCell>{status}</TableCell>
                <TableCell>{method}</TableCell>
                <TableCell className={s.right}>{amount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Example>
      <Example title="With Footer">
        <Table>
          <Head />
          <TableBody>
            {INVOICES.slice(0, 3).map(([invoice, status, amount, method]) => (
              <TableRow key={invoice}>
                <TableCell className={s.strong}>{invoice}</TableCell>
                <TableCell>{status}</TableCell>
                <TableCell>{method}</TableCell>
                <TableCell className={s.right}>{amount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={3}>Total</TableCell>
              <TableCell className={s.right}>$2,500.00</TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Example>
      <Example title="With Badges">
        <Table>
          <Head />
          <TableBody>
            {INVOICES.slice(0, 4).map(([invoice, status, amount, method]) => (
              <TableRow key={invoice} data-state={invoice === 'INV002' ? 'selected' : undefined}>
                <TableCell className={s.strong}>{invoice}</TableCell>
                <TableCell>
                  <Badge variant={STATUS[status]}>{status}</Badge>
                </TableCell>
                <TableCell>{method}</TableCell>
                <TableCell className={s.right}>{amount}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Example>
    </ExampleWrapper>
  )
}
