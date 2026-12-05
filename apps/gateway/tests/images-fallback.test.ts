/**
 * /v1/images/generations: Cloudflare FLUX is primary; when its daily free
 * neuron quota is burnt (HTTP 429) the route must fall back to Pollinations
 * (free, no key) and still answer with the same { data: [{ b64_json }] }
 * shape, so Mika / Automation Hub image setup never changes.
 */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import imagesRouter from "../src/routes/v1/images.js";

function app() {
  const a = express();
  a.use(express.json());
  a.use("/v1/images", imagesRouter);
  return a;
}

const CF_HOST = "api.cloudflare.com";
const POLL_HOST = "image.pollinations.ai";

function cfOk(image = "Y2YtaW1hZ2U=") {
  return new Response(JSON.stringify({ result: { image }, success: true }), { status: 200 });
}
function cf429() {
  return new Response(
    JSON.stringify({ success: false, errors: [{ message: "you have used up your daily free allocation of 10,000 neurons" }] }),
    { status: 429 },
  );
}
function pollinationsOk() {
  const bytes = Buffer.alloc(4096, 7); // > 1024 bytes so it counts as an image
  return new Response(bytes, { status: 200, headers: { "content-type": "image/jpeg" } });
}

describe("POST /v1/images/generations fallback", () => {
  beforeEach(() => {
    process.env.CLOUDFLARE_ACCOUNT_ID = "acct";
    process.env.CLOUDFLARE_API_KEY = "cf-key";
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_KEY;
  });

  it("uses Cloudflare when it works", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      calls.push(String(url));
      return cfOk();
    }));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle" });
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json).toBe("Y2YtaW1hZ2U=");
    expect(calls[0]).toContain(CF_HOST);
    expect(calls.some((c) => c.includes(POLL_HOST))).toBe(false);
  });

  it("falls back to Pollinations on Cloudflare 429 quota exhaustion", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      const u = String(url);
      calls.push(u);
      return u.includes(CF_HOST) ? cf429() : pollinationsOk();
    }));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle", size: "256x256" });
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json.length).toBeGreaterThan(1000);
    expect(calls.some((c) => c.includes(CF_HOST))).toBe(true);
    const poll = calls.find((c) => c.includes(POLL_HOST));
    expect(poll).toContain("width=256");
    expect(poll).toContain("height=256");
    expect(poll).toContain("nologo=true");
  });

  it("502s with BOTH reasons when both providers fail", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      const u = String(url);
      return u.includes(CF_HOST) ? cf429() : new Response("nope", { status: 503 });
    }));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle" });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toContain("cloudflare:");
    expect(res.body.error.message).toContain("pollinations:");
  });

  it("still falls back when Cloudflare is not configured at all", async () => {
    delete process.env.CLOUDFLARE_ACCOUNT_ID;
    delete process.env.CLOUDFLARE_API_KEY;
    vi.stubGlobal("fetch", vi.fn(async () => pollinationsOk()));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle" });
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json.length).toBeGreaterThan(1000);
  });

  it("400s on a missing prompt without calling any provider", async () => {
    const spy = vi.fn(async () => cfOk());
    vi.stubGlobal("fetch", spy);
    const res = await request(app()).post("/v1/images/generations").send({});
    expect(res.status).toBe(400);
    expect(spy).not.toHaveBeenCalled();
  });

  it("uses keyed Pollinations (gen.pollinations.ai) after Cloudflare 429 when POLLINATIONS_API_KEY is set", async () => {
    process.env.POLLINATIONS_API_KEY = "sk_test";
    const calls: { u: string; auth?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: RequestInit) => {
      const u = String(url);
      calls.push({ u, auth: (init?.headers as Record<string, string> | undefined)?.Authorization });
      if (u.includes(CF_HOST)) return cf429();
      return new Response(JSON.stringify({ data: [{ b64_json: "a2V5ZWQ=" }] }), { status: 200 });
    }));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle", size: "512x512" });
    delete process.env.POLLINATIONS_API_KEY;
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json).toBe("a2V5ZWQ=");
    const k = calls.find((c) => c.u.includes("gen.pollinations.ai"));
    expect(k?.auth).toBe("Bearer sk_test");
    expect(calls.some((c) => c.u.includes(POLL_HOST))).toBe(false);
  });

  it("falls through to keyless Pollinations when the keyed step fails", async () => {
    process.env.POLLINATIONS_API_KEY = "sk_test";
    vi.stubGlobal("fetch", vi.fn(async (url: unknown) => {
      const u = String(url);
      if (u.includes(CF_HOST)) return cf429();
      if (u.includes("gen.pollinations.ai")) return new Response(JSON.stringify({ error: { message: "no balance" } }), { status: 402 });
      return pollinationsOk();
    }));
    const res = await request(app()).post("/v1/images/generations").send({ prompt: "red circle" });
    delete process.env.POLLINATIONS_API_KEY;
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json.length).toBeGreaterThan(1000);
  });
});

