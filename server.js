import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createApp } from "./src/app.js";
import { ConfigError, loadConfig } from "./src/config.js";
import { createGeminiClient } from "./src/gemini.js";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);
const ENV_FILE_PATH = fileURLToPath(new URL("./.env", import.meta.url));

if (existsSync(ENV_FILE_PATH)) process.loadEnvFile(ENV_FILE_PATH);

let config;
try {
  config = loadConfig();
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(`Configuration error: ${error.message}`);
  process.exit(1);
}

const generateJson = createGeminiClient({
  apiKey: config.apiKey,
  model: config.model,
  fallbackModel: config.fallbackModel,
  onFallback: ({ model, fallbackModel, httpStatus }) => {
    console.warn(`${model} is busy (HTTP ${httpStatus}), trying fallback model ${fallbackModel}.`);
  },
});
const app = createApp({
  generateJson,
  allowedHosts: config.allowedHosts,
  dailyAiRequestLimit: config.dailyAiRequestLimit,
  trustProxyHops: config.trustProxyHops,
});
const LOCAL_HOST_COUNT = 2;
const hasPublicHostnames = config.allowedHosts.length > LOCAL_HOST_COUNT;

const server = app.listen(config.port, config.host, () => {
  console.log(`Plan It, Cook It, Afford It is running at http://localhost:${config.port}`);
  const fallbackText = config.fallbackModel ? `, falling back to ${config.fallbackModel} when busy` : "";
  console.log(`Using model ${config.model}${fallbackText}. Press Ctrl+C to stop.`);
  console.log(`Daily AI request limit: ${config.dailyAiRequestLimit}.`);
  if (!LOOPBACK_HOSTS.has(config.host) && !hasPublicHostnames) {
    console.warn(`Warning: HOST is ${config.host}, so other devices may reach this app and use your API quota. Remove HOST from .env unless you need this.`);
  }
});

server.on("error", (error) => {
  console.error(`Could not start the server: ${error.code ?? error.name}`);
  process.exit(1);
});
