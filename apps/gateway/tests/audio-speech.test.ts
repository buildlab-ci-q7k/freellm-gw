/**
 * /v1/audio/speech: keyed Pollinations free TTS (mai-voice hi-IN voices for
 * Hindi read-aloud). MP3 streams back; free-model and voice allowlists hold;
 * fallback chain mai-voice-2.1-flash -> mai-voice-2.1 -> openai/tts-1.
 */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import audioRouter from "../src/routes/v1/audio.js";

function app() {
  const a = express();
  a.use(express.json());
  a.use("/v1/audio", audioRouter);
  return a;
}

function ttsOk() {
  return new Response(Buffer.alloc(4096, 9), { status: 200, headers: { "content-type": "audio/mpeg" } });
}

describe("POST /v1/audio/speech", () => {
  beforeEach(() => { process.env.POLLINATIONS_API_KEY = "pk-test"; });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.POLLINATIONS_API_KEY; delete process.env.POLLINATIONS_TTS_MODEL; });

  it("rejects missing input with 400", async () => {
    expect((await request(app()).post("/v1/audio/speech").send({})).status).toBe(400);
  });
  it("rejects a non-free model with 400", async () => {
    expect((await request(app()).post("/v1/audio/speech").send({ input: "hi", model: "elevenlabs/eleven-v3" })).status).toBe(400);
  });
  it("rejects an unknown voice with 400", async () => {
    expect((await request(app()).post("/v1/audio/speech").send({ input: "hi", voice: "rick-astley" })).status).toBe(400);
  });
  it("503s when POLLINATIONS_API_KEY is unset", async () => {
    delete process.env.POLLINATIONS_API_KEY;
    expect((await request(app()).post("/v1/audio/speech").send({ input: "hi" })).status).toBe(503);
  });
  it("speaks with the default Hindi voice on mai-voice-2.1-flash", async () => {
    const bodies: { model?: string; voice?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      bodies.push(JSON.parse(String(init?.body)));
      return ttsOk();
    }));
    const res = await request(app()).post("/v1/audio/speech").send({ input: "Namaste" });
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toContain("audio/mpeg");
    expect(res.body.length).toBe(4096);
    expect(bodies[0]).toEqual({ model: "microsoft/mai-voice-2.1-flash", voice: "hi-IN-Priya", input: "Namaste" });
  });
  it("honors an allowlisted voice override", async () => {
    const bodies: { voice?: string }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      bodies.push(JSON.parse(String(init?.body)));
      return ttsOk();
    }));
    const res = await request(app()).post("/v1/audio/speech").send({ input: "Namaste", voice: "hi-IN-Arjun" });
    expect(res.status).toBe(200);
    expect(bodies[0].voice).toBe("hi-IN-Arjun");
  });
  it("falls back through the chain when the primary model fails", async () => {
    const models: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      const b = JSON.parse(String(init?.body));
      models.push(b.model);
      if (b.model === "microsoft/mai-voice-2.1-flash") return new Response(JSON.stringify({ error: { message: "boom" } }), { status: 500 });
      return ttsOk();
    }));
    const res = await request(app()).post("/v1/audio/speech").send({ input: "Namaste" });
    expect(res.status).toBe(200);
    expect(models).toEqual(["microsoft/mai-voice-2.1-flash", "microsoft/mai-voice-2.1"]);
  });
  it("502s when every model fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "down" } }), { status: 502 })));
    const res = await request(app()).post("/v1/audio/speech").send({ input: "Namaste" });
    expect(res.status).toBe(502);
    expect(res.body.error.message).toContain("TTS failed");
  });
  it("an openai voice skips mai models and uses tts-1", async () => {
    const models: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => {
      const b = JSON.parse(String(init?.body));
      models.push(b.model);
      return ttsOk();
    }));
    const res = await request(app()).post("/v1/audio/speech").send({ input: "hello", voice: "nova" });
    expect(res.status).toBe(200);
    expect(models).toEqual(["openai/tts-1"]);
  });
});
