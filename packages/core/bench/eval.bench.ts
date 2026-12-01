import { evaluate } from '../src/eval/evaluator';

// Random 7-card hands, pre-generated so we only time evaluation.
const N = 2_000_000;
const hands = new Uint8Array(N * 7);
for (let i = 0; i < N; i++) {
  const used = new Set<number>();
  for (let k = 0; k < 7; k++) {
    let c: number;
    do c = Math.floor(Math.random() * 52);
    while (used.has(c));
    used.add(c);
    hands[i * 7 + k] = c;
  }
}

let checksum = 0;
for (let round = 0; round < 3; round++) {
  const t0 = performance.now();
  for (let i = 0; i < N; i++) checksum ^= evaluate(hands.subarray(i * 7, i * 7 + 7));
  const ms = performance.now() - t0;
  console.log(`round ${round + 1}: ${((N / ms) * 1000 / 1e6).toFixed(2)} M evals/s`);
}
console.log('checksum', checksum);
