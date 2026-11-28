/** Category-specific details (SRS 3.1), checked the same way for the product form and the import. */

export interface AttributeDefinition {
  name: string;
  type: 'TEXT' | 'NUMBER' | 'SELECT';
  options: string[];
  /** Must be filled in on every product of the category. */
  isRequired?: boolean;
}

export type AttributeValues = Record<string, string | number>;

/**
 * Keep only filled-in values, matched to the category's fields (names case-insensitively, select
 * options too). Returns the clean values and one plain-English problem per bad value.
 */
export function checkAttributes(
  categoryName: string,
  definitions: readonly AttributeDefinition[],
  values: Record<string, string | number | null | undefined>,
): { values: AttributeValues; problems: string[] } {
  const clean: AttributeValues = {};
  const problems: string[] = [];
  for (const [rawName, rawValue] of Object.entries(values)) {
    const text = rawValue === null || rawValue === undefined ? '' : String(rawValue).trim();
    if (text === '') continue;
    const def = definitions.find((d) => d.name.toLowerCase() === rawName.trim().toLowerCase());
    if (!def) {
      const known = definitions.map((d) => d.name).join(', ') || 'none';
      problems.push(
        `"${rawName.trim()}" is not a detail of ${categoryName} (its details: ${known})`,
      );
      continue;
    }
    if (def.type === 'NUMBER') {
      const n = Number(text.replace(/,/g, ''));
      if (!Number.isFinite(n) || n < 0 || n > 1_000_000) {
        problems.push(`${def.name} must be a number, not "${text}"`);
        continue;
      }
      clean[def.name] = n;
    } else if (def.type === 'SELECT') {
      const option = def.options.find((o) => o.toLowerCase() === text.toLowerCase());
      if (!option) {
        problems.push(`${def.name} must be one of: ${def.options.join(', ')} (not "${text}")`);
        continue;
      }
      clean[def.name] = option;
    } else {
      clean[def.name] = text.slice(0, 200);
    }
  }
  for (const def of definitions) {
    if (
      def.isRequired &&
      clean[def.name] === undefined &&
      !problems.some((p) => p.startsWith(def.name))
    )
      problems.push(`${def.name} is required for ${categoryName}`);
  }
  return { values: clean, problems };
}

/** "Shape: Round; Diameter (in): 18" → { Shape: 'Round', 'Diameter (in)': '18' }. */
export function parseDetails(text: string): {
  values: Record<string, string>;
  problems: string[];
} {
  const values: Record<string, string> = {};
  const problems: string[] = [];
  for (const part of text.split(/[;\n]/)) {
    if (part.trim() === '') continue;
    const colon = part.indexOf(':');
    if (colon <= 0) {
      problems.push(`Details: write "Name: value", separated by ";" (not "${part.trim()}")`);
      continue;
    }
    values[part.slice(0, colon).trim()] = part.slice(colon + 1).trim();
  }
  return { values, problems };
}
