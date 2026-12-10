import { fileURLToPath } from "node:url";
import express from "express";
import helmet from "helmet";
import { rateLimit } from "express-rate-limit";
import { UpstreamError } from "./gemini.js";
import {
  InvalidPlanError,
  enrichPlan,
  sanitizeGroceryList,
  sanitizePlan,
  sanitizePrepSchedule,
  sanitizeRecipe,
  sanitizeSummary,
} from "./plan.js";
import { PLAN_RESPONSE_SCHEMA, SWAP_RESPONSE_SCHEMA, SYSTEM_INSTRUCTION, buildPlanPrompt, buildSwapPrompt } from "./prompts.js";
import { ValidationError, validatePlanRequest, validateSwapRequest } from "./validation.js";

const PUBLIC_DIRECTORY = fileURLToPath(new URL("../public", import.meta.url));
const PLAN_BODY_LIMIT = "16kb";
const SWAP_BODY_LIMIT = "128kb";
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_RATE_LIMIT_MAX = 20;
const DEFAULT_MAX_CONCURRENT_AI_REQUESTS = 3;
const MISCONFIGURATION_STATUSES = new Set([400, 401, 403, 404]);
const STATIC_CACHE_SECONDS = 0;
const DEFAULT_DAILY_AI_REQUEST_LIMIT = 200;
const DEFAULT_TRUST_PROXY_HOPS = 0;

const MESSAGES = {
  badHost: "This server does not accept requests for this address.",
  badOrigin: "Cross-site requests are not allowed.",
  needsJson: "Requests must be sent as JSON.",
  tooLarge: "The request is too large.",
  badJson: "The request body is not valid JSON.",
  rateLimited: "Too many requests. Please wait a few minutes and try again.",
  busy: "The planner is busy with other requests. Please try again in a moment.",
  dailyLimit: "The planner has reached its limit for today. Please try again tomorrow.",
  quota: "The AI service is at its free-tier limit right now. Wait a minute and try again.",
  overloaded: "Google's AI models are overloaded right now. This is usually temporary. Wait a minute and try again.",
  blocked: "The AI declined to answer this request. Try rewording your ingredients or preferences.",
  aiMisconfigured: "The server's AI settings look wrong. The site owner needs to check GEMINI_API_KEY and GEMINI_MODEL.",
  aiUnavailable: "The AI service is unavailable right now. Please try again shortly.",
  aiBadAnswer: "The AI returned an incomplete plan. Please try again.",
  notFound: "Not found.",
  badRequest: "The request could not be processed.",
  internal: "Something went wrong on the server.",
  cancelled: "The request was cancelled.",
};

function sendError(response, status, message) {
  response.status(status).json({ error: message });
}

function requireAllowedHost(allowedHosts) {
  const allowed = new Set(allowedHosts.map((host) => host.toLowerCase()));
  return (request, response, next) => {
    const hostHeader = (request.headers.host ?? "").toLowerCase();
    if (!allowed.has(hostHeader)) return sendError(response, 421, MESSAGES.badHost);
    next();
  };
}

function requireSameOrigin(request, response, next) {
  const origin = request.headers.origin;
  const fetchSite = request.headers["sec-fetch-site"];
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") return sendError(response, 403, MESSAGES.badOrigin);
  if (origin !== undefined) {
    let originHost;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return sendError(response, 403, MESSAGES.badOrigin);
    }
    if (originHost !== (request.headers.host ?? "").toLowerCase()) return sendError(response, 403, MESSAGES.badOrigin);
  }
  next();
}

function requireJson(request, response, next) {
  if (!request.is("application/json")) return sendError(response, 415, MESSAGES.needsJson);
  next();
}

function limitConcurrency(maxConcurrent) {
  let inFlight = 0;
  return (request, response, next) => {
    if (inFlight >= maxConcurrent) return sendError(response, 503, MESSAGES.busy);
    inFlight += 1;
    let released = false;
    const release = () => {
      if (released) return;
      released = true;
      inFlight -= 1;
    };
    response.on("finish", release);
    response.on("close", release);
    next();
  };
}

function createDailyBudget(limit, now) {
  let day = "";
  let used = 0;
  return {
    tryConsume() {
      const today = now().toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        used = 0;
      }
      if (used >= limit) return false;
      used += 1;
      return true;
    },
  };
}

function cancelWhenClientLeaves(response) {
  const controller = new AbortController();
  response.on("close", () => {
    if (!response.writableFinished) controller.abort();
  });
  return controller.signal;
}

function upstreamErrorResponse(error) {
  if (error.kind === "http" && error.httpStatus === 429) return [503, MESSAGES.quota];
  if (error.kind === "http" && error.httpStatus === 503) return [503, MESSAGES.overloaded];
  if (error.kind === "http" && MISCONFIGURATION_STATUSES.has(error.httpStatus)) return [502, MESSAGES.aiMisconfigured];
  if (error.kind === "blocked") return [422, MESSAGES.blocked];
  if (error.kind === "malformed") return [502, MESSAGES.aiBadAnswer];
  return [502, MESSAGES.aiUnavailable];
}

function logUpstreamFailure(error) {
  const statusText = error.httpStatus ? ` (HTTP ${error.httpStatus})` : "";
  const detailText = error.detail ? `: ${error.detail}` : "";
  console.warn(`AI request failed: ${error.kind}${statusText}${detailText}`);
}

