import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chartLibraryJsonSchema } from '../packages/core/src/chart/schema';

// Regenerates the JSON Schemas shipped in docs/import-formats (run: npm run gen:schemas).
const out = join(import.meta.dirname, '..', 'docs', 'import-formats', 'chart-library.schema.json');
writeFileSync(out, JSON.stringify(chartLibraryJsonSchema(), null, 2) + '\n');
console.log(`wrote ${out}`);
