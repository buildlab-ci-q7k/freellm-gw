import { type IRouter, Router } from "express";
import { parseApiKeys } from "../../providers/base.js";

/**
 * OpenAI-style image generation.
 *
 * Primary: Cloudflare Workers AI FLUX.1 schnell (free tier, 10k neurons/day
 * shared with everything else on the account).
 * Fallback 1: Pollinations keyed (free account key, POLLINATIONS_API_KEY).
 * Fallback 2: Pollinations.ai (free, no key, no account) so the route keeps
 * working when the Cloudflare daily quota is burnt. Same response shape
 * either way, so clients (Mika, Automation Hub) never change.
 *
 * Auth is the gateway's normal /v1 auth. The in-memory daily cap only guards
 * the Cloudflare quota; Pollinations traffic does not count against it.
 */
const imagesRouter: IRouter = Router();

const CF_MODEL = "@cf/black-forest-labs/flux-1-schnell";
const DAILY_CAP = Number(process.env.IMAGES_DAILY_CAP ?? 20);
let day = "";
let used = 0;

function parseSize(raw: unknown): { width: number; height: number } {
  // OpenAI-style "WxH". Pollinations honors it; CF schnell ignores it.
  const m = typeof raw === "string" ? /^(\d{2,4})x(\d{2,4})$/.exec(raw.trim()) : null;
  if (!m) return { width: 1024, height: 1024 };
  return {
    width: Math.min(2048, Math.max(64, Number(m[1]))),
    height: Math.min(2048, Math.max(64, Number(m[2]))),
  };
}

async function cfGenerate(prompt: string, accountId: string, key: string): Promise<string> {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/ai/run/${CF_MODEL}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, steps: 6 }),
    signal: AbortSignal.timeout(60000),
  });
  const j = (await r.json().catch(() => ({}))) as { result?: { image?: string }; errors?: { message?: string }[] };
  const b64 = j?.result?.image;
  if (!r.ok || !b64) {
    throw new Error(`HTTP ${r.status}: ${String(j?.errors?.[0]?.message ?? "no detail").slice(0, 200)}`);
  }
  return b64;
}

async function pollinationsKeyedGenerate(prompt: string, size: string, key: string): Promise<string> {
  const r = await fetch("https://gen.pollinations.ai/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: process.env.POLLINATIONS_IMAGE_MODEL ?? "black-forest-labs/flux.1-schnell", prompt, size }),
    signal: AbortSignal.timeout(90000),
  });
  const j = (await r.json().catch(() => ({}))) as { data?: { b64_json?: string }[]; error?: { message?: string } };
  const b64 = j?.data?.[0]?.b64_json;
  if (!r.ok || !b64) {
    throw new Error(`HTTP ${r.status}: ${String(j?.error?.message ?? "no detail").slice(0, 150)}`);
  }
  return b64;
}

async function pollinationsGenerate(prompt: string, width: number, height: number): Promise<string> {
  const seed = Math.floor(Math.random() * 1_000_000_000);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&seed=${seed}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    const m = /"message":"([^"]{0,160})/.exec(detail);
    throw new Error(`HTTP ${r.status}${m ? `: ${m[1]}` : ""}`);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1024) throw new Error(`returned ${buf.length} bytes (not an image)`);
  return buf.toString("base64");
}

/** Free (paid_only:false) Pollinations models that accept image input on /v1/images/edits. */
const FREE_EDIT_MODELS = new Set([
  "black-forest-labs/flux.2-klein-4b",
  "black-forest-labs/flux.2-flex",
  "black-forest-labs/flux.1-kontext-pro",
  "microsoft/mai-image-2.7",
  "microsoft/mai-image-2.7-flash",
  "microsoft/mai-image-2.6",
  "microsoft/mai-image-2.6-flash",
]);
const DEFAULT_EDIT_MODEL = "black-forest-labs/flux.2-klein-4b";
const EDIT_FALLBACK_MODEL = "microsoft/mai-image-2.7-flash";

function parseEditImage(raw: unknown): { buf: Buffer; mime: string; ext: string } | null {
  if (typeof raw !== "string" || !raw.trim()) return null;
  const m = /^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/s.exec(raw.trim());
  const mime = (m ? m[1] : "image/jpeg").replace("jpg", "jpeg");
  const b64 = (m ? m[2] : raw.trim()).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 256 || buf.length > 10 * 1024 * 1024) return null;
  const ext = mime === "image/png" ? "png" : mime === "image/webp" ? "webp" : "jpg";
  return { buf, mime, ext };
}

