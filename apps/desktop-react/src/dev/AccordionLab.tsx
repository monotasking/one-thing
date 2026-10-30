import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from '../ui/Accordion'
import { Card } from '../ui/Card'
import s from './AccordionLab.module.css'
import { Example, ExampleWrapper } from './VegaExample'

const BASIC = [
  ['item-1', 'Is it accessible?', 'Yes. It adheres to the WAI-ARIA design pattern.'],
  ['item-2', 'Is it styled?', "Yes. It comes with default styles that matches the other components' aesthetic."],
  ['item-3', 'Is it animated?', "Yes. It's animated by default, but you can disable it if you prefer."],
]

const FAQ = [
  ['billing', 'How does billing work?', 'We offer monthly and annual subscription plans. Billing is charged at the beginning of each cycle, and you can cancel anytime.'],
  ['security', 'Is my data secure?', 'Yes. We use end-to-end encryption, SOC 2 Type II compliance, and regular third-party security audits.'],
  ['integration', 'What integrations do you support?', 'We integrate with 500+ popular tools including Slack, Zapier, Salesforce, HubSpot, and more.'],
]

const DISABLED = [
  ['item-1', 'Can I access my account history?', 'Yes, you can view your complete account history in the dashboard.', false],
  ['item-2', 'Premium feature information', 'This section contains information about premium features.', true],
  ['item-3', 'How do I update my email address?', 'You can update your email address in your account settings.', false],
] as const

export function AccordionLab() {
  return (
    <ExampleWrapper single>
      <Example title="Basic">
        <Accordion type="single" collapsible className={s.box}>
          {BASIC.map(([value, trigger, content]) => (
            <AccordionItem key={value} value={value}>
              <AccordionTrigger>{trigger}</AccordionTrigger>
              <AccordionContent>{content}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Example>
      <Example title="Multiple">
        <Accordion type="multiple" className={s.box} defaultValue={['item-1']}>
          {BASIC.map(([value, trigger, content]) => (
            <AccordionItem key={value} value={value}>
              <AccordionTrigger>{trigger}</AccordionTrigger>
              <AccordionContent>{content}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Example>
      <Example title="With Borders">
        <Accordion type="single" collapsible className={`${s.box} ${s.bordered}`} defaultValue="billing">
          {FAQ.map(([value, trigger, content]) => (
            <AccordionItem key={value} value={value} className={s.borderedItem}>
              <AccordionTrigger className={s.borderedTrigger}>{trigger}</AccordionTrigger>
              <AccordionContent className={s.borderedContent}>{content}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Example>
      <Example title="In Card">
        <Card className={s.box} size="md" title="Subscription & Billing" note="Common questions about your account, plans, and payments" notePlacement="below">
          <Accordion type="single" collapsible defaultValue="billing">
            {FAQ.map(([value, trigger, content]) => (
              <AccordionItem key={value} value={value}>
                <AccordionTrigger>{trigger}</AccordionTrigger>
                <AccordionContent>{content}</AccordionContent>
              </AccordionItem>
            ))}
          </Accordion>
        </Card>
      </Example>
      <Example title="With Disabled">
        <Accordion type="single" collapsible className={s.box}>
          {DISABLED.map(([value, trigger, content, disabled]) => (
            <AccordionItem key={value} value={value} disabled={disabled}>
              <AccordionTrigger>{trigger}</AccordionTrigger>
              <AccordionContent>{content}</AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Example>
    </ExampleWrapper>
  )
}
