import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../Accordion'

const css = `\n${readFileSync(path.join(__dirname, '../Accordion.module.css'), 'utf-8').replace(/\/\*[\s\S]*?\*\//g, '')}`
const block = (selector: string) => css.slice(css.indexOf(`\n${selector}`) + 1).split('}')[0]

function Items({ disabledSecond = false }: { disabledSecond?: boolean }) {
  return (
    <>
      <AccordionItem value="a">
        <AccordionTrigger>Is it accessible?</AccordionTrigger>
        <AccordionContent>Yes.</AccordionContent>
      </AccordionItem>
      <AccordionItem value="b" disabled={disabledSecond}>
        <AccordionTrigger>Is it styled?</AccordionTrigger>
        <AccordionContent>Also yes.</AccordionContent>
      </AccordionItem>
    </>
  )
}

describe('Accordion', () => {
  it('单开:点一项开、点另一项换过去;收起的正文不挂载;触发钮报 aria-expanded 并指向正文', () => {
    render(
      <Accordion type="single" collapsible>
        <Items />
      </Accordion>,
    )
    const a = screen.getByRole('button', { name: 'Is it accessible?' })
    expect(a.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Yes.')).toBeNull()
    fireEvent.click(a)
    expect(a.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('region', { name: 'Is it accessible?' }).textContent).toBe('Yes.')
    expect(document.getElementById(a.getAttribute('aria-controls')!)?.textContent).toBe('Yes.')
    fireEvent.click(screen.getByRole('button', { name: 'Is it styled?' }))
    expect(screen.queryByText('Yes.')).toBeNull()
    expect(screen.getByText('Also yes.')).toBeTruthy()
  })

  it('单开且不可收:再点开着的那项不收起;多开:各开各的,交回整组值', () => {
    const { unmount } = render(
      <Accordion type="single" defaultValue="a">
        <Items />
      </Accordion>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Is it accessible?' }))
    expect(screen.getByText('Yes.')).toBeTruthy()
    unmount()
    const onValueChange = vi.fn()
    render(
      <Accordion type="multiple" onValueChange={onValueChange}>
        <Items />
      </Accordion>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Is it accessible?' }))
    fireEvent.click(screen.getByRole('button', { name: 'Is it styled?' }))
    expect(onValueChange).toHaveBeenLastCalledWith(['a', 'b'])
    expect(screen.getByText('Yes.')).toBeTruthy()
    expect(screen.getByText('Also yes.')).toBeTruthy()
  })

  it('禁用项点不开', () => {
    render(
      <Accordion type="multiple">
        <Items disabledSecond />
      </Accordion>,
    )
    const b = screen.getByRole('button', { name: 'Is it styled?' })
    expect(b).toHaveProperty('disabled', true)
    fireEvent.click(b)
    expect(screen.queryByText('Also yes.')).toBeNull()
  })

  it('照 vega 的数:项间一条线(最后一项没有)、触发行上下 16 中等字悬停下划线、箭头 16 浅色贴右、正文下留 16', () => {
    expect(block('.item:not(:last-child) {')).toMatch(/border-bottom:\s*var\(--bw-1\) solid var\(--line-1\)/)
    expect(block('.trigger {')).toMatch(/padding:\s*var\(--sp-4\) 0/)
    expect(block('.trigger {')).toMatch(/font-weight:\s*var\(--ctl-fw\)/)
    expect(block('.trigger:hover:not(:disabled) {')).toMatch(/text-decoration:\s*underline/)
    expect(block('.icon {')).toMatch(/margin-left:\s*auto/)
    expect(block('.icon {')).toMatch(/color:\s*var\(--text-3\)/)
    expect(block('.inner {')).toMatch(/padding-bottom:\s*var\(--sp-4\)/)
  })
})
