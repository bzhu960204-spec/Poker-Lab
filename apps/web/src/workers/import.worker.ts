/// <reference lib="webworker" />
import { importHandHistoryText, type ImportResult } from '@nutsight/core';

export interface ImportRequest {
  sources: { name: string; file?: File; text?: string }[];
  importedAt: string;
}

export interface ImportResponse {
  results: (ImportResult & { name: string })[];
}

self.onmessage = async (e: MessageEvent<ImportRequest>) => {
  const results: ImportResponse['results'] = [];
  for (const src of e.data.sources) {
    const text = src.text ?? (await src.file!.text());
    results.push({ name: src.name, ...importHandHistoryText(text, { importedAt: e.data.importedAt }) });
  }
  (self as unknown as Worker).postMessage({ results } satisfies ImportResponse);
};
