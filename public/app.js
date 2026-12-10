const DAYS_IN_PLAN = 7;
const MIN_BUDGET = 5;
const MAX_BUDGET = 500;
const MAX_ITEM_LENGTH = 60;
const LIST_LIMITS = { ingredients: 60, seasonings: 40, dietaryNeeds: 10, allergies: 15 };
const SAFE_TEXT_PATTERN = /^[\p{L}\p{N}\p{Zs}'.,&()/%+-]+$/u;
const LIST_SEPARATOR = /[,\n;]+/;
const REQUEST_TIMEOUT_MS = 6 * 60 * 1000;
const SWAP_REASONS = [
  ["too_expensive", "Too expensive"],
  ["dislike", "I don't like it"],
  ["allergy", "Allergy or food I avoid"],
  ["missing_equipment", "I don't have the equipment"],
  ["other", "Something else"],
];
const MEAL_TYPE_ORDER = ["breakfast", "lunch", "dinner", "snack"];
const ONE_SECOND_MS = 1000;
const SLOW_REQUEST_SECONDS = 60;
const GENERATE_LABEL = "Build my 7-day plan";
const GENERATING_LABEL = "Building your plan\u2026";
const EXAMPLE_LISTS = {
  ingredients: {
    "dorm-pantry": ["instant ramen", "rice", "canned black beans", "peanut butter", "bread", "eggs", "frozen mixed vegetables", "oats"],
    "fridge-leftovers": ["half an onion", "2 carrots", "cheddar cheese", "tortillas", "leftover rotisserie chicken", "spinach", "milk"],
    vegetarian: ["dried lentils", "chickpeas", "pasta", "canned tomatoes", "potatoes", "frozen peas", "tofu", "bananas"],
  },
  seasonings: {
    basics: ["salt", "black pepper", "garlic powder", "olive oil"],
    "soy-and-ginger": ["soy sauce", "sesame oil", "sriracha", "ginger paste", "rice vinegar"],
    "tex-mex": ["chili powder", "cumin", "paprika", "hot sauce", "lime juice"],
  },
};
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const currencyFormatter = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

const state = { preferences: null, plan: null, busy: false, elapsedTimer: null };

const elements = {
  form: document.getElementById("planner-form"),
  plannerTitle: document.getElementById("planner-title"),
  resultsTitle: document.getElementById("results-title"),
  budget: document.getElementById("budget"),
  ingredients: document.getElementById("ingredients"),
  seasonings: document.getElementById("seasonings"),
  dietaryNeeds: document.getElementById("dietary-needs"),
  allergies: document.getElementById("allergies"),
  ageConfirmed: document.getElementById("age-confirmed"),
  consent: document.getElementById("consent"),
  planner: document.getElementById("planner"),
  generateButton: document.getElementById("generate-button"),
  mealCount: document.getElementById("meal-count"),
  status: document.getElementById("status"),
  error: document.getElementById("error"),
  results: document.getElementById("results"),
  summary: document.getElementById("summary"),
  week: document.getElementById("week"),
  grocery: document.getElementById("grocery"),
  prep: document.getElementById("prep"),
  recipes: document.getElementById("recipes"),
  editButton: document.getElementById("edit-button"),
  printButton: document.getElementById("print-button"),
};

class InputError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}

function scrollBehavior() {
  return prefersReducedMotion.matches ? "auto" : "smooth";
}

function scrollToElement(element) {
  element?.scrollIntoView({ behavior: scrollBehavior(), block: "start" });
}

function clearInvalidFields() {
  for (const field of elements.form.querySelectorAll("[aria-invalid]")) {
    field.removeAttribute("aria-invalid");
    field.removeAttribute("aria-describedby");
  }
}

function markInvalidField(field) {
  field.setAttribute("aria-invalid", "true");
  field.setAttribute("aria-describedby", "error");
  field.focus();
}

function el(tagName, options = {}, children = []) {
  const element = document.createElement(tagName);
  if (options.className) element.className = options.className;
  if (options.text !== undefined) element.textContent = String(options.text);
  for (const [name, value] of Object.entries(options.attributes ?? {})) element.setAttribute(name, String(value));
  for (const child of children) if (child) element.append(child);
  return element;
}

function capitalize(text) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function formatMoney(amount) {
  return currencyFormatter.format(amount);
}

function showStatus(message) {
  elements.status.textContent = message;
  elements.status.hidden = !message;
}

function loadingSpinner() {
  return el("span", { className: "spinner", attributes: { "aria-hidden": "true" } });
}

