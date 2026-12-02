import { type IRouter, Router } from "express";
import { parseApiKeys } from "../../providers/base.js";

/**
 * OpenAI-style image generation backed by Cloudflare Workers AI FLUX.1 schnell
 * (free tier). Auth is the gateway's normal /v1 auth. A small in-memory daily
 * cap keeps usage inside the free allowance shared with chat.
 */
const imagesRouter: IRouter = Router();

const MODEL = "@cf/black-forest-labs/flux-1-schnell";
const DAILY_CAP = Number(process.env.IMAGES_DAILY_CAP ?? 20);
let day = "";
let used = 0;

imagesRouter.post("/generations", async (req, res) => {
  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const key = parseApiKeys(process.env.CLOUDFLARE_API_KEY)[0];
  if (!accountId || !key) {
    res.status(503).json({ error: { message: "Image provider not configured", type: "server_error" } });
    return;
  }
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt || prompt.length > 2000) {
    res.status(400).json({ error: { message: "prompt is required (max 2000 chars)", type: "invalid_request_error" } });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    used = 0;
  }
  if (used >= DAILY_CAP) {
    res.status(429).json({ error: { message: "Daily free image limit reached", type: "rate_limit_error" } });
    return;
  }
  used += 1;
  try {
    const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${MODEL}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ prompt, steps: 6 }),
      signal: AbortSignal.timeout(60000),
    });
    const j = (await r.json().catch(() => ({}))) as { result?: { image?: string }; success?: boolean; errors?: { message?: string }[] };
    const b64 = j?.result?.image;
    if (!r.ok || !b64) {
      used -= 1;
      res.status(502).json({ error: { message: `Image provider failed (HTTP ${r.status}): ${String(j?.errors?.[0]?.message ?? "no detail").slice(0, 200)}`, type: "upstream_error" } });
      return;
    }
    res.json({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: b64 }] });
  } catch {
    used -= 1;
    res.status(504).json({ error: { message: "Image provider timeout", type: "upstream_error" } });
  }
});

export default imagesRouter;
