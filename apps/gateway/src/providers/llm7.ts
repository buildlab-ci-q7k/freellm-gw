import type { ChatCompletionRequest, ModelObject } from "../types.js";
import { BaseProvider } from "./base.js";

/**
 * LLM7.io anonymous tier: no account, no key, OpenAI-compatible. Free limits
 * are unpublished and best-effort, so this is a last-resort fallback only
 * (see registry.ts: it is chosen only when no other provider is available).
 * Opt-in: set LLM7_ENABLED=1 to turn it on.
 */
export class Llm7Provider extends BaseProvider {
  readonly id = "llm7";
  readonly name = "LLM7";

  get baseUrl(): string {
    return process.env.LLM7_BASE_URL ?? "https://api.llm7.io/v1";
  }

  readonly models: ModelObject[] = [
    "mistral-Nemo-Instruct-2407",
    "gpt-oss:20b",
    "codestral-latest",
  ].map((m) => ({
    id: `llm7/${m}`,
    object: "model" as const,
    created: 1700000000,
    owned_by: "llm7",
    provider: "llm7",
  }));

  /** No real keys: one sentinel so rotation, tracking and rate limiting work as usual. */
  protected getApiKeys(): string[] {
    return process.env.LLM7_ENABLED === "1" ? ["anonymous"] : [];
  }

  /** Anonymous: send no Authorization header. */
  async complete(request: ChatCompletionRequest): Promise<Response> {
    const picked = this.pickKey();
    if (!picked) {
      throw new Error(`Provider ${this.name} is not available`);
    }
    this.stats.totalRequests++;
    this.stats.lastUsedAt = new Date().toISOString();
    this.rateLimiter.recordRequest(picked.trackingId);

    const mapped = this.mapRequest(request);
    const controller = new AbortController();
    const timeoutMs = Number.parseInt(process.env.PROVIDER_HEADER_TIMEOUT_MS ?? "12000", 10);
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mapped),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    this.attachResponseToKey(response, picked.trackingId);
    return response;
  }
}