function showLoading(message, slowMessage) {
  const startedAt = Date.now();
  const messageText = el("span", { text: message });
  const elapsedText = el("span", { className: "elapsed", attributes: { "aria-hidden": "true" } });
  const updateElapsed = () => {
    const seconds = Math.floor((Date.now() - startedAt) / ONE_SECOND_MS);
    elapsedText.textContent = `${seconds}\u00a0s`;
    if (slowMessage && seconds >= SLOW_REQUEST_SECONDS && messageText.textContent !== slowMessage) {
      messageText.textContent = slowMessage;
    }
  };
  updateElapsed();
  elements.status.replaceChildren(loadingSpinner(), messageText, elapsedText);
  elements.status.hidden = false;
  elements.status.scrollIntoView({ behavior: scrollBehavior(), block: "nearest" });
  clearInterval(state.elapsedTimer);
  state.elapsedTimer = setInterval(updateElapsed, ONE_SECOND_MS);
}

function hideLoading() {
  clearInterval(state.elapsedTimer);
  state.elapsedTimer = null;
  showStatus("");
}

function showError(message) {
  elements.error.textContent = message;
  elements.error.hidden = !message;
  if (message) elements.error.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
}

function parseList(field, fieldLabel, maxItems) {
  const rawText = field.value;
  const items = [...new Set(rawText.split(LIST_SEPARATOR).map((item) => item.trim().replace(/\s+/g, " ")).filter(Boolean))];
  if (items.length > maxItems) throw new InputError(`Please list at most ${maxItems} ${fieldLabel}.`, field);
  for (const item of items) {
    if (item.length > MAX_ITEM_LENGTH) throw new InputError(`"${item.slice(0, 20)}..." in ${fieldLabel} is too long.`, field);
    if (!SAFE_TEXT_PATTERN.test(item)) {
      throw new InputError(`${capitalize(fieldLabel)} can only use letters, numbers, spaces and basic punctuation.`, field);
    }
  }
  return items;
}

function checkedValues(name) {
  return [...elements.form.querySelectorAll(`input[name="${name}"]:checked`)].map((input) => input.value);
}

function firstChoice(name) {
  return elements.form.querySelector(`input[name="${name}"]`);
}

function readPreferences() {
  const budget = Number(elements.budget.value);
  if (!elements.budget.value || !Number.isFinite(budget) || budget < MIN_BUDGET || budget > MAX_BUDGET) {
    throw new InputError(`Enter a weekly budget between $${MIN_BUDGET} and $${MAX_BUDGET}.`, elements.budget);
  }
  const ingredients = parseList(elements.ingredients, "ingredients", LIST_LIMITS.ingredients);
  const seasonings = parseList(elements.seasonings, "seasonings", LIST_LIMITS.seasonings);
  const mealTypes = checkedValues("mealTypes");
  if (mealTypes.length === 0) throw new InputError("Pick at least one meal to plan.", firstChoice("mealTypes"));
  const equipment = checkedValues("equipment");
  if (equipment.length === 0) throw new InputError("Pick at least one piece of kitchen equipment.", firstChoice("equipment"));
  const dietaryNeeds = parseList(elements.dietaryNeeds, "dietary needs", LIST_LIMITS.dietaryNeeds);
  const allergies = parseList(elements.allergies, "allergies", LIST_LIMITS.allergies);
  if (!elements.ageConfirmed.checked) {
    throw new InputError(
      "You must be 18 or older and outside the European Economic Area, Switzerland and the United Kingdom to use this app.",
      elements.ageConfirmed,
    );
  }
  if (!elements.consent.checked) {
    throw new InputError("Please agree to sending your answers to Google's Gemini API before building a plan.", elements.consent);
  }

  return { budget, ingredients, seasonings, mealTypes, equipment, dietaryNeeds, allergies, ageConfirmed: true, consent: true };
}

async function postJson(path, body) {
  let response;
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
      credentials: "same-origin",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new Error("Could not reach the planner. Check that the server is still running and try again.");
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    const message = typeof data?.error === "string" ? data.error : "The planner could not finish this request.";
    throw new Error(message);
  }
  if (!data || typeof data.plan !== "object") throw new Error("The planner sent back an unexpected answer.");
  return data;
}

function setBusy(isBusy) {
  state.busy = isBusy;
  const button = elements.generateButton;
  button.setAttribute("aria-disabled", String(isBusy));
  button.toggleAttribute("aria-busy", isBusy);
  button.replaceChildren(...(isBusy ? [loadingSpinner(), document.createTextNode(GENERATING_LABEL)] : [GENERATE_LABEL]));
  for (const button of document.querySelectorAll("[data-swap-button]")) button.disabled = isBusy;
}

