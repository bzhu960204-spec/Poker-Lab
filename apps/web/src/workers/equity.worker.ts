/// <reference lib="webworker" />
import { type EquityResult, createEquityCalc, parseCards, parseRange } from '@nutsight/core';

export type EquityWorkerRequest =
  | { type: 'start'; id: number; ranges: string[]; board: string; dead: string }
  | { type: 'cancel'; id: number };

export type EquityWorkerResponse =
  | { type: 'progress' | 'done'; id: number; result: EquityResult }
  | { type: 'error'; id: number; message: string };

let current = 0;
const post = (msg: EquityWorkerResponse) => (self as unknown as Worker).postMessage(msg);

self.onmessage = (e: MessageEvent<EquityWorkerRequest>) => {
  const msg = e.data;
  if (msg.type === 'cancel') {
    if (current === msg.id) current = 0;
    return;
  }
  current = msg.id;
  try {
    const ranges = msg.ranges.map((text, i) => {
      const r = parseRange(text);
      if (r.errors.length) throw new Error(`Player ${i + 1}: ${r.errors.map((x) => x.token).join(', ')} not understood`);
      return r.weights;
    });
    const calc = createEquityCalc(ranges, {
      board: msg.board.trim() ? parseCards(msg.board) : [],
      dead: msg.dead.trim() ? parseCards(msg.dead) : [],
    });
    const loop = () => {
      if (current !== msg.id) return;
      const result = calc.step(120);
      post({ type: result.done ? 'done' : 'progress', id: msg.id, result });
      if (!result.done) setTimeout(loop, 0);
    };
    loop();
  } catch (err) {
    post({ type: 'error', id: msg.id, message: (err as Error).message });
  }
};
