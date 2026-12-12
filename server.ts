import "dotenv/config";
import express from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === "production";

const apiKey = process.env.GEMINI_API_KEY;
// speechMetadata and speechConfig require v1beta on @google/genai >= 3.x
const ttsAi = apiKey
  ? new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    })
  : null;

interface CacheEntry {
  audioBase64: string;
  mimeType: string;
}

const MAX_CACHE = 300;
const ttsCache = new Map<string, CacheEntry>();
const inFlight = new Map<string, Promise<CacheEntry>>();

function touchCache(key: string, entry: CacheEntry) {
  if (ttsCache.has(key)) ttsCache.delete(key);
  ttsCache.set(key, entry);
  if (ttsCache.size > MAX_CACHE) {
    const oldest = ttsCache.keys().next().value;
    if (oldest !== undefined) ttsCache.delete(oldest);
  }
}

type PacenoteLang = "id" | "en" | "ja";

function buildStylePrompt(urgency: string, lang: PacenoteLang): string {
  const persona =
    lang === "en"
      ? "English-speaking British WRC professional rally co-driver"
      : lang === "ja"
        ? "Japanese professional WRC rally co-driver"
        : "Indonesian professional WRC rally co-driver";
  if (urgency === "caution") {
    return `Urgent, sharp, authoritative ${persona} calling a hazard pacenote cleanly over a helmet intercom; crisp fast cadence, steady pitch, zero hesitation.`;
  }
  if (urgency === "jump") {
    return `Focused, brisk, decisive ${persona} calling a crest jump pacenote over a helmet intercom; clean motorsport rhythm.`;
  }
  return `Calm, crisp, rhythmic, ${persona} reading corner pacenotes concisely and clearly over a rally helmet intercom; natural fast motorsport pacing.`;
}

async function synthesizePacenote(text: string, urgency: string, lang: PacenoteLang): Promise<CacheEntry> {
  if (!ttsAi) {
    const err = new Error("GEMINI_API_KEY is not configured in Settings > Secrets.");
    (err as Error & { status?: number }).status = 503;
    throw err;
  }

  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const response = await ttsAi.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text,
                speechMetadata: {
                  style: buildStylePrompt(urgency, lang),
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ["AUDIO"],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: "Charon" },
            },
          },
        },
      });

      const parts = response.candidates?.[0]?.content?.parts ?? [];
      const inlineData = parts.find((p) => p.inlineData?.data)?.inlineData;
      const base64Audio = inlineData?.data;
      if (!base64Audio) {
        throw new Error("Gemini TTS returned an empty audio payload.");
      }
      return {
        audioBase64: base64Audio,
        mimeType: inlineData?.mimeType || "audio/wav",
      };
    } catch (err: unknown) {
      lastError = err;
      const status =
        typeof err === "object" && err !== null && "status" in err
          ? Number((err as { status?: number }).status)
          : 0;
      const rawMsg = err instanceof Error ? err.message : String(err);
      const isQuota = status === 429 || rawMsg.includes("RESOURCE_EXHAUSTED") || rawMsg.includes("quota");
      const retryable = !isQuota && (status === 500 || status === 503 || status === 0);
      if (!retryable || attempt === 2) break;
      await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
    }
  }
  throw lastError;
}

function parseFriendlyTtsError(err: unknown): { status: number; message: string; code: string } {
  let status =
    typeof err === "object" && err !== null && "status" in err
      ? Number((err as { status?: number }).status) || 500
      : 500;
  let message = err instanceof Error ? err.message : "Failed to synthesize co-driver audio.";
  let apiStatus = "";

  // SDK errors frequently embed JSON payloads inside err.message
  const trimmed = message.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as { error?: { code?: number; message?: string; status?: string } };
      if (parsed?.error) {
        if (parsed.error.code) status = parsed.error.code;
        if (parsed.error.status) apiStatus = parsed.error.status;
        if (parsed.error.message) message = parsed.error.message.split("\n")[0];
      }
    } catch {
      // keep fallback text
    }
  }

  if (status === 429 || apiStatus === "RESOURCE_EXHAUSTED") {
    return {
      status: 429,
      code: "QUOTA_EXCEEDED",
      message: "Gemini TTS free-tier daily quota reached (429). Check Settings > Secrets for a billing-enabled API key.",
    };
  }
  if (status === 503 && message.includes("GEMINI_API_KEY")) {
    return { status: 503, code: "NO_API_KEY", message };
  }
  if (status === 400 || status === 403) {
    return {
      status,
      code: "API_KEY_ERROR",
      message: "Gemini TTS API key error. Verify GEMINI_API_KEY in Settings > Secrets.",
    };
  }
  return {
    status: status >= 400 && status < 600 ? status : 500,
    code: "TTS_ERROR",
    message: message.length > 160 ? `${message.slice(0, 157)}...` : message,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "32kb" }));

  app.post("/api/tts/pacenote", async (req, res) => {
    try {
      const rawText = typeof req.body?.text === "string" ? req.body.text.trim() : "";
      const rawUrgency = typeof req.body?.urgency === "string" ? req.body.urgency : "normal";
      const urgency = rawUrgency === "caution" || rawUrgency === "jump" ? rawUrgency : "normal";
      const rawLang = typeof req.body?.lang === "string" ? req.body.lang : "id";
      const lang: PacenoteLang = rawLang === "en" || rawLang === "ja" ? rawLang : "id";

      if (!rawText || rawText.length > 220) {
        res.status(400).json({ error: "Invalid pacenote text." });
        return;
      }

      const key = `${lang}::${urgency}::${rawText}`;
      const cached = ttsCache.get(key);
      if (cached) {
        touchCache(key, cached);
        res.json({ ...cached, cached: true });
        return;
      }

      let job = inFlight.get(key);
      if (!job) {
        job = synthesizePacenote(rawText, urgency, lang).then((entry) => {
          touchCache(key, entry);
          return entry;
        });
        inFlight.set(key, job);
      }

      try {
        const entry = await job;
        res.json({ ...entry, cached: false });
      } finally {
        inFlight.delete(key);
      }
    } catch (err: unknown) {
      const parsed = parseFriendlyTtsError(err);
      res.status(parsed.status).json({ error: parsed.message, code: parsed.code });
    }
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: process.env.DISABLE_HMR !== "true" },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("/{*path}", (_req, res) => {
      const indexHtml = path.join(distDir, "index.html");
      if (fs.existsSync(indexHtml)) res.sendFile(indexHtml);
      else res.status(404).send("Build missing. Run npm run build first.");
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Server failed to start:", err);
  process.exit(1);
});