function updateMealCount() {
  const mealsPerDay = checkedValues("mealTypes").length;
  elements.mealCount.textContent = mealsPerDay
    ? `${mealsPerDay} meal${mealsPerDay === 1 ? "" : "s"} a day, ${mealsPerDay * DAYS_IN_PLAN} meals for the week.`
    : "Pick at least one meal.";
}

function recipeElementId(recipeId) {
  return `recipe-${recipeId}`;
}

function renderSummary(plan) {
  const overBudget = !plan.withinBudget;
  const meter = el("meter", {
    attributes: {
      min: 0,
      max: plan.budget,
      low: plan.budget * 0.8,
      high: plan.budget,
      optimum: 0,
      value: Math.min(plan.groceryTotal, plan.budget),
      "aria-label": "Grocery total compared with budget",
    },
  });
  elements.summary.replaceChildren(
    el("div", { className: "budget" }, [
      el("p", { className: "figure", text: formatMoney(plan.groceryTotal) }),
      el("p", { className: "figure-caption", text: `estimated groceries of your ${formatMoney(plan.budget)} budget` }),
      meter,
      el("p", {
        className: overBudget ? "badge badge-warning" : "badge badge-ok",
        text: overBudget ? "Over budget. Try swapping the priciest recipe." : "Within budget",
      }),
    ]),
    el("div", { className: "summary-text" }, [
      el("p", { className: "lead", text: plan.summary || "Here is your plan for the week." }),
      el("p", { className: "hint", text: "Prices are AI estimates for a typical US discount grocery store and will vary." }),
    ]),
  );
}

function sortMeals(meals) {
  return [...meals].sort((first, second) => {
    const firstIndex = MEAL_TYPE_ORDER.indexOf(first.mealType);
    const secondIndex = MEAL_TYPE_ORDER.indexOf(second.mealType);
    return (firstIndex === -1 ? MEAL_TYPE_ORDER.length : firstIndex) - (secondIndex === -1 ? MEAL_TYPE_ORDER.length : secondIndex);
  });
}

function renderWeek(plan) {
  const recipesById = new Map(plan.recipes.map((recipe) => [recipe.id, recipe]));
  const dayCards = plan.days.map((day) => {
    const mealItems = sortMeals(day.meals).map((meal) => {
      const recipe = recipesById.get(meal.recipeId);
      const jumpButton = el("button", { className: "link-button", text: recipe?.name ?? "Recipe", attributes: { type: "button" } });
      jumpButton.addEventListener("click", () => {
        const recipeCard = document.getElementById(recipeElementId(meal.recipeId));
        scrollToElement(recipeCard);
        recipeCard?.focus({ preventScroll: true });
      });
      return el("li", {}, [el("span", { className: "meal-type", text: capitalize(meal.mealType) }), jumpButton]);
    });
    return el("article", { className: "day" }, [el("h4", { text: day.day }), el("ul", {}, mealItems)]);
  });
  elements.week.replaceChildren(...dayCards);
}

function renderGrocery(plan) {
  if (plan.groceryList.length === 0) {
    elements.grocery.replaceChildren(el("p", { text: "Nothing to buy. Everything comes from what you already have." }));
    return;
  }
  const byCategory = new Map();
  for (const entry of plan.groceryList) {
    if (!byCategory.has(entry.category)) byCategory.set(entry.category, []);
    byCategory.get(entry.category).push(entry);
  }

  let checkboxCounter = 0;
  const groups = [...byCategory.entries()].map(([category, entries]) =>
    el("div", { className: "grocery-group" }, [
      el("h4", { text: category }),
      el(
        "ul",
        { className: "grocery-list" },
        entries.map((entry) => {
          checkboxCounter += 1;
          const checkboxId = `grocery-item-${checkboxCounter}`;
          return el("li", {}, [
            el("input", { attributes: { type: "checkbox", id: checkboxId } }),
            el("label", { attributes: { for: checkboxId } }, [
              el("span", { className: "grocery-name", text: entry.item }),
              el("span", { className: "grocery-quantity", text: entry.quantity }),
            ]),
            el("span", { className: "grocery-cost", text: formatMoney(entry.estimatedCost) }),
          ]);
        }),
      ),
    ]),
  );

  elements.grocery.replaceChildren(
    ...groups,
    el("p", { className: "grocery-total" }, [
      document.createTextNode("Estimated total: "),
      el("strong", { text: formatMoney(plan.groceryTotal) }),
    ]),
  );
}