export function createApp({
  generateJson,
  allowedHosts,
  rateLimitWindowMs = DEFAULT_RATE_LIMIT_WINDOW_MS,
  rateLimitMax = DEFAULT_RATE_LIMIT_MAX,
  maxConcurrentAiRequests = DEFAULT_MAX_CONCURRENT_AI_REQUESTS,
  dailyAiRequestLimit = DEFAULT_DAILY_AI_REQUEST_LIMIT,
  trustProxyHops = DEFAULT_TRUST_PROXY_HOPS,
  now = () => new Date(),
}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", trustProxyHops > 0 ? trustProxyHops : false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: {
          defaultSrc: ["'none'"],
          scriptSrc: ["'self'"],
          styleSrc: ["'self'"],
          imgSrc: ["'self'"],
          fontSrc: ["'self'"],
          connectSrc: ["'self'"],
          manifestSrc: ["'self'"],
          formAction: ["'self'"],
          baseUri: ["'none'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
        },
      },
      referrerPolicy: { policy: "no-referrer" },
    }),
  );
  app.use((request, response, next) => {
    response.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=()");
    next();
  });
  app.use(requireAllowedHost(allowedHosts));

  app.use(
    express.static(PUBLIC_DIRECTORY, {
      dotfiles: "deny",
      index: "index.html",
      redirect: false,
      maxAge: STATIC_CACHE_SECONDS,
    }),
  );

  const api = express.Router();
  api.use((request, response, next) => {
    response.setHeader("Cache-Control", "no-store");
    next();
  });
  api.use(requireSameOrigin);
  api.use(
    rateLimit({
      windowMs: rateLimitWindowMs,
      limit: rateLimitMax,
      standardHeaders: "draft-8",
      legacyHeaders: false,
      handler: (request, response) => sendError(response, 429, MESSAGES.rateLimited),
    }),
  );

  const aiConcurrencyLimit = limitConcurrency(maxConcurrentAiRequests);
  const dailyBudget = createDailyBudget(dailyAiRequestLimit, now);

  api.post("/plan", requireJson, express.json({ limit: PLAN_BODY_LIMIT, strict: true }), aiConcurrencyLimit, async (request, response, next) => {
    try {
      const preferences = validatePlanRequest(request.body);
      if (!dailyBudget.tryConsume()) return sendError(response, 503, MESSAGES.dailyLimit);
      const rawPlan = await generateJson({
        systemInstruction: SYSTEM_INSTRUCTION,
        userText: buildPlanPrompt(preferences),
        responseSchema: PLAN_RESPONSE_SCHEMA,
        cancelSignal: cancelWhenClientLeaves(response),
      });
      response.json({ plan: enrichPlan(sanitizePlan(rawPlan), preferences) });
    } catch (error) {
      next(error);
    }
  });

  api.post("/swap", requireJson, express.json({ limit: SWAP_BODY_LIMIT, strict: true }), aiConcurrencyLimit, async (request, response, next) => {
    try {
      const swapRequest = validateSwapRequest(request.body);
      if (!dailyBudget.tryConsume()) return sendError(response, 503, MESSAGES.dailyLimit);
      const rawSwap = await generateJson({
        systemInstruction: SYSTEM_INSTRUCTION,
        userText: buildSwapPrompt(swapRequest),
        responseSchema: SWAP_RESPONSE_SCHEMA,
        cancelSignal: cancelWhenClientLeaves(response),
      });

      const newRecipe = sanitizeRecipe({ ...rawSwap?.recipe, id: swapRequest.recipeId });
      const updatedPlan = {
        ...swapRequest.plan,
        recipes: swapRequest.plan.recipes.map((recipe) => (recipe.id === swapRequest.recipeId ? newRecipe : recipe)),
        groceryList: sanitizeGroceryList(rawSwap?.groceryList),
        prepSchedule: sanitizePrepSchedule(rawSwap?.prepSchedule),
      };
      response.json({
        plan: enrichPlan(sanitizePlan(updatedPlan), swapRequest.preferences),
        changeSummary: sanitizeSummary(rawSwap?.summary),
      });
    } catch (error) {
      next(error);
    }
  });

  api.use((request, response) => sendError(response, 404, MESSAGES.notFound));

  app.use("/api", api);
  app.use((request, response) => sendError(response, 404, MESSAGES.notFound));

  app.use((error, request, response, next) => {
    if (response.headersSent) return next(error);
    if (error instanceof ValidationError) return sendError(response, 400, error.message);
    if (error instanceof InvalidPlanError) {
      console.warn("AI returned a plan that failed validation.");
      return sendError(response, 502, MESSAGES.aiBadAnswer);
    }
    if (error instanceof UpstreamError && error.kind === "cancelled") {
      console.warn("AI request cancelled because the browser closed the connection.");
      return sendError(response, 499, MESSAGES.cancelled);
    }
    if (error instanceof UpstreamError) {
      logUpstreamFailure(error);
      const [status, message] = upstreamErrorResponse(error);
      return sendError(response, status, message);
    }
    if (error?.type === "entity.too.large") return sendError(response, 413, MESSAGES.tooLarge);
    if (error?.type === "entity.parse.failed") return sendError(response, 400, MESSAGES.badJson);
    if (error?.status === 403 || error?.status === 404) return sendError(response, 404, MESSAGES.notFound);
    if (Number.isInteger(error?.status) && error.status >= 400 && error.status < 500) {
      return sendError(response, 400, MESSAGES.badRequest);
    }

    console.error(`Unexpected server error: ${error?.name ?? "Error"}`);
    return sendError(response, 500, MESSAGES.internal);
  });

  return app;
}
