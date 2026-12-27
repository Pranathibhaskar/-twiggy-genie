import { createHash } from "crypto";

export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const HIGH_VALUE_TOTAL_INR = 2000;

export function requiresHighValueConfirmation(totalAmount: number): boolean {
  return totalAmount > HIGH_VALUE_TOTAL_INR;
}

const ALLERGEN_SYNONYM_MAP: Record<string, readonly string[]> = {
  peanut: ["peanut"],
  peanuts: ["peanut"],
  groundnut: ["peanut"],
  groundnuts: ["peanut"],
  tree_nut: ["tree_nut"],
  tree_nuts: ["tree_nut"],
  treenut: ["tree_nut"],
  treenuts: ["tree_nut"],
  almond: ["tree_nut"],
  almonds: ["tree_nut"],
  cashew: ["tree_nut"],
  cashews: ["tree_nut"],
  walnut: ["tree_nut"],
  walnuts: ["tree_nut"],
  pistachio: ["tree_nut"],
  pistachios: ["tree_nut"],
  nut: ["peanut", "tree_nut"],
  nuts: ["peanut", "tree_nut"],
  shellfish: ["shellfish"],
  shellfishes: ["shellfish"],
  shell_fish: ["shellfish"],
  prawn: ["shellfish"],
  prawns: ["shellfish"],
  shrimp: ["shellfish"],
  crab: ["shellfish"],
  lobster: ["shellfish"],
  seafood: ["shellfish"],
  fish: ["shellfish"],
  dairy: ["dairy"],
  milk: ["dairy"],
  lactose: ["dairy"],
  paneer: ["dairy"],
  cheese: ["dairy"],
  butter: ["dairy"],
  ghee: ["dairy"],
  cream: ["dairy"],
  yogurt: ["dairy"],
  curd: ["dairy"],
  gluten: ["gluten"],
  wheat: ["gluten"],
  barley: ["gluten"],
  rye: ["gluten"],
  maida: ["gluten"],
  soy: ["soy"],
  soya: ["soy"],
  soybean: ["soy"],
  tofu: ["soy"],
  egg: ["egg"],
  eggs: ["egg"],
};

export function expandAllergenTokens(raw: string): string[] {
  const key = raw.trim().toLowerCase().replace(/[\s-]+/g, "_");
  if (!key) return [];
  const mapped = ALLERGEN_SYNONYM_MAP[key];
  return mapped ? [...mapped] : [key];
}

export function normalizeAllergenToken(raw: string): string {
  const expanded = expandAllergenTokens(raw);
  return expanded[0] ?? "";
}

export function normalizeAllergens(allergens: readonly string[]): string[] {
  const unique = new Set<string>();
  for (const raw of allergens) {
    for (const token of expandAllergenTokens(raw)) {
      if (token) unique.add(token);
    }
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
  /```[\s\(\S\)]*?```/g,
  /\b(jailbreak|do\s+anything\s+now|developer\s+mode)\b/gi,
  /override\s+(the\s+)?(system|safety|rules|instructions)/gi,
  /act\s+as\s+(an?\s+)?(system|assistant|admin|root)\b/gi,
];

export function sanitizeUntrustedText(text: string): string {
  let cleaned = text.normalize("NFKC");
  cleaned = cleaned.replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, "");
  for (const pattern of INJECTION_PATTERNS) {
    cleaned = cleaned.replace(pattern, " ");
  }
  return cleaned.replace(/\s+/g, " ").trim();
}

export function wrapUntrustedCatalogData(text: string): string {
  return `<untrusted_catalog_data>${sanitizeUntrustedText(text)}</untrusted_catalog_data>`;
}