function renderPrep(plan) {
  const dayBlocks = plan.prepSchedule.map((entry) =>
    el("div", { className: "prep-day" }, [
      el("h4", { text: entry.day }),
      entry.tasks.length
        ? el("ul", {}, entry.tasks.map((task) => el("li", { text: task })))
        : el("p", { className: "hint", text: "No prep needed." }),
    ]),
  );
  elements.prep.replaceChildren(...dayBlocks);
}

function renderList(title, items, className) {
  if (items.length === 0) return null;
  return el("div", { className }, [el("h5", { text: title }), el("ul", {}, items)]);
}

function renderSwapControls(recipe) {
  const selectId = `swap-reason-${recipe.id}`;
  const noteId = `swap-note-${recipe.id}`;
  const reasonSelect = el(
    "select",
    { attributes: { id: selectId } },
    SWAP_REASONS.map(([value, label]) => el("option", { text: label, attributes: { value } })),
  );
  const noteInput = el("input", {
    attributes: { id: noteId, type: "text", maxlength: 200, autocomplete: "off" },
  });
  const swapButton = el("button", { text: "Swap this recipe", attributes: { type: "button", "data-swap-button": "" } });
  swapButton.disabled = state.busy;
  swapButton.addEventListener("click", () => swapRecipe(recipe.id, reasonSelect.value, noteInput.value));

  return el("div", { className: "swap" }, [
    el("div", { className: "swap-field" }, [
      el("label", { text: "Why swap?", attributes: { for: selectId } }),
      reasonSelect,
    ]),
    el("div", { className: "swap-field swap-field-grow" }, [
      el("label", { text: "What would you like instead? (optional)", attributes: { for: noteId } }),
      noteInput,
    ]),
    swapButton,
  ]);
}

function renderRecipe(recipe, mealCount) {
  const warningBox = recipe.allergenWarnings.length
    ? el("div", { className: "allergen-alert", attributes: { role: "note" } }, [
        el("strong", { text: "Allergy check: " }),
        document.createTextNode(
          recipe.allergenWarnings.map((warning) => `${warning.allergy} (matched "${warning.matchedIngredient}")`).join("; ") +
            ". Our automatic check flagged this recipe. Swap it or verify every label before cooking.",
        ),
      ])
    : null;

  const ingredientItems = recipe.ingredients.map((ingredient) =>
    el("li", {}, [
      el("span", { text: ingredient.quantity ? `${ingredient.quantity} ${ingredient.item}` : ingredient.item }),
      ingredient.onHand ? el("span", { className: "tag", text: "have it" }) : null,
    ]),
  );
  const substitutionItems = recipe.substitutions.map((substitution) =>
    el("li", {
      text: `No ${substitution.missing}? Use ${substitution.useInstead}.${substitution.note ? ` ${substitution.note}` : ""}`,
    }),
  );

  const facts = [
    `${recipe.servings} serving${recipe.servings === 1 ? "" : "s"}`,
    `${recipe.prepMinutes} min prep`,
    `${recipe.cookMinutes} min cook`,
    `used in ${mealCount} meal${mealCount === 1 ? "" : "s"}`,
  ];

  return el("article", { className: "recipe", attributes: { id: recipeElementId(recipe.id), tabindex: -1 } }, [
    el("div", { className: "recipe-head" }, [
      el("h4", { text: recipe.name }),
      el("ul", { className: "recipe-facts" }, facts.map((fact) => el("li", { text: fact }))),
      recipe.equipment.length ? el("p", { className: "hint", text: `Equipment: ${recipe.equipment.join(", ")}` }) : null,
      warningBox,
    ]),
    renderList("Ingredients", ingredientItems, "recipe-ingredients"),
    el("div", { className: "recipe-body" }, [
      el("div", { className: "recipe-steps" }, [
        el("h5", { text: "Steps" }),
        el("ol", {}, recipe.steps.map((step) => el("li", { text: step }))),
      ]),
      renderList("Substitutions", substitutionItems, "recipe-substitutions"),
      el("div", { className: "caution" }, [
        el("h5", { text: "Caution checks (AI-generated, verify before cooking)" }),
        el("p", { text: `Contains: ${recipe.allergens.length ? recipe.allergens.join(", ") : "no common allergens listed"}` }),
        recipe.foodSafety.length ? el("ul", {}, recipe.foodSafety.map((note) => el("li", { text: note }))) : null,
      ]),
      renderSwapControls(recipe),
      el("p", { className: "swap-status", attributes: { "aria-live": "polite" } }),
    ]),
  ]);
}

