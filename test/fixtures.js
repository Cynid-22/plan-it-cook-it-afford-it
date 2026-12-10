const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export const XSS_PAYLOAD = '<img src=x onerror="document.title=\'pwned\'">';

export function makeRecipe(id, overrides = {}) {
  return {
    id,
    name: `Recipe ${id}`,
    servings: 4,
    prepMinutes: 10,
    cookMinutes: 20,
    equipment: ["stovetop"],
    ingredients: [
      { item: "rice", quantity: "2 cups", onHand: true },
      { item: "frozen broccoli", quantity: "1 bag", onHand: false },
    ],
    steps: ["Cook the rice.", "Steam the broccoli."],
    substitutions: [{ missing: "fresh garlic", useInstead: "garlic powder", note: "Milder flavor." }],
    allergens: [],
    foodSafety: ["Refrigerate leftovers within 2 hours."],
    ...overrides,
  };
}

export function makeSamplePlan() {
  return {
    summary: "A cheap week of rice bowls.",
    days: DAY_NAMES.map((day) => ({
      day,
      meals: [
        { mealType: "breakfast", recipeId: "r1" },
        { mealType: "dinner", recipeId: "r2" },
      ],
    })),
    recipes: [
      makeRecipe("r1", {
        name: "Peanut Butter Oatmeal",
        ingredients: [{ item: "peanut butter", quantity: "2 tbsp", onHand: false }],
      }),
      makeRecipe("r2", { name: `Rice Bowl ${XSS_PAYLOAD}` }),
    ],
    groceryList: [
      { item: "frozen broccoli", quantity: "2 bags", category: "Frozen", estimatedCost: 3.5 },
      { item: "peanut butter", quantity: "1 jar", category: "Pantry", estimatedCost: 2.25 },
    ],
    prepSchedule: [{ day: "Sunday", tasks: ["Cook a big pot of rice."] }],
  };
}

export function makePreferences(overrides = {}) {
  return {
    budget: 40,
    ingredients: ["rice", "eggs"],
    seasonings: ["salt"],
    mealTypes: ["breakfast", "dinner"],
    equipment: ["stovetop", "microwave"],
    dietaryNeeds: [],
    allergies: ["peanuts"],
    ageConfirmed: true,
    consent: true,
    ...overrides,
  };
}
