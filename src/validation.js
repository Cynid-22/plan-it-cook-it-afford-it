import { InvalidPlanError, sanitizePlan } from "./plan.js";

export const MEAL_TYPES = ["breakfast", "lunch", "dinner", "snack"];
export const EQUIPMENT = [
  "stovetop",
  "oven",
  "microwave",
  "air fryer",
  "toaster oven",
  "rice cooker",
  "slow cooker",
  "pressure cooker",
  "blender",
  "electric kettle",
];
export const SWAP_REASONS = {
  too_expensive: "it costs too much",
  dislike: "the student does not like it",
  allergy: "it contains something the student is allergic to or avoids",
  missing_equipment: "the student does not have the equipment it needs",
  other: "the student wants something different",
};

export const INPUT_LIMITS = {
  minBudget: 5,
  maxBudget: 500,
  maxItemLength: 60,
  maxIngredients: 60,
  maxSeasonings: 40,
  maxDietaryNeeds: 10,
  maxAllergies: 15,
  maxNoteLength: 200,
};

const SAFE_TEXT_PATTERN = /^[\p{L}\p{N}\p{Zs}'.,&()/%+-]+$/u;
const RECIPE_ID_PATTERN = /^[A-Za-z0-9_-]{1,16}$/;
const PLAN_REQUEST_FIELDS = [
  "budget",
  "ingredients",
  "seasonings",
  "mealTypes",
  "equipment",
  "dietaryNeeds",
  "allergies",
  "ageConfirmed",
  "consent",
];
const SWAP_REQUEST_FIELDS = ["preferences", "plan", "recipeId", "reason", "note"];

export class ValidationError extends Error {}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rejectUnknownFields(body, allowedFields, label) {
  if (!isPlainObject(body)) throw new ValidationError(`${label} must be a JSON object.`);
  const unknownField = Object.keys(body).find((field) => !allowedFields.includes(field));
  if (unknownField !== undefined) throw new ValidationError(`${label} has an unexpected field.`);
}

function cleanText(value, fieldName, maxLength) {
  if (typeof value !== "string") throw new ValidationError(`${fieldName} must be text.`);
  const trimmed = value.trim().replace(/\s+/g, " ");
  if (trimmed.length > maxLength) {
    throw new ValidationError(`Each entry in ${fieldName} must be ${maxLength} characters or fewer.`);
  }
  if (trimmed && !SAFE_TEXT_PATTERN.test(trimmed)) {
    throw new ValidationError(`${fieldName} may only contain letters, numbers, spaces and basic punctuation.`);
  }
  return trimmed;
}

function cleanTextList(value, fieldName, maxItems) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${fieldName} must be a list.`);
  if (value.length > maxItems) throw new ValidationError(`${fieldName} can have at most ${maxItems} entries.`);
  const cleaned = value.map((item) => cleanText(item, fieldName, INPUT_LIMITS.maxItemLength)).filter(Boolean);
  return [...new Set(cleaned.map((item) => item.toLowerCase()))];
}

function cleanChoiceList(value, fieldName, allowedChoices) {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ValidationError(`Pick at least one option for ${fieldName}.`);
  }
  if (value.length > allowedChoices.length || value.some((choice) => !allowedChoices.includes(choice))) {
    throw new ValidationError(`${fieldName} contains an option that is not allowed.`);
  }
  return [...new Set(value)];
}

function cleanBudget(value) {
  if (typeof value !== "number" || !Number.isFinite(value)) throw new ValidationError("Budget must be a number.");
  if (value < INPUT_LIMITS.minBudget || value > INPUT_LIMITS.maxBudget) {
    throw new ValidationError(`Budget must be between $${INPUT_LIMITS.minBudget} and $${INPUT_LIMITS.maxBudget}.`);
  }
  return Math.round(value * 100) / 100;
}

export function validatePlanRequest(body) {
  rejectUnknownFields(body, PLAN_REQUEST_FIELDS, "The request");
  if (body.ageConfirmed !== true) {
    throw new ValidationError("You must confirm you are 18 or older and outside the EEA, Switzerland and the UK.");
  }
  if (body.consent !== true) {
    throw new ValidationError("You must agree to sending your answers to Google's Gemini API.");
  }
  return {
    ageConfirmed: true,
    consent: true,
    budget: cleanBudget(body.budget),
    ingredients: cleanTextList(body.ingredients, "ingredients", INPUT_LIMITS.maxIngredients),
    seasonings: cleanTextList(body.seasonings, "seasonings", INPUT_LIMITS.maxSeasonings),
    mealTypes: cleanChoiceList(body.mealTypes, "meal types", MEAL_TYPES),
    equipment: cleanChoiceList(body.equipment, "kitchen equipment", EQUIPMENT),
    dietaryNeeds: cleanTextList(body.dietaryNeeds, "dietary needs", INPUT_LIMITS.maxDietaryNeeds),
    allergies: cleanTextList(body.allergies, "allergies", INPUT_LIMITS.maxAllergies),
  };
}

export function validateSwapRequest(body) {
  rejectUnknownFields(body, SWAP_REQUEST_FIELDS, "The request");
  const preferences = validatePlanRequest(body.preferences);

  let plan;
  try {
    plan = sanitizePlan(body.plan);
  } catch (error) {
    if (error instanceof InvalidPlanError) throw new ValidationError("The current plan could not be read. Generate a new plan.");
    throw error;
  }

  if (typeof body.recipeId !== "string" || !RECIPE_ID_PATTERN.test(body.recipeId)) {
    throw new ValidationError("Recipe id is invalid.");
  }
  if (!plan.recipes.some((recipe) => recipe.id === body.recipeId)) {
    throw new ValidationError("That recipe is not part of the current plan.");
  }
  if (!Object.hasOwn(SWAP_REASONS, body.reason)) throw new ValidationError("Pick a reason for the swap.");

  const note = body.note === undefined ? "" : cleanText(body.note, "note", INPUT_LIMITS.maxNoteLength);

  return { preferences, plan, recipeId: body.recipeId, reason: body.reason, note };
}
