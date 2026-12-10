const GEMINI_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/models";
const REQUEST_TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [1_500, 4_000];
const RETRYABLE_HTTP_STATUSES = new Set([429, 500, 503]);
const OVERLOAD_HTTP_STATUSES = new Set([429, 503]);
const RETRYABLE_KINDS = new Set(["timeout", "network", "malformed"]);
const MAX_OUTPUT_TOKENS = 32_768;
const TEMPERATURE = 0.6;
const MAX_ERROR_DETAIL_LENGTH = 200;
const NON_PRINTABLE_CHARACTERS = /[^\x20-\x7E]/g;
const BLOCKING_FINISH_REASONS = new Set(["SAFETY", "PROHIBITED_CONTENT", "BLOCKLIST", "SPII", "RECITATION"]);

export class UpstreamError extends Error {
  constructor(kind, httpStatus = null, detail = "") {
    super(`Gemini request failed: ${kind}`);
    this.kind = kind;
    this.httpStatus = httpStatus;
    this.detail = detail;
  }
}

async function readErrorDetail(response, apiKey) {
  try {
    const errorBody = await response.json();
    const status = typeof errorBody?.error?.status === "string" ? errorBody.error.status : "";
    const message = typeof errorBody?.error?.message === "string" ? errorBody.error.message : "";
    return `${status} ${message}`
      .replaceAll(apiKey, "[redacted]")
      .replace(NON_PRINTABLE_CHARACTERS, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAX_ERROR_DETAIL_LENGTH);
  } catch {
    return "";
  }
}

function defaultSleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function isRetryable(error) {
  if (error.kind === "http") return RETRYABLE_HTTP_STATUSES.has(error.httpStatus);
  return RETRYABLE_KINDS.has(error.kind);
}

function toUpstreamError(error) {
  if (error instanceof UpstreamError) return error;
  if (error?.name === "TimeoutError" || error?.name === "AbortError") return new UpstreamError("timeout");
  return new UpstreamError("network");
}

function extractJson(responseData) {
  if (responseData?.promptFeedback?.blockReason) throw new UpstreamError("blocked");

  const candidate = responseData?.candidates?.[0];
  if (!candidate) throw new UpstreamError("malformed");
  if (BLOCKING_FINISH_REASONS.has(candidate.finishReason)) throw new UpstreamError("blocked");

  const answerText = (candidate.content?.parts ?? [])
    .filter((part) => typeof part.text === "string" && !part.thought)
    .map((part) => part.text)
    .join("");

  try {
    return JSON.parse(answerText);
  } catch {
    throw new UpstreamError("malformed");
  }
}

function endpointFor(model) {
  return `${GEMINI_BASE_URL}/${encodeURIComponent(model)}:generateContent`;
}

function throwIfCancelled(cancelSignal) {
  if (cancelSignal?.aborted) throw new UpstreamError("cancelled");
}

function isOverloaded(error) {
  return error.kind === "http" && OVERLOAD_HTTP_STATUSES.has(error.httpStatus);
}

export function createGeminiClient({ apiKey, model, fallbackModel = null, fetchImpl = fetch, sleep = defaultSleep, onFallback = () => {} }) {
  async function requestOnce(endpoint, requestBody, cancelSignal) {
    const timeoutSignal = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
    let response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify(requestBody),
        redirect: "error",
        signal: cancelSignal ? AbortSignal.any([timeoutSignal, cancelSignal]) : timeoutSignal,
      });
    } catch (error) {
      throwIfCancelled(cancelSignal);
      throw toUpstreamError(error);
    }

    if (!response.ok) {
      throw new UpstreamError("http", response.status, await readErrorDetail(response, apiKey));
    }

    let responseData;
    try {
      responseData = await response.json();
    } catch (error) {
      throwIfCancelled(cancelSignal);
      throw error?.name === "TimeoutError" ? new UpstreamError("timeout") : new UpstreamError("malformed");
    }
    return extractJson(responseData);
  }

  async function requestWithRetries(endpoint, requestBody, cancelSignal) {
    for (let attempt = 0; ; attempt += 1) {
      throwIfCancelled(cancelSignal);
      try {
        return await requestOnce(endpoint, requestBody, cancelSignal);
      } catch (error) {
        const upstreamError = toUpstreamError(error);
        const hasRetriesLeft = attempt < RETRY_DELAYS_MS.length;
        if (!hasRetriesLeft || !isRetryable(upstreamError)) throw upstreamError;
        await sleep(RETRY_DELAYS_MS[attempt]);
      }
    }
  }

  return async function generateJson({ systemInstruction, userText, responseSchema, cancelSignal = null }) {
    const requestBody = {
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents: [{ role: "user", parts: [{ text: userText }] }],
      generationConfig: {
        temperature: TEMPERATURE,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        responseMimeType: "application/json",
        responseSchema,
      },
    };

    try {
      return await requestWithRetries(endpointFor(model), requestBody, cancelSignal);
    } catch (error) {
      if (!fallbackModel || fallbackModel === model || !isOverloaded(error)) throw error;
      throwIfCancelled(cancelSignal);
      onFallback({ model, fallbackModel, httpStatus: error.httpStatus });
      return requestWithRetries(endpointFor(fallbackModel), requestBody, cancelSignal);
    }
  };
}
