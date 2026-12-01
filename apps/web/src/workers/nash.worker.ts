/// <reference lib="webworker" />
import { type PushFoldSolution, solveHeadsUpPushFold } from '@nutsight/core';

export type NashWorkerRequest =
  | { type: 'solve'; id: number; stackBB: number; anteBB: number }
  | { type: 'batch'; id: number; stacks: number[]; anteBB: number };

export type NashWorkerResponse =
  | { type: 'solved'; id: number; solution: PushFoldSolution }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'batch'; id: number; solutions: PushFoldSolution[] }
  | { type: 'error'; id: number; message: string };

const post = (msg: NashWorkerResponse) => (self as unknown as Worker).postMessage(msg);

self.onmessage = (e: MessageEvent<NashWorkerRequest>) => {
  const msg = e.data;
  try {
    if (msg.type === 'solve') {
      post({ type: 'solved', id: msg.id, solution: solveHeadsUpPushFold({ stackBB: msg.stackBB, anteBB: msg.anteBB }) });
    } else {
      const solutions = msg.stacks.map((s, k) => {
        const sol = solveHeadsUpPushFold({ stackBB: s, anteBB: msg.anteBB, iterations: 1500 });
        post({ type: 'progress', id: msg.id, done: k + 1, total: msg.stacks.length });
        return sol;
      });
      post({ type: 'batch', id: msg.id, solutions });
    }
  } catch (err) {
    post({ type: 'error', id: msg.id, message: (err as Error).message });
  }
};
