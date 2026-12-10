import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { UpstreamError, createGeminiClient } from "../src/gemini.js";

const FAKE_KEY = "test-key-not-real-0123456789";
const noSleep = async () => {};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
}

function answer(json) {
  return { candidates: [{ finishReason: "STOP", content: { parts: [{ text: JSON.stringify(json) }] } }] };
}

const request = { systemInstruction: "rules", userText: "data", responseSchema: { type: "OBJECT" } };

describe("Gemini client", () => {
  test("sends the key in a header, never in the URL", async () => {
    const calls = [];
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "gemini-4-hydrogen",
      sleep: noSleep,
      fetchImpl: async (url, options) => {
        calls.push({ url, options });
        return jsonResponse(answer({ ok: true }));
      },
    });
    assert.deepEqual(await generateJson(request), { ok: true });
    assert.equal(calls.length, 1);
    assert.doesNotMatch(calls[0].url, new RegExp(FAKE_KEY));
    assert.doesNotMatch(calls[0].url, /[?&]key=/);
    assert.equal(calls[0].options.headers["x-goog-api-key"], FAKE_KEY);
    assert.equal(calls[0].options.redirect, "error");
    assert.match(calls[0].url, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-4-hydrogen:generateContent$/);
  });

  test("retries busy responses then succeeds", async () => {
    const statuses = [503, 429];
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () => (statuses.length ? jsonResponse({ error: "busy" }, statuses.shift()) : jsonResponse(answer({ ok: 1 }))),
    });
    assert.deepEqual(await generateJson(request), { ok: 1 });
  });

  test("does not retry client errors and never exposes the response body", async () => {
    let callCount = 0;
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () => {
        callCount += 1;
        return jsonResponse({ error: { message: `API key ${FAKE_KEY} not valid` } }, 400);
      },
    });
    await assert.rejects(generateJson(request), (error) => {
      assert.ok(error instanceof UpstreamError);
      assert.equal(error.httpStatus, 400);
      assert.doesNotMatch(error.message, new RegExp(FAKE_KEY));
      assert.doesNotMatch(error.detail, new RegExp(FAKE_KEY));
      assert.match(error.detail, /\[redacted\] not valid/);
      return true;
    });
    assert.equal(callCount, 1);
  });

  test("reports blocked and malformed answers", async () => {
    const blocked = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () => jsonResponse({ promptFeedback: { blockReason: "SAFETY" } }),
    });
    await assert.rejects(blocked(request), { kind: "blocked" });

    const malformed = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () => jsonResponse({ candidates: [{ finishReason: "MAX_TOKENS", content: { parts: [{ text: '{"cut' }] } }] }),
    });
    await assert.rejects(malformed(request), { kind: "malformed" });
  });

  test("ignores thought parts", async () => {
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () =>
        jsonResponse({
          candidates: [{ content: { parts: [{ text: "thinking...", thought: true }, { text: '{"a":1}' }] } }],
        }),
    });
    assert.deepEqual(await generateJson(request), { a: 1 });
  });

  test("falls back to the second model when the first stays overloaded", async () => {
    const requestedUrls = [];
    const fallbackEvents = [];
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "busy-model",
      fallbackModel: "backup-model",
      sleep: noSleep,
      onFallback: (event) => fallbackEvents.push(event),
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        return url.includes("busy-model") ? jsonResponse({ error: { status: "UNAVAILABLE" } }, 503) : jsonResponse(answer({ from: "backup" }));
      },
    });
    assert.deepEqual(await generateJson(request), { from: "backup" });
    assert.equal(requestedUrls.filter((url) => url.includes("busy-model")).length, 3);
    assert.equal(requestedUrls.filter((url) => url.includes("backup-model")).length, 1);
    assert.deepEqual(fallbackEvents, [{ model: "busy-model", fallbackModel: "backup-model", httpStatus: 503 }]);
  });

  test("does not fall back for errors a second model cannot fix", async () => {
    const requestedUrls = [];
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "main-model",
      fallbackModel: "backup-model",
      sleep: noSleep,
      fetchImpl: async (url) => {
        requestedUrls.push(url);
        return jsonResponse({ error: { status: "INVALID_ARGUMENT" } }, 400);
      },
    });
    await assert.rejects(generateJson(request), { kind: "http", httpStatus: 400 });
    assert.equal(requestedUrls.length, 1);
  });

  test("reports overload when no fallback is configured", async () => {
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "busy-model",
      sleep: noSleep,
      fetchImpl: async () => jsonResponse({}, 503),
    });
    await assert.rejects(generateJson(request), { kind: "http", httpStatus: 503 });
  });

  test("stops retrying and skips the fallback once the browser has left", async () => {
    const cancelController = new AbortController();
    let callCount = 0;
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "busy-model",
      fallbackModel: "backup-model",
      sleep: async () => cancelController.abort(),
      fetchImpl: async () => {
        callCount += 1;
        return jsonResponse({}, 503);
      },
    });
    await assert.rejects(generateJson({ ...request, cancelSignal: cancelController.signal }), { kind: "cancelled" });
    assert.equal(callCount, 1);
  });

  test("strips terminal control characters from logged error details", async () => {
    const generateJson = createGeminiClient({
      apiKey: FAKE_KEY,
      model: "m",
      sleep: noSleep,
      fetchImpl: async () => jsonResponse({ error: { status: "BAD", message: "bad\u001b[31mred\u0007 text" } }, 400),
    });
    await assert.rejects(generateJson(request), (error) => {
      assert.doesNotMatch(error.detail, /[\u0000-\u001F\u007F]/);
      assert.match(error.detail, /^BAD bad \[31mred text$/);
      return true;
    });
  });
});
