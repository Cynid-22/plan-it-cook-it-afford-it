import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, loadConfig } from "../src/config.js";

const VALID_FAKE_KEY = "test_key_not_real_0000000000000000";

test("requires an API key", () => {
  assert.throws(() => loadConfig({}), ConfigError);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "  " }), ConfigError);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: "paste-your-key-here" }), ConfigError);
});

test("accepts both old and new Google key formats", () => {
  assert.doesNotThrow(() => loadConfig({ GEMINI_API_KEY: "AIza-example-not-a-real-key" }));
  assert.doesNotThrow(() => loadConfig({ GEMINI_API_KEY: "AQ.Example_not-a-real.key0000000000000" }));
});

test("rejects keys with spaces, quotes or line breaks", () => {
  for (const badKey of ["AQ.Example not a real key 0000", 'AQ.Example"notarealkey00000000', "AQ.Examplenotareal\nkey000000000"]) {
    assert.throws(() => loadConfig({ GEMINI_API_KEY: badKey }), ConfigError);
  }
});

test("rejects model names that could change the request path", () => {
  assert.throws(() => loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY, GEMINI_MODEL: "../files" }), ConfigError);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY, GEMINI_MODEL: "a/b" }), ConfigError);
});

test("binds to localhost by default", () => {
  const config = loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY });
  assert.equal(config.host, "127.0.0.1");
  assert.equal(config.model, "gemini-4-hydrogen");
  assert.deepEqual(config.allowedHosts, ["localhost:3000", "127.0.0.1:3000"]);
});

test("uses Gemini 3.8 Flash as the fallback unless turned off", () => {
  assert.equal(loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY }).fallbackModel, "gemini-3.8-flash");
  assert.equal(loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY, GEMINI_FALLBACK_MODEL: "none" }).fallbackModel, null);
  assert.throws(() => loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY, GEMINI_FALLBACK_MODEL: "../x" }), ConfigError);
});

test("adds the Render hostname and reads the public safety limits", () => {
  const config = loadConfig({
    GEMINI_API_KEY: VALID_FAKE_KEY,
    RENDER_EXTERNAL_HOSTNAME: "Plan-Example.onrender.com",
    DAILY_AI_REQUEST_LIMIT: "150",
    TRUST_PROXY_HOPS: "1",
  });
  assert.ok(config.allowedHosts.includes("plan-example.onrender.com"));
  assert.equal(config.dailyAiRequestLimit, 150);
  assert.equal(config.trustProxyHops, 1);
});

test("defaults to a daily AI limit and no trusted proxies", () => {
  const config = loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY });
  assert.equal(config.dailyAiRequestLimit, 200);
  assert.equal(config.trustProxyHops, 0);
});

test("rejects unsafe limit and proxy values", () => {
  for (const [name, value] of [["DAILY_AI_REQUEST_LIMIT", "0"], ["DAILY_AI_REQUEST_LIMIT", "lots"], ["TRUST_PROXY_HOPS", "-1"], ["TRUST_PROXY_HOPS", "true"], ["TRUST_PROXY_HOPS", "9"]]) {
    assert.throws(() => loadConfig({ GEMINI_API_KEY: VALID_FAKE_KEY, [name]: value }), ConfigError, `${name}=${value}`);
  }
});
