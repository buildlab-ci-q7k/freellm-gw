/** /v1/images/edits: optional WxH size is forwarded upstream (keeps enhance output >= input); over-limit sizes are dropped. */
import express from "express";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import imagesRouter from "../src/routes/v1/images.js";

function app() {
  const a = express();
  a.use(express.json({ limit: "20mb" }));
  a.use("/v1/images", imagesRouter);
  return a;
}
const img = "data:image/jpeg;base64," + Buffer.alloc(2000, 5).toString("base64");
const ok = () => new Response(JSON.stringify({ data: [{ b64_json: "QUJD" }] }), { status: 200 });

describe("POST /v1/images/edits size", () => {
  beforeEach(() => { process.env.POLLINATIONS_API_KEY = "pk"; });
  afterEach(() => { vi.unstubAllGlobals(); delete process.env.POLLINATIONS_API_KEY; });

  async function run(size?: string) {
    let sent: FormData | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_u: unknown, init?: { body?: unknown }) => { sent = init?.body as FormData; return ok(); }));
    const res = await request(app()).post("/v1/images/edits").send({ prompt: "enhance", image: img, ...(size ? { size } : {}) });
    return { res, sent };
  }
  it("forwards a valid size", async () => {
    const { res, sent } = await run("1536x1152");
    expect(res.status).toBe(200);
    expect(sent?.get("size")).toBe("1536x1152");
  });
  it("drops a size over the 2,359,296 pixel limit", async () => {
    const { res, sent } = await run("2048x1536");
    expect(res.status).toBe(200);
    expect(sent?.get("size")).toBeNull();
  });
  it("omits size when not given", async () => {
    const { sent } = await run();
    expect(sent?.get("size")).toBeNull();
  });
});
