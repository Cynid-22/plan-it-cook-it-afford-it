const RELATED_INGREDIENTS = {
  milk: ["milk", "dairy", "cheese", "butter", "cream", "yogurt", "whey", "casein", "ghee", "parmesan", "mozzarella", "cheddar"],
  dairy: ["milk", "dairy", "cheese", "butter", "cream", "yogurt", "whey", "casein", "ghee", "parmesan", "mozzarella", "cheddar"],
  lactose: ["milk", "cheese", "butter", "cream", "yogurt", "whey"],
  egg: ["egg", "mayonnaise", "mayo", "meringue", "aioli"],
  wheat: ["wheat", "flour", "bread", "pasta", "noodle", "tortilla", "couscous", "breadcrumb", "cracker", "soy sauce", "seitan"],
  gluten: ["wheat", "flour", "bread", "pasta", "noodle", "tortilla", "couscous", "breadcrumb", "cracker", "soy sauce", "seitan", "barley", "rye"],
  peanut: ["peanut"],
  "tree nut": ["almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "brazil nut", "pine nut", "nutella"],
  nut: ["peanut", "almond", "walnut", "cashew", "pecan", "pistachio", "hazelnut", "macadamia", "brazil nut", "pine nut", "nutella"],
  soy: ["soy", "tofu", "edamame", "tempeh", "miso"],
  fish: ["fish", "salmon", "tuna", "cod", "tilapia", "anchovy", "sardine", "trout", "pollock", "worcestershire"],
  shellfish: ["shellfish", "shrimp", "crab", "lobster", "clam", "mussel", "scallop", "oyster", "crawfish", "prawn"],
  sesame: ["sesame", "tahini", "hummus"],
};

const PLURAL_SUFFIX = /(es|s)$/;

function searchTermsFor(allergy) {
  const normalized = allergy.toLowerCase().trim();
  const singular = normalized.replace(PLURAL_SUFFIX, "");
  const relatedTerms = RELATED_INGREDIENTS[normalized] ?? RELATED_INGREDIENTS[singular] ?? [];
  return [...new Set([normalized, singular, ...relatedTerms].filter((term) => term.length > 1))];
}

export function findAllergenWarnings(recipe, allergies) {
  const textsToCheck = [
    recipe.name,
    ...recipe.ingredients.map((ingredient) => ingredient.item),
    ...recipe.allergens.map((allergen) => `${allergen} (listed allergen)`),
  ];
  const warnings = [];
  for (const allergy of allergies) {
    const searchTerms = searchTermsFor(allergy);
    const matchedText = textsToCheck.find((text) => {
      const lowered = text.toLowerCase();
      return searchTerms.some((term) => lowered.includes(term));
    });
    if (matchedText) warnings.push({ allergy, matchedIngredient: matchedText });
  }
  return warnings;
}