describe("POST /v1/images/edits", () => {
  const IMG = Buffer.alloc(1024, 7).toString("base64");
  function editOk(model?: string) {
    return new Response(JSON.stringify({ created: 1, data: [{ b64_json: "ZWRpdGVk", media_type: "image/jpeg" }] }), { status: 200 });
  }
  beforeEach(() => { process.env.POLLINATIONS_API_KEY = "pk-test"; });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.POLLINATIONS_API_KEY; delete process.env.POLLINATIONS_EDIT_MODEL; });

  it("rejects missing prompt or image with 400", async () => {
    const a = app();
    expect((await request(a).post("/v1/images/edits").send({ image: IMG })).status).toBe(400);
    expect((await request(a).post("/v1/images/edits").send({ prompt: "make it blue" })).status).toBe(400);
  });
  it("rejects a non-free or unknown model with 400", async () => {
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: IMG, model: "openai/gpt-image-2" });
    expect(res.status).toBe(400);
  });
  it("rejects an invalid image with 400", async () => {
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: "not-base64!!" });
    expect(res.status).toBe(400);
  });
  it("503s when POLLINATIONS_API_KEY is unset", async () => {
    delete process.env.POLLINATIONS_API_KEY;
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: IMG });
    expect(res.status).toBe(503);
  });
  it("edits via the keyed Pollinations edits endpoint", async () => {
    const calls: { url: string; body: unknown }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: unknown, init?: { body?: unknown }) => { calls.push({ url: String(url), body: init?.body }); return editOk(); }));
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "make the sky purple", image: IMG });
    expect(res.status).toBe(200);
    expect(res.body.data[0].b64_json).toBe("ZWRpdGVk");
    expect(calls[0].url).toBe("https://gen.pollinations.ai/v1/images/edits");
    expect(calls[0].body).toBeInstanceOf(FormData);
    const form = calls[0].body as FormData;
    expect(form.get("model")).toBe("black-forest-labs/flux.2-klein-4b");
    expect(form.get("prompt")).toBe("make the sky purple");
  });
  it("honors an allowlisted model override", async () => {
    const models: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => { models.push((init?.body as FormData).get("model")); return editOk(); }));
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: IMG, model: "microsoft/mai-image-2.7" });
    expect(res.status).toBe(200);
    expect(models[0]).toBe("microsoft/mai-image-2.7");
  });
  it("falls back to mai-image-2.7-flash when the primary edit model fails", async () => {
    const models: unknown[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      const m = String((init?.body as FormData).get("model"));
      models.push(m);
      if (m.includes("klein")) return new Response(JSON.stringify({ error: { message: "upstream boom" } }), { status: 500 });
      return editOk();
    }));
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: IMG });
    expect(res.status).toBe(200);
    expect(models).toEqual(["black-forest-labs/flux.2-klein-4b", "microsoft/mai-image-2.7-flash"]);
  });
  it("502s when every edit model fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "down" } }), { status: 502 })));
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "x", image: IMG });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toContain("Image edit failed");
  });
});
