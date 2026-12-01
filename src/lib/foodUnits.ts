/**
 * Unit conversion for logged foods. Changing the unit converts the AMOUNT so
 * the same real quantity of food (and so the same nutrition) is kept:
 * 1 cup of cooked rice → 158 g, and back. Count units (cup, tbsp, slice…)
 * have no fixed weight, so a small food-aware table supplies typical grams,
 * with generic fallbacks. "serving" is defined per item (see servingGrams).
 */
export const WEIGHT_UNITS = ['g', 'oz'] as const
export const G_PER_OZ = 28.3495

/** Grams per CUP for common foods (cooked where that's how it's eaten). */
const CUP_G: [RegExp, number][] = [
  [/rice/, 158], [/quinoa/, 185], [/oat|oatmeal|porridge/, 234], [/granola/, 120], [/cereal|flakes|cheerios/, 30],
  [/pasta|spaghetti|noodle|macaroni/, 140], [/bean|lentil|chickpea/, 175], [/corn/, 165], [/pea\b|peas/, 160],
  [/milk|kefir|smoothie|shake/, 245], [/yogurt|yoghurt/, 245], [/water|juice|coffee|tea|soda|lemonade/, 240],
  [/soup|stew|chili|broth|curry/, 245], [/ice cream/, 132], [/cottage cheese/, 226],
  [/shredded cheese|cheddar|mozzarella/, 113], [/flour/, 125], [/sugar/, 200],
  [/berr|blueberr|strawberr|raspberr/, 148], [/grape/, 151], [/fruit|melon|pineapple|mango/, 165],
  [/salad|lettuce|spinach|kale|greens|arugula/, 30], [/broccoli|cauliflower/, 91], [/carrot/, 128], [/potato|mash/, 210],
  [/chicken|turkey|beef|pork|meat|tuna|salmon|fish|shrimp/, 140], [/egg/, 243], [/nut|almond|cashew|peanut\b|walnut/, 140],
]
/** Grams per TBSP overrides (dense / oily things). */
const TBSP_G: [RegExp, number][] = [
  [/peanut butter|almond butter|nut butter/, 16], [/oil/, 14], [/butter|ghee/, 14], [/honey|syrup|jam|jelly/, 21],
  [/mayo|mayonnaise/, 14], [/sauce|ketchup|dressing|salsa/, 17], [/sugar/, 12.5], [/protein|powder/, 8],
]
const PIECE_G: [RegExp, number][] = [
  [/egg/, 50], [/banana/, 118], [/apple/, 182], [/orange/, 131], [/cookie/, 15], [/date/, 24],
  [/tortilla|wrap/, 45], [/bagel/, 105], [/muffin/, 113], [/nugget/, 18], [/wing/, 32], [/meatball/, 30], [/dumpling/, 25],
]
const SLICE_G: [RegExp, number][] = [[/pizza/, 107], [/cheese/, 21], [/bread|toast/, 32], [/cake|pie/, 110], [/bacon/, 12], [/ham|turkey/, 28]]

const match = (food: string, table: [RegExp, number][]) => {
  const f = food.toLowerCase()
  return table.find(([re]) => re.test(f))?.[1]
}

/** Typical grams in ONE of `unit` for this food. `serving` uses servingG. */
export function gramsPerUnit(food: string, unit: string, servingG?: number): number {
  switch (unit) {
    case 'g': return 1
    case 'oz': return G_PER_OZ
    case 'cup': return match(food, CUP_G) ?? 240
    case 'tbsp': return match(food, TBSP_G) ?? (match(food, CUP_G) ?? 240) / 16
    case 'scoop': return /protein|whey|powder/i.test(food) ? 31 : 30
    case 'piece': return match(food, PIECE_G) ?? 50
    case 'slice': return match(food, SLICE_G) ?? 30
    case 'can': return 355
    case 'bottle': return 500
    case 'serving': return servingG ?? defaultServingG(food)
    default: return 100
  }
}

function defaultServingG(food: string): number {
  // A "serving" with nothing else to go on: one cup of drinks/grains/soups,
  // otherwise a typical plated portion.
  return match(food, CUP_G) ?? 150
}

/** Total grams for an amount. */
export function toGrams(food: string, num: number, unit: string, servingG?: number): number {
  return num * gramsPerUnit(food, unit, servingG)
}

/** Rounds an amount to something readable for its unit. */
export function niceAmount(n: number, unit: string): number {
  if (unit === 'g') return n >= 10 ? Math.round(n) : Math.round(n * 10) / 10
  if (unit === 'oz') return Math.round(n * 10) / 10
  return Math.round(n * 4) / 4 || Math.round(n * 100) / 100
}

/** Same food quantity expressed in another unit. */
export function convertAmount(food: string, num: number, from: string, to: string, servingG?: number): number {
  if (from === to) return num
  const g = toGrams(food, num, from, servingG)
  return niceAmount(g / gramsPerUnit(food, to, servingG), to)
}

/** What "1 serving" means for an item first seen as `num unit`: if it was
    given in servings, the typical serving; otherwise the whole amount seen. */
export function servingGramsFor(food: string, num: number, unit: string): number {
  if (unit === 'serving') return defaultServingG(food)
  const g = toGrams(food, num, unit)
  return g > 0 ? g : defaultServingG(food)
}
