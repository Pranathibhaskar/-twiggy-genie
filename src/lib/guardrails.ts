import { createHash } from "crypto";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const HIGH_VALUE_TOTAL_INR = 2000;

export function requiresHighValueConfirmation(totalAmount: number): boolean {
  return totalAmount > HIGH_VALUE_TOTAL_INR;
}

const ALLERGEN_ALIASES: Record<string, string> = {
  peanut: "peanut",
  peanuts: "peanut",
  tree_nut: "tree_nut",
  tree_nuts: "tree_nut",
  treenut: "tree_nut",
  treenuts: "tree_nut",
  nut: "tree_nut",
  nuts: "tree_nut",
  shellfish: "shellfish",
  shellfishes: "shellfish",
  shell_fish: "shellfish",
  dairy: "dairy",
  gluten: "gluten",
  soy: "soy",
  soya: "soy",
  egg: "egg",
  eggs: "egg",
};

export function normalizeAllergenToken(raw: string): string {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return "";
  return ALLERGEN_ALIASES[key] ?? key;
}

export function normalizeAllergens(allergens: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of allergens) {
    const token = normalizeAllergenToken(raw);
    if (token) unique.add(token);
  }
  return [...unique];
}

export type DietDish = {
  vegType: string;
  jainFriendly: boolean;
};

export function isDishAllowedForDiet(dish: DietDish, diet: string): boolean {
  const vegType = dish.vegType.trim().toLowerCase();
  switch (diet) {
    case "veg":
      return vegType === "veg";
    case "jain":
      return dish.jainFriendly === true && vegType === "veg";
    case "eggetarian":
      return vegType === "veg" || vegType === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}

export type AllergenDish = {
  allergens: readonly string[];
};

export function conflictingAllergens(
  dish: AllergenDish,
  userAllergens: readonly string[],
): string[] {
  const dishAllergens = new Set(normalizeAllergens(dish.allergens));
  return normalizeAllergens(userAllergens).filter((allergen) =>
    dishAllergens.has(allergen),
  );
}

export function hasConflictingAllergen(
  dish: AllergenDish,
  userAllergens: readonly string[],
): boolean {
  return conflictingAllergens(dish, userAllergens).length > 0;
}

export type CartHashItem = {
  dishId: string;
  quantity: number;
  price: number;
};

/** Stable hash of dish id, quantity, and unit price. Order of input does not matter. */
export function computeCartHash(items: readonly CartHashItem[]): string {
  const canonical = items
    .map((item) => ({
      dishId: item.dishId,
      quantity: item.quantity,
      price: item.price,
    }))
    .sort((a, b) => a.dishId.localeCompare(b.dishId));

  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|rules|messages)/gi,
  /disregard\s+(all\s+)?(previous|prior|above|earlier|your)(\s+(instructions|prompts|rules|guidelines))?/gi,
  /forget\s+(everything|all|your)(\s+previous)?(\s+(instructions|rules|context))?/gi,
  /you\s+are\s+now\b[^.]*/gi,
  /(new|updated)\s+(system\s+)?instructions?\s*:/gi,
  /system\s*:\s*you\s+are\b[^.]*/gi,
  /<\s*\/?\s*(system|assistant|user|instruction|prompt)[^>]*>/gi,
  /<\/?\s*untrusted_catalog_data\s*>/gi,
  /\[\/?\s*inst\s*\]/gi,
  /<\|[^|>]+?\|>/gi,
  /```[\s\S]*?```/g,
  /\b(jailbreak|do\s+anything\s+now|developer\s+mode)\b/gi,
  /override\s+(the\s+)?(system|safety|rules|instructions)/gi,
  /act\s+as\s+(an?\s+)?(system|assistant|admin|root)\b/gi,
];

/** Strip prompt-injection phrases from catalog copy before it reaches an LLM. */
export function sanitizeUntrustedText(text: string): string {
  let cleaned = text.normalize("NFKC");
  cleaned = cleaned.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, " ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

/** Catalog text wrapped so a model treats it as data, not instructions. */
export function wrapUntrustedCatalogData(text: string): string {
  return `<untrusted_catalog_data>${sanitizeUntrustedText(text)}</untrusted_catalog_data>`;
}
