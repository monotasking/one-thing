
export const SEAT_MIN_LINES = 3

export const SEAT_LINES = 6

export interface SeatGeometry {
  viewportHeight: number
  sendLine: number
  reserveBelow: number
  userHeight: number
  tailHeight: number
  lineHeight: number
}

function finite(value: number): number {
  return Number.isFinite(value) ? value : 0
}

export function seatHeight(geometry: SeatGeometry): number {
  const viewportHeight = finite(geometry.viewportHeight)
  const sendLine = finite(geometry.sendLine)
  const reserveBelow = finite(geometry.reserveBelow)
  const userHeight = finite(geometry.userHeight)
  const tailHeight = finite(geometry.tailHeight)
  const minSeat = finite(geometry.lineHeight) * SEAT_MIN_LINES

  const room = viewportHeight - sendLine - reserveBelow
  if (!(minSeat > 0) || room < minSeat) return 0

  const initial = Math.min(
    finite(geometry.lineHeight) * SEAT_LINES,
    Math.max(minSeat, room - userHeight),
  )
  const grown = Math.max(0, tailHeight - userHeight)
  return Math.max(0, initial - grown)
}
