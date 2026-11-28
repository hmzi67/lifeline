/** Units the Diet editor offers for an ingredient's amount. */
export const UNITS = ['piece', 'grams', 'ml', 'cup', 'tbsp', 'tsp', 'slice', 'oz', 'kg', 'lb'];

/** Other spellings of those units: AI-made plans write "120 g". */
const UNIT_ALIASES: Record<string, string> = { g: 'grams', gram: 'grams' };

export interface RecipeIngredient {
    id: number;
    name: string;
    quantity: string;
    unit: string;
}

/**
 * Splits a saved recipe back into ingredients and instructions (the reverse of the editor's
 * buildRecipeWithIngredients), so editing a plan doesn't nest "Instructions:" on every save:
 *   "Ingredients:\n- Oats: 50 grams\n- Milk: 1 cup\n\nInstructions:\nMix and serve."
 * AI-made recipes saved before 2026-11-28 have no "Instructions:" heading; their steps follow
 * the ingredient list after a blank line, and are kept as the instructions.
 */
export const parseRecipe = (recipe: string | null | undefined): { ingredients: RecipeIngredient[]; instructions: string } => {
    const text = (recipe || '').replace(/\r\n/g, '\n');
    if (!text.startsWith('Ingredients:\n')) {
        return { ingredients: [], instructions: text.startsWith('Instructions:\n') ? text.slice('Instructions:\n'.length) : text };
    }
    const body = text.slice('Ingredients:\n'.length);
    const [ingredientBlock, ...rest] = body.includes('\n\nInstructions:\n')
        ? body.split('\n\nInstructions:\n')
        : body.split(/\n\n([\s\S]*)/).slice(0, 2);
    let id = Date.now();
    const ingredients = ingredientBlock.split('\n').filter(line => line.startsWith('- ')).map(line => {
        const [name, amount = ''] = line.slice(2).split(/:\s*/, 2);
        const parts = amount.trim().split(/\s+/);
        const last = parts.length > 1 ? parts[parts.length - 1].toLowerCase() : '';
        const unit = UNITS.includes(last) || UNIT_ALIASES[last] ? (parts.pop(), UNIT_ALIASES[last] ?? last) : 'grams';
        return { id: id++, name: name.trim(), quantity: parts.join(' '), unit };
    });
    return { ingredients, instructions: rest.join('\n\nInstructions:\n') };
};
