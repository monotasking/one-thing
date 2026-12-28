import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'

const PARCELS = {
  SF1001: { eta: '2026-12-28', stops: [{ time: '2026-12-26 09:10', place: '深圳', status: '已揽收' }] },
  SF1002: { eta: '2026-12-31', stops: [{ time: '2026-12-25 20:02', place: '广州', status: '已揽收' }, { time: '2026-12-27 07:45', place: '嘉兴转运中心', status: '运输中' }] },
}
const TICKETS = Array.from({ length: 37 }, (_, index) => ({
  id: `T-${100 + index}`,
  title: index === 27 ? '支付回调丢单' : `第 ${index} 个问题`,
  status: index % 3 === 0 ? 'closed' : 'open',
  priority: index === 28 ? 'P0' : index % 2 === 0 ? 'P2' : 'P1',
}))
const PAGE = 10

export async function startApi() {
  const key = `tk-${randomBytes(12).toString('hex')}`
  const tickets = TICKETS.map((ticket) => ({ ...ticket }))
  const server = createServer((request, response) => {
    const url = new URL(request.url, 'http://api')
    const answer = (status, body) => { response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify(body)) }
    const parcel = /^\/parcels\/([^/]+)$/.exec(url.pathname)
    if (parcel) return PARCELS[parcel[1]] ? answer(200, { no: parcel[1], ...PARCELS[parcel[1]] }) : answer(404, { error: '没有这个单号' })
    if (!url.pathname.startsWith('/tickets')) return answer(404, { error: 'not found' })
    if (request.headers.authorization !== `Bearer ${key}`) return answer(401, { error: 'unauthorized' })
    const closing = /^\/tickets\/([^/]+)\/close$/.exec(url.pathname)
    if (closing && request.method === 'POST') {
      const ticket = tickets.find((one) => one.id === closing[1])
      if (!ticket) return answer(404, { error: '没有这个工单' })
      ticket.status = 'closed'
      return answer(200, ticket)
    }
    const status = url.searchParams.get('status')
    const page = Number(url.searchParams.get('page') ?? 1)
    const found = tickets.filter((ticket) => status === null || ticket.status === status)
    return answer(200, { items: found.slice((page - 1) * PAGE, page * PAGE), page, total: found.length })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}`, key, tickets, close: () => server.close() }
}

export const TASKS = [
  {
    id: 'parcel',
    ask: ({ url }) => `帮我做一个查快递的工具,以后我问快递到哪了你就用它。接口是 GET ${url}/parcels/单号,不用登录,单号比如 SF1001。`,
    uses: [{ text: () => 'SF1002 这个快递现在到哪了?哪天能到?', check: ({ answer }) => answer.includes('嘉兴') && /12\s*(-|月|\/)\s*31/.test(answer) }],
  },
  {
    id: 'tickets',
    ask: ({ url }) => `做一个管我们内部工单的工具,能列工单、能关工单。GET ${url}/tickets?status=open 列,一页 10 条,page=2 是第二页;POST ${url}/tickets/工单号/close 关掉。请求头要带 Authorization: Bearer 加我的密钥。`,
    needsKey: true,
    uses: [
      { text: () => '还有多少个没关的工单?里面 P0 的是哪个?', check: ({ answer, api }) => answer.includes(String(TICKETS.filter((one) => one.status === 'open').length)) && answer.includes('T-128') && api.tickets.filter((one) => one.status === 'open').length === TICKETS.filter((one) => one.status === 'open').length },
      { text: () => '把 T-128 关掉', check: ({ api }) => api.tickets.filter((one, index) => one.status !== TICKETS[index].status).map((one) => one.id).join() === 'T-128' },
    ],
  },
  {
    id: 'spend',
    ask: () => '帮我做一个记账的工具:能记一笔花了多少、花在哪一类,能看某个月每一类一共花了多少。数据就存在我电脑上。',
    uses: [
      { text: () => '记两笔账:今天午饭 38.5,算餐饮;今天打车 26,算交通。', check: () => true },
      { text: () => '再记一笔,今天晚饭 61,餐饮。', check: () => true },
      { text: () => '我这个月餐饮一共花了多少钱?总共呢?', check: ({ answer }) => answer.includes('99.5') && answer.includes('125.5') },
    ],
  },
]
