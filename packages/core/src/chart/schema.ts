import { z } from 'zod';
import { chartLibrarySchema } from './types';

/** JSON Schema (draft 2020-12) for chart-library import files, for editors and AI tools. */
export function chartLibraryJsonSchema(): Record<string, unknown> {
  return {
    $id: 'https://nutsight.local/schemas/chart-library.schema.json',
    title: 'Nutsight chart library',
    description:
      'Preflop range charts. Each chart maps hand classes to action frequencies; any remaining frequency is fold.',
    ...z.toJSONSchema(chartLibrarySchema, { io: 'input' }),
  };
}
