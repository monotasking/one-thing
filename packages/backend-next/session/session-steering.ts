export class Steering {
  private readonly messageIds: string[] = []
  private seen = 0

  push(messageId: string): void {
    this.messageIds.push(messageId)
  }

  pending(): boolean {
    return this.seen < this.messageIds.length
  }

  drain(): void {
    this.seen = this.messageIds.length
  }

  has(messageId: string): boolean {
    return this.messageIds.includes(messageId)
  }
}