async function pollinationsEdit(prompt: string, img: { buf: Buffer; mime: string; ext: string }, model: string, key: string, size?: string): Promise<string> {
  const form = new FormData();
  if (size) form.append("size", size);
  form.append("model", model);
  form.append("prompt", prompt);
  form.append("image", new Blob([new Uint8Array(img.buf)], { type: img.mime }), `input.${img.ext}`);
  const r = await fetch("https://gen.pollinations.ai/v1/images/edits", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
    signal: AbortSignal.timeout(120000),
  });
  const j = (await r.json().catch(() => ({}))) as { data?: { b64_json?: string }[]; error?: { message?: string } };
  const b64 = j?.data?.[0]?.b64_json;
  if (!r.ok || !b64) {
    throw new Error(`HTTP ${r.status}: ${String(j?.error?.message ?? "no detail").slice(0, 150)}`);
  }
  return b64;
}

imagesRouter.post("/edits", async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt || prompt.length > 2000) {
    res.status(400).json({ error: { message: "prompt is required (max 2000 chars)", type: "invalid_request_error" } });
    return;
  }
  const img = parseEditImage(req.body?.image);
  // Optional WxH output size. Without it Pollinations shrinks output to ~1024px. Upstream max 2,359,296 pixels.
  const sm = typeof req.body?.size === "string" ? /^(\d{2,4})x(\d{2,4})$/.exec(req.body.size.trim()) : null;
  const editSize = sm && Number(sm[1]) * Number(sm[2]) <= 2359296 ? `${sm[1]}x${sm[2]}` : undefined;
  if (!img) {
    res.status(400).json({ error: { message: "image is required: base64 or data URI (png/jpeg/webp), 256B to 10MB decoded", type: "invalid_request_error" } });
    return;
  }
  const requested = typeof req.body?.model === "string" ? req.body.model.trim() : "";
  if (requested && !FREE_EDIT_MODELS.has(requested)) {
    res.status(400).json({ error: { message: `model must be one of the free edit models: ${[...FREE_EDIT_MODELS].join(", ")}`, type: "invalid_request_error" } });
    return;
  }
  const pkey = parseApiKeys(process.env.POLLINATIONS_API_KEY)[0];
  if (!pkey) {
    res.status(503).json({ error: { message: "image editing needs the keyed Pollinations account (POLLINATIONS_API_KEY not set)", type: "upstream_error" } });
    return;
  }
  const primary = requested || process.env.POLLINATIONS_EDIT_MODEL || DEFAULT_EDIT_MODEL;
  let b64: string | null = null;
  let err1 = "";
  try {
    b64 = await pollinationsEdit(prompt, img, primary, pkey, editSize);
  } catch (e) {
    err1 = e instanceof Error ? e.message : String(e);
  }
  let err2 = "";
  if (!b64 && primary !== EDIT_FALLBACK_MODEL) {
    try {
      b64 = await pollinationsEdit(prompt, img, EDIT_FALLBACK_MODEL, pkey, editSize);
    } catch (e) {
      err2 = e instanceof Error ? e.message : String(e);
    }
  }
  if (!b64) {
    res.status(502).json({ error: { message: `Image edit failed. ${primary}: ${err1 || "no attempt"}; ${EDIT_FALLBACK_MODEL}: ${err2 || "not tried"}`.slice(0, 300), type: "upstream_error" } });
    return;
  }
  res.json({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: b64 }] });
});

imagesRouter.post("/generations", async (req, res) => {
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt.trim() : "";
  if (!prompt || prompt.length > 2000) {
    res.status(400).json({ error: { message: "prompt is required (max 2000 chars)", type: "invalid_request_error" } });
    return;
  }
  const { width, height } = parseSize(req.body?.size);
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    used = 0;
  }

  const accountId = process.env.CLOUDFLARE_ACCOUNT_ID ?? "";
  const key = parseApiKeys(process.env.CLOUDFLARE_API_KEY)[0];

  let b64: string | null = null;
  let cfErr = "";
  if (!accountId || !key) {
    cfErr = "not configured";
  } else if (used >= DAILY_CAP) {
    cfErr = "daily image cap reached";
  } else {
    used += 1;
    try {
      b64 = await cfGenerate(prompt, accountId, key);
    } catch (e) {
      used -= 1;
      cfErr = e instanceof Error ? e.message : String(e);
    }
  }

  let pkErr = "";
  const pkey = parseApiKeys(process.env.POLLINATIONS_API_KEY)[0];
  if (!b64 && pkey) {
    try {
      b64 = await pollinationsKeyedGenerate(prompt, `${width}x${height}`, pkey);
    } catch (e) {
      pkErr = e instanceof Error ? e.message : String(e);
    }
  }

  if (!b64) {
    try {
      b64 = await pollinationsGenerate(prompt, width, height);
    } catch (e) {
      const pErr = e instanceof Error ? e.message : String(e);
      const status = cfErr === "not configured" && !b64 ? 502 : 502;
      res.status(status).json({
        error: { message: `Image providers failed. cloudflare: ${cfErr || "no attempt"}; pollinations-keyed: ${pkErr || "not configured"}; pollinations: ${pErr.slice(0, 150)}`, type: "upstream_error" },
      });
      return;
    }
  }

  res.json({ created: Math.floor(Date.now() / 1000), data: [{ b64_json: b64 }] });
});

export default imagesRouter;
export { parseSize };
