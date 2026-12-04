/** Provider IDs ordered by speed (lowest latency first). */
export const FAST_PRIORITY = [
  "groq",
  "cerebras",
  "cloudflare",
  "gemini",
  "github",
  "mistral",
  "openrouter",
  "ollama",
  "llm7",
] as const;

/** Provider IDs ordered by intelligence (most capable first). */
export const SMART_PRIORITY = [
  "gemini",
  "github",
  "groq",
  "cloudflare",
  "mistral",
  "cerebras",
  "openrouter",
  "ollama",
  "llm7",
] as const;

/** The set of meta-model names that trigger multi-provider routing. */
export const META_MODELS = new Set(["free", "free-fast", "free-smart"]);

/** Default concrete model to use per provider when a meta-model is requested. */
export const DEFAULT_MODELS: Record<string, string> = {
  groq: "openai/gpt-oss-120b",
  gemini: "gemini-3.8-flash",
  mistral: "mistral-small-latest",
  cerebras: "gpt-oss-120b",
  nim: "nvidia/llama-3.3-nemotron-super-49b-v1.5",
  cloudflare: "@cf/mistralai/mistral-small-3.1-24b-instruct",
  github: "openai/gpt-4o-mini",
  openrouter: "openrouter/free",
  ollama: "llama3",
  llm7: "mistral-Nemo-Instruct-2407",
};

/**
 * Upstream 4xx codes that are surfaced to the caller instead of failing
 * over, unless routing/upstream-errors.ts classifies the response as
 * provider-scoped (bad key, no access, model missing on that provider).
 * Strict mode always surfaces them.
 */
export const NON_RETRIABLE_STATUSES = new Set([400, 401, 403, 404]);

/**
 * The subset of NON_RETRIABLE_STATUSES that is always provider-scoped:
 * another provider can still serve the request, so non-strict routes fail
 * over. A 400 is provider-scoped only when its body says the model is
 * missing or inaccessible.
 */
export const PROVIDER_SCOPED_STATUSES = new Set([401, 403, 404]);

/**
 * Rough max prompt size (estimated tokens) each provider's free tier can take
 * in one request. Meta-model routing skips providers whose limit is below the
 * estimated request size, so big prompts never hit Groq's small TPM cap.
 */
export const PROVIDER_MAX_PROMPT_TOKENS: Record<string, number> = {
  groq: 5000,
  cerebras: 5000,
  cloudflare: 60000,
  gemini: 200000,
  mistral: 100000,
  openrouter: 100000,
  nim: 60000,
  github: 6000,
  ollama: 100000,
  llm7: 8000,
};

/** Meta-model entries returned by GET /v1/models. */
export const META_MODEL_ENTRIES = [
  {
    id: "free",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
  {
    id: "free-fast",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
  {
    id: "free-smart",
    object: "model" as const,
    created: 1700000000,
    owned_by: "freellm",
    provider: "freellm",
  },
];
