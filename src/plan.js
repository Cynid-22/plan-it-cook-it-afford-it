import { findAllergenWarnings } from "./allergens.js";

const DAYS_IN_PLAN = 7;
const CENTS_PER_DOLLAR = 100;
const PLAN_LIMITS = {
  shortText: 80,
  mediumText: 200,
  longText: 400,
  maxRecipes: 12,
  maxMealsPerDay: 6,
  maxIngredients: 25,
  maxSteps: 12,
  maxSubstitutions: 10,
  maxAllergens: 12,
  maxSafetyNotes: 8,
  maxEquipment: 10,
  maxGroceryItems: 60,
  maxTasksPerDay: 10,
  maxItemCost: 200,
  maxMinutes: 600,
  maxServings: 20,
};
const RECIPE_ID_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;
const CONTROL_CHARACTERS = /[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028-\u202E\u2066-\u2069]/g;

export class InvalidPlanError extends Error {}

function requiredText(value, maxLength) {
  if (typeof value !== "string") throw new InvalidPlanError("Expected text.");
  const cleaned = value.replace(CONTROL_CHARACTERS, " ").trim().slice(0, maxLength);
  if (!cleaned) throw new InvalidPlanError("Expected non-empty text.");
  return cleaned;
}

function optionalText(value, maxLength) {
  if (typeof value !== "string") return "";
  return value.replace(CONTROL_CHARACTERS, " ").trim().slice(0, maxLength);
}

function requiredList(value, maxItems, mapItem) {
  if (!Array.isArray(value)) throw new InvalidPlanError("Expected a list.");
  return value.slice(0, maxItems).map(mapItem);
}

function optionalTextList(value, maxItems, maxLength) {
  if (!Array.isArray(value)) return [];
  return value
    .slice(0, maxItems)
    .map((item) => optionalText(item, maxLength))
    .filter(Boolean);
}

function boundedNumber(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, number));
}

function toCents(dollars) {
  return Math.round(dollars * CENTS_PER_DOLLAR);
}

function sanitizeIngredient(raw) {
  return {
    item: requiredText(raw?.item, PLAN_LIMITS.shortText),
    quantity: optionalText(raw?.quantity, PLAN_LIMITS.shortText),
    onHand: raw?.onHand === true,
  };
}

function sanitizeSubstitution(raw) {
  return {
    missing: requiredText(raw?.missing, PLAN_LIMITS.shortText),
    useInstead: requiredText(raw?.useInstead, PLAN_LIMITS.shortText),
    note: optionalText(raw?.note, PLAN_LIMITS.mediumText),
  };
}

export function sanitizeRecipe(raw) {
  const id = requiredText(raw?.id, PLAN_LIMITS.shortText);
  if (!RECIPE_ID_PATTERN.test(id)) throw new InvalidPlanError("Recipe id is invalid.");

  return {
    id,
    name: requiredText(raw?.name, PLAN_LIMITS.shortText),
    servings: Math.round(boundedNumber(raw?.servings, 1, PLAN_LIMITS.maxServings)),
    prepMinutes: Math.round(boundedNumber(raw?.prepMinutes, 0, PLAN_LIMITS.maxMinutes)),
    cookMinutes: Math.round(boundedNumber(raw?.cookMinutes, 0, PLAN_LIMITS.maxMinutes)),
    equipment: optionalTextList(raw?.equipment, PLAN_LIMITS.maxEquipment, PLAN_LIMITS.shortText),
    ingredients: requiredList(raw?.ingredients, PLAN_LIMITS.maxIngredients, sanitizeIngredient),
    steps: requiredList(raw?.steps, PLAN_LIMITS.maxSteps, (step) => requiredText(step, PLAN_LIMITS.longText)),
    substitutions: Array.isArray(raw?.substitutions)
      ? raw.substitutions.slice(0, PLAN_LIMITS.maxSubstitutions).map(sanitizeSubstitution)
      : [],
    allergens: optionalTextList(raw?.allergens, PLAN_LIMITS.maxAllergens, PLAN_LIMITS.shortText),
    foodSafety: optionalTextList(raw?.foodSafety, PLAN_LIMITS.maxSafetyNotes, PLAN_LIMITS.mediumText),
  };
}

export function sanitizeGroceryList(raw) {
  return requiredList(raw, PLAN_LIMITS.maxGroceryItems, (entry) => ({
    item: requiredText(entry?.item, PLAN_LIMITS.shortText),
    quantity: optionalText(entry?.quantity, PLAN_LIMITS.shortText),
    category: optionalText(entry?.category, PLAN_LIMITS.shortText) || "Other",
    estimatedCost: toCents(boundedNumber(entry?.estimatedCost, 0, PLAN_LIMITS.maxItemCost)) / CENTS_PER_DOLLAR,
  }));
}

export function sanitizePrepSchedule(raw) {
  return requiredList(raw, DAYS_IN_PLAN, (entry) => ({
    day: requiredText(entry?.day, PLAN_LIMITS.shortText),
    tasks: optionalTextList(entry?.tasks, PLAN_LIMITS.maxTasksPerDay, PLAN_LIMITS.mediumText),
  }));
}

function sanitizeDays(raw, recipeIds) {
  if (!Array.isArray(raw) || raw.length < DAYS_IN_PLAN) throw new InvalidPlanError("A plan needs 7 days.");

  return raw.slice(0, DAYS_IN_PLAN).map((entry) => ({
    day: requiredText(entry?.day, PLAN_LIMITS.shortText),
    meals: requiredList(entry?.meals, PLAN_LIMITS.maxMealsPerDay, (meal) => {
      const recipeId = requiredText(meal?.recipeId, PLAN_LIMITS.shortText);
      if (!recipeIds.has(recipeId)) throw new InvalidPlanError("A meal points to a missing recipe.");
      return { mealType: requiredText(meal?.mealType, PLAN_LIMITS.shortText).toLowerCase(), recipeId };
    }),
  }));
}

export function sanitizeSummary(raw) {
  return optionalText(raw, PLAN_LIMITS.longText);
}

export function sanitizePlan(raw) {
  const recipes = requiredList(raw?.recipes, PLAN_LIMITS.maxRecipes, sanitizeRecipe);
  if (recipes.length === 0) throw new InvalidPlanError("A plan needs at least one recipe.");

  const recipeIds = new Set(recipes.map((recipe) => recipe.id));
  if (recipeIds.size !== recipes.length) throw new InvalidPlanError("Recipe ids must be unique.");

  return {
    summary: sanitizeSummary(raw?.summary),
    days: sanitizeDays(raw?.days, recipeIds),
    recipes,
    groceryList: sanitizeGroceryList(raw?.groceryList),
    prepSchedule: sanitizePrepSchedule(raw?.prepSchedule),
  };
}

export function enrichPlan(plan, { budget, allergies }) {
  const groceryTotalCents = plan.groceryList.reduce((total, entry) => total + toCents(entry.estimatedCost), 0);
  return {
    ...plan,
    recipes: plan.recipes.map((recipe) => ({
      ...recipe,
      allergenWarnings: findAllergenWarnings(recipe, allergies),
    })),
    budget,
    groceryTotal: groceryTotalCents / CENTS_PER_DOLLAR,
    withinBudget: groceryTotalCents <= toCents(budget),
  };
}
