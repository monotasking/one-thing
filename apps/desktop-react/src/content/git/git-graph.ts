export const GRAPH_COLORS = 7
export const GRAPH_MAX_LANES = 14

const BRANCH_COLORS = GRAPH_COLORS - 1

export interface GraphStroke {
  readonly from: number
  readonly to: number
  readonly color: number
  readonly dashed: boolean
}

export interface GraphRow {
  readonly lane: number
  readonly color: number
  readonly above: readonly GraphStroke[]
  readonly through: readonly GraphStroke[]
  readonly below: readonly GraphStroke[]
  readonly lanes: number
}

export interface GraphCommit {
  readonly oid: string
  readonly parents: readonly string[]
}

export interface GraphOptions {
  readonly main: string | null
  readonly worktreeOn: string | null
  readonly unfinished: boolean
}

interface Lane {
  readonly waitsFor: string
  readonly color: number
  readonly dashed: boolean
  readonly reserved: boolean
}

const laneFor = (waitsFor: string, color: number, dashed = false): Lane => ({ waitsFor, color, dashed, reserved: false })

export function layoutGraph(commits: readonly GraphCommit[], options: GraphOptions): GraphRow[] {
  const listed = new Set(commits.map((commit) => commit.oid))
  const lanes: (Lane | undefined)[] = []
  const rows: GraphRow[] = []
  const painted = { count: 0 }

  const nextColor = () => 1 + (painted.count++ % BRANCH_COLORS)
  const freeLane = () => {
    const gap = lanes.findIndex((lane) => lane === undefined)
    return gap < 0 ? lanes.length : gap
  }
  const drawn = (parent: string) => options.unfinished || listed.has(parent)

  if (options.main && listed.has(options.main)) lanes[0] = { waitsFor: options.main, color: 0, dashed: false, reserved: true }

  if (options.worktreeOn) {
    const lane = freeLane()
    const color = nextColor()
    lanes[lane] = laneFor(options.worktreeOn, color, true)
    rows.push({ lane, color, above: [], through: [], below: [{ from: lane, to: lane, color, dashed: true }], lanes: lanes.length })
  }

  for (const commit of commits) {
    const arriving = lanes.flatMap((lane, index) => (lane?.waitsFor === commit.oid ? [index] : []))
    const solid = arriving.find((index) => !lanes[index]?.dashed)
    const lane = solid ?? arriving[0] ?? freeLane()
    const color = lanes[lane]?.color ?? (options.main === null && rows.length === 0 ? 0 : nextColor())

    const above: GraphStroke[] = []
    const through: GraphStroke[] = []
    lanes.forEach((other, index) => {
      if (!other || other.reserved) return
      const stroke = { from: index, color: other.color, dashed: other.dashed }
      if (arriving.includes(index)) above.push({ ...stroke, to: lane })
      else through.push({ ...stroke, to: index })
    })

    for (const index of arriving) lanes[index] = undefined

    const [first, ...merged] = commit.parents.filter(drawn)
    const below: GraphStroke[] = []
    if (first !== undefined) {
      lanes[lane] = laneFor(first, color)
      below.push({ from: lane, to: lane, color, dashed: false })
    }
    for (const parent of merged) {
      const known = lanes.findIndex((other) => other?.waitsFor === parent)
      const target = known < 0 ? freeLane() : known
      const lead = lanes[target] ?? laneFor(parent, nextColor())
      lanes[target] = { ...lead, reserved: false }
      below.push({ from: lane, to: target, color: lead.color, dashed: false })
    }
    while (lanes.length > 0 && lanes[lanes.length - 1] === undefined) lanes.pop()

    const used = [lane, ...above.map((stroke) => stroke.from), ...through.map((stroke) => stroke.from), ...below.map((stroke) => stroke.to)]
    rows.push({ lane, color, above, through, below, lanes: Math.max(...used) + 1 })
  }
  return rows
}