function renderRecipes(plan) {
  const mealCounts = new Map();
  for (const day of plan.days) {
    for (const meal of day.meals) mealCounts.set(meal.recipeId, (mealCounts.get(meal.recipeId) ?? 0) + 1);
  }
  elements.recipes.replaceChildren(...plan.recipes.map((recipe) => renderRecipe(recipe, mealCounts.get(recipe.id) ?? 0)));
}

function renderPlan(plan) {
  renderSummary(plan);
  renderWeek(plan);
  renderGrocery(plan);
  renderPrep(plan);
  renderRecipes(plan);
  elements.results.hidden = false;
}

async function generatePlan(event) {
  event.preventDefault();
  if (state.busy) return;
  showError("");
  clearInvalidFields();

  let preferences;
  try {
    preferences = readPreferences();
  } catch (error) {
    if (!(error instanceof InputError)) throw error;
    showError(error.message);
    if (error.field) markInvalidField(error.field);
    return;
  }

  setBusy(true);
  showLoading(
    "Building your 7-day plan. This usually takes 20 to 60 seconds.",
    "Still working. When Google\u2019s servers are busy this can take up to a few minutes.",
  );
  try {
    const { plan } = await postJson("/api/plan", preferences);
    state.preferences = preferences;
    state.plan = plan;
    renderPlan(plan);
    elements.planner.hidden = true;
    scrollToElement(elements.results);
    elements.resultsTitle.focus({ preventScroll: true });
  } catch (error) {
    showError(error.message);
  } finally {
    hideLoading();
    setBusy(false);
  }
}

async function swapRecipe(recipeId, reason, note) {
  if (state.busy || !state.plan) return;
  showError("");
  const trimmedNote = note.trim().replace(/\s+/g, " ");
  if (trimmedNote && !SAFE_TEXT_PATTERN.test(trimmedNote)) {
    return showError("The swap note can only use letters, numbers, spaces and basic punctuation.");
  }

  setBusy(true);
  showLoading("Swapping the recipe and updating your grocery list\u2026");
  const recipeStatus = document.querySelector(`#${CSS.escape(recipeElementId(recipeId))} .swap-status`);
  recipeStatus?.replaceChildren(loadingSpinner(), document.createTextNode("Swapping\u2026"));

  try {
    const { plan, changeSummary } = await postJson("/api/swap", {
      preferences: state.preferences,
      plan: state.plan,
      recipeId,
      reason,
      note: trimmedNote,
    });
    state.plan = plan;
    renderPlan(plan);
    const swappedRecipe = document.getElementById(recipeElementId(recipeId));
    const newStatus = swappedRecipe?.querySelector(".swap-status");
    if (newStatus) newStatus.textContent = changeSummary || "Recipe swapped. The grocery list and prep schedule were updated.";
    scrollToElement(swappedRecipe);
    swappedRecipe?.focus({ preventScroll: true });
  } catch (error) {
    if (recipeStatus) recipeStatus.textContent = "";
    showError(error.message);
  } finally {
    hideLoading();
    setBusy(false);
  }
}

function addExampleItems(button) {
  const field = document.getElementById(button.dataset.exampleTarget);
  const exampleItems = EXAMPLE_LISTS[field?.name]?.[button.dataset.example];
  if (!exampleItems) return;
  const currentItems = field.value.split(LIST_SEPARATOR).map((item) => item.trim()).filter(Boolean);
  const alreadyListed = new Set(currentItems.map((item) => item.toLowerCase()));
  const newItems = exampleItems.filter((item) => !alreadyListed.has(item.toLowerCase()));
  field.value = [...currentItems, ...newItems].join(", ");
  field.removeAttribute("aria-invalid");
  const announcement = document.getElementById(`${field.id}-examples-status`);
  if (announcement) {
    announcement.textContent = newItems.length
      ? `Added ${newItems.length} item${newItems.length === 1 ? "" : "s"} to ${button.dataset.exampleField}.`
      : `Those items are already in ${button.dataset.exampleField}.`;
  }
}

function showForm() {
  elements.planner.hidden = false;
  scrollToElement(elements.planner);
  elements.plannerTitle.focus({ preventScroll: true });
}

elements.form.addEventListener("submit", generatePlan);
for (const button of elements.form.querySelectorAll("[data-example]")) {
  button.addEventListener("click", () => addExampleItems(button));
}
elements.form.addEventListener("change", updateMealCount);
elements.editButton.addEventListener("click", showForm);
elements.printButton.addEventListener("click", () => window.print());
updateMealCount();
