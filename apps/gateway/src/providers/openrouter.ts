import type { ModelObject } from "../types.js";
import { BaseProvider, parseApiKeys } from "./base.js";

/**
 * OpenRouter free models. ":free" variants and the "openrouter/free" router
 * need no credits, but are capped (about 20 requests/min, 50 requests/day
 * without purchased credits).
 */
export class OpenRouterProvider extends BaseProvider {
  readonly id = "openrouter";
  readonly name = "OpenRouter";
  override readonly supportsStreamUsage = true;

  get baseUrl(): string {
    return process.env.OPENROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  }

  readonly models: ModelObject[] = [
    {
      id: "openrouter/openrouter/free",
      object: "model",
      created: 1700000000,
      owned_by: "openrouter",
      provider: "openrouter",
    },
    {
      id: "openrouter/baidu/ernie-5.5-flash-preview:free",
      object: "model",
      created: 1700000000,
      owned_by: "baidu",
      provider: "openrouter",
    },
  ];

  protected getApiKeys(): string[] {
    return parseApiKeys(process.env.OPENROUTER_API_KEY);
  }
}
