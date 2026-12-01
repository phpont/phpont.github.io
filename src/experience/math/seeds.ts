/** Golden-ratio sequence: any prefix (a lower tier's draw range) still covers [0, 1) evenly. */
const GOLDEN = 0.6180339887498949;
export function seedX(i: number): number {
  return (i * GOLDEN) % 1;
}
