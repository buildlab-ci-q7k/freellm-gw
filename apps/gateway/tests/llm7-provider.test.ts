import { afterEach, describe, expect, it, vi } from "vitest";
import { Llm7Provider } from "../src/providers/llm7.js";
import { ProviderRegistry } from "../src/routing/registry.js";

afterEach(() => {
  delete process.env.LLM7_ENABLED;
  delete process.env.GROQ_API_KEY;
  vi.restoreAllMocks();
});

describe("Llm7Provider", () => {
  it("is off unless LLM7_ENABLED=1", () => {
    expect(new Llm7Provider().isEnabled()).toBe(false);
    process.env.LLM7_ENABLED = "1";
    expect(new Llm7Provider().isEnabled()).toBe(true);
  });

  it("exposes only free anonymous-tier models", () => {
    const ids = new Llm7Provider().models.map((m) => m.id);
    expect(ids).toEqual([
      "llm7/mistral-Nemo-Instruct-2407",
      "llm7/gpt-oss:20b",
      "llm7/codestral-latest",
    ]);
  });

  it("sends no Authorization header", async () => {
    process.env.LLM7_ENABLED = "1";
    const spy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    await new Llm7Provider().complete({
      model: "mistral-Nemo-Instruct-2407",
      messages: [{ role: "user", content: "hi" }],
    } as never);
    const init = spy.mock.calls[0][1] as RequestInit;
    expect(spy.mock.calls[0][0]).toBe("https://api.llm7.io/v1/chat/completions");
    expect(Object.keys(init.headers as object)).not.toContain("Authorization");
  });

  it("is only picked when no other provider is available", () => {
    process.env.LLM7_ENABLED = "1";
    process.env.GROQ_API_KEY = "x";
    const reg = new ProviderRegistry();
    for (const meta of ["free", "free-fast", "free-smart"]) {
      for (let i = 0; i < 4; i++) {
        expect(reg.getProviderForMetaModel(meta, new Set(), "round_robin", i)?.id).toBe("groq");
      }
      expect(reg.getProviderForMetaModel(meta, new Set(["groq"]), "round_robin", 0)?.id).toBe("llm7");
    }
  });
});
