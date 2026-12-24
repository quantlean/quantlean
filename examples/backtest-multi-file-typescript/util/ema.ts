export class Ema {
  private value: number | null = null;
  private samples = 0;
  constructor(private readonly period: number) {}
  get ready(): boolean { return this.samples >= this.period; }
  update(price: number): number {
    this.samples++;
    const k = 2 / (this.period + 1);
    this.value = this.value === null ? price : price * k + this.value * (1 - k);
    return this.value;
  }
}
