import { type IRouter, Router } from "express";
import { parseApiKeys } from "../../providers/base.js";

/**
 * OpenAI-style text-to-speech.
 *
 * Keyed Pollinations only (POLLINATIONS_API_KEY): free account key, $0
 * balance, models that are paid_only:false. microsoft/mai-voice-2.1-flash
 * carries dedicated Hindi voices (hi-IN-*), which is the whole point for
 * Automation Hub read-aloud. Streams the MP3 straight back.
 */
const audioRouter: IRouter = Router();

const FREE_TTS_MODELS = new Set([
  "microsoft/mai-voice-2.1-flash",
  "microsoft/mai-voice-2.1",
  "openai/tts-1",
  "openai/tts-1-hd",
]);
const DEFAULT_TTS_MODEL = "microsoft/mai-voice-2.1-flash";
const TTS_FALLBACKS = ["microsoft/mai-voice-2.1", "openai/tts-1"];

const MAI_VOICES = new Set([
  "hi-IN-Arjun", "hi-IN-Dhruv", "hi-IN-Grant", "hi-IN-Harper", "hi-IN-Kavya", "hi-IN-Priya",
  "en-IN-Dhruv", "en-IN-Priya",
  "en-US-Ethan", "en-US-Grant", "en-US-Harper", "en-US-Iris", "en-US-Jasper", "en-US-Olivia", "en-US-Sage",
]);
const OPENAI_VOICES = new Set(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]);
const DEFAULT_VOICE = "hi-IN-Priya";

function voiceOkForModel(voice: string, model: string): boolean {
  return model.startsWith("microsoft/") ? MAI_VOICES.has(voice) : OPENAI_VOICES.has(voice);
}

async function pollinationsSpeech(input: string, model: string, voice: string, key: string): Promise<Buffer> {
  const r = await fetch("https://gen.pollinations.ai/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, voice, input }),
    signal: AbortSignal.timeout(90000),
  });
  if (!r.ok) {
    const detail = await r.text().catch(() => "");
    const m = /"message":"([^"]{0,150})/.exec(detail);
    throw new Error(`HTTP ${r.status}${m ? `: ${m[1]}` : ""}`);
  }
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 512) throw new Error(`returned ${buf.length} bytes (not audio)`);
  return buf;
}

audioRouter.post("/speech", async (req, res) => {
  const input = typeof req.body?.input === "string" ? req.body.input.trim() : "";
  if (!input || input.length > 4000) {
    res.status(400).json({ error: { message: "input is required (max 4000 chars)", type: "invalid_request_error" } });
    return;
  }
  const requestedModel = typeof req.body?.model === "string" ? req.body.model.trim() : "";
  if (requestedModel && !FREE_TTS_MODELS.has(requestedModel)) {
    res.status(400).json({ error: { message: `model must be one of the free TTS models: ${[...FREE_TTS_MODELS].join(", ")}`, type: "invalid_request_error" } });
    return;
  }
  const voice = typeof req.body?.voice === "string" && req.body.voice.trim() ? req.body.voice.trim() : DEFAULT_VOICE;
  if (!MAI_VOICES.has(voice) && !OPENAI_VOICES.has(voice)) {
    res.status(400).json({ error: { message: "voice must be an allowlisted free voice (e.g. hi-IN-Priya)", type: "invalid_request_error" } });
    return;
  }
  const pkey = parseApiKeys(process.env.POLLINATIONS_API_KEY)[0];
  if (!pkey) {
    res.status(503).json({ error: { message: "text-to-speech needs the keyed Pollinations account (POLLINATIONS_API_KEY not set)", type: "upstream_error" } });
    return;
  }
  const primary = requestedModel || process.env.POLLINATIONS_TTS_MODEL || DEFAULT_TTS_MODEL;
  const chain = [primary, ...TTS_FALLBACKS.filter((m) => m !== primary)];
  const errors: string[] = [];
  for (const model of chain) {
    if (!voiceOkForModel(voice, model)) {
      errors.push(`${model}: voice not available on this model`);
      continue;
    }
    try {
      const mp3 = await pollinationsSpeech(input, model, voice, pkey);
      res.status(200).set({ "content-type": "audio/mpeg", "content-length": String(mp3.length) }).end(mp3);
      return;
    } catch (e) {
      errors.push(`${model}: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200));
    }
  }
  res.status(502).json({ error: { message: `TTS failed. ${errors.join("; ")}`.slice(0, 300), type: "upstream_error" } });
});

export default audioRouter;
