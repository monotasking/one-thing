export class Steering {
  private count = 0

  push(): void {
    this.count += 1
  }

  pending(): boolean {
    return this.count > 0
  }

  drain(): number {
    const taken = this.count
    this.count = 0
    return taken
  }
}
