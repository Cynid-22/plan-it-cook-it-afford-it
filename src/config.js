const DEFAULT_PORT = 3000;
const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_MODEL = "gemini-4-hydrogen";
const DEFAULT_FALLBACK_MODEL = "gemini-3.8-flash";
const NO_FALLBACK = "none";
const MODEL_NAME_PATTERN = /^[a-z0-9][a-z0-9.-]{0,63}$/;
const API_KEY_PATTERN = /^[A-Za-z0-9._~+/=-]{20,512}$/;
const PLACEHOLDER_KEY = "paste-your-key-here";
const MAX_PORT = 65535;
const DEFAULT_DAILY_AI_REQUEST_LIMIT = 200;
const MAX_DAILY_AI_REQUEST_LIMIT = 100000;
const MAX_TRUST_PROXY_HOPS = 5;

export class ConfigError extends Error {}

function parsePort(rawPort) {
  const port = Number(rawPort ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > MAX_PORT) {
    throw new ConfigError("PORT must be a whole number between 1 and 65535.");
  }
  return port;
}

function parseWholeNumber(rawValue, defaultValue, min, max, name) {
  const value = Number((rawValue ?? "").toString().trim() || defaultValue);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ConfigError(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

function parseExtraHosts(rawHosts) {
  return (rawHosts ?? "")
    .split(",")
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
}

export function loadConfig(env = process.env) {
  const apiKey = (env.GEMINI_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new ConfigError("GEMINI_API_KEY is not set. Copy .env.example to .env and paste your key there.");
  }
  if (apiKey === PLACEHOLDER_KEY) {
    throw new ConfigError("GEMINI_API_KEY still has the placeholder value. Replace it with your key in the .env file.");
  }
  if (!API_KEY_PATTERN.test(apiKey)) {
    throw new ConfigError(
      "GEMINI_API_KEY does not look like a valid key. Make sure it is on one line with no spaces, quotes or extra text.",
    );
  }

  const model = (env.GEMINI_MODEL ?? "").trim() || DEFAULT_MODEL;
  if (!MODEL_NAME_PATTERN.test(model)) {
    throw new ConfigError("GEMINI_MODEL may only contain lowercase letters, numbers, dots and dashes.");
  }

  const rawFallbackModel = (env.GEMINI_FALLBACK_MODEL ?? "").trim() || DEFAULT_FALLBACK_MODEL;
  const fallbackModel = rawFallbackModel.toLowerCase() === NO_FALLBACK ? null : rawFallbackModel;
  if (fallbackModel && !MODEL_NAME_PATTERN.test(fallbackModel)) {
    throw new ConfigError("GEMINI_FALLBACK_MODEL may only contain lowercase letters, numbers, dots and dashes, or be none.");
  }

  const port = parsePort(env.PORT);
  const host = (env.HOST ?? "").trim() || DEFAULT_HOST;
  const allowedHosts = [
    `localhost:${port}`,
    `127.0.0.1:${port}`,
    ...parseExtraHosts(env.ALLOWED_HOSTS),
    ...parseExtraHosts(env.RENDER_EXTERNAL_HOSTNAME),
  ];
  const dailyAiRequestLimit = parseWholeNumber(
    env.DAILY_AI_REQUEST_LIMIT,
    DEFAULT_DAILY_AI_REQUEST_LIMIT,
    1,
    MAX_DAILY_AI_REQUEST_LIMIT,
    "DAILY_AI_REQUEST_LIMIT",
  );
  const trustProxyHops = parseWholeNumber(env.TRUST_PROXY_HOPS, 0, 0, MAX_TRUST_PROXY_HOPS, "TRUST_PROXY_HOPS");

  return { apiKey, model, fallbackModel, port, host, allowedHosts, dailyAiRequestLimit, trustProxyHops };
}
