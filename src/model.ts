// A small client for a chat model. A base URL ending in /v1beta is spoken to as
// Gemini's generateContent; anything else as OpenAI compatible chat completions.
// It sends no key: in production the base URL is a connector gateway that adds it.

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

export interface Ask {
  system: string;
  text: string;
  /** The shape of the JSON wanted, in Gemini's schema form. Others are only asked for JSON. */
  schema?: object;
  /** A JPEG. */
  image?: Buffer;
  /** For the whole ask, every model tried. */
  timeoutMs: number;
  /** Small work: only the last model on the list, the one with calls to spare. */
  spare?: boolean;
}

export interface Model {
  ask(request: Ask): Promise<{ text: string; usage: Usage }>;
}

export interface ModelOptions {
  /** Calls a day for each model name, to stop before the service's own limit. */
  dailyLimit?: number;
  now?: () => Date;
}

/** Below the 500 a day of the free tier this was built for. */
export const DAILY_LIMIT = 450;

/** Every model has had its calls for the day. */
export class DaySpent extends Error {
  override name = "DaySpent";
  constructor() {
    super("today's model calls are used up");
  }
}

/** Worth asking the next model: busy, over its limit, broken or slow. */
class Unwell extends Error {}

// The free tier's day turns over at midnight Pacific time.
const day = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" });

type Call = { url: string; body: object; read(reply: unknown): { text: unknown; usage: Usage } };

function chatCall(base: string, name: string, { system, text, image }: Ask): Call {
  const content: object[] = [{ type: "text", text }];
  if (image) content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.toString("base64")}` } });
  return {
    url: `${base}/chat/completions`,
    body: {
      model: name,
      messages: [{ role: "system", content: system }, { role: "user", content }],
      response_format: { type: "json_object" },
      temperature: 0.4,
      max_tokens: 1500,
    },
    read(reply) {
      const body = reply as { choices?: { message?: { content?: unknown } }[]; usage?: Usage };
      return { text: body.choices?.[0]?.message?.content, usage: body.usage ?? {} };
    },
  };
}

function geminiCall(base: string, name: string, { system, text, image, schema }: Ask): Call {
  const parts: object[] = [{ text }];
  if (image) parts.push({ inlineData: { mimeType: "image/jpeg", data: image.toString("base64") } });
  return {
    url: `${base}/models/${encodeURIComponent(name)}:generateContent`,
    // No temperature: these models ignore it and may one day refuse it.
    body: {
      systemInstruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts }],
      // A little thought first. The limit counts thinking as well as the answer.
      generationConfig: { responseMimeType: "application/json", responseSchema: schema, maxOutputTokens: 8192, thinkingConfig: { thinkingLevel: "low" } },
    },
    read(reply) {
      const body = reply as {
        candidates?: { content?: { parts?: { text?: unknown; thought?: boolean }[] } }[];
        usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
      };
      const said = body.candidates?.[0]?.content?.parts?.filter((p) => !p.thought && typeof p.text === "string");
      const used = body.usageMetadata;
      return {
        text: said?.length ? said.map((p) => p.text).join("") : undefined,
        usage: used
          ? { prompt_tokens: used.promptTokenCount, completion_tokens: (used.candidatesTokenCount ?? 0) + (used.thoughtsTokenCount ?? 0) }
          : {},
      };
    },
  };
}

async function send(call: Call, timeoutMs: number): Promise<{ text: string; usage: Usage }> {
  let response: Response;
  let reply: unknown;
  try {
    response = await fetch(call.url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(call.body),
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (response.ok) reply = await response.json();
  } catch (error) {
    if ((error as Error).name === "TimeoutError") throw Object.assign(new Unwell("timed out"), { name: "TimeoutError" });
    throw error;
  }
  if (!response.ok) {
    const message = `the model service answered ${response.status}`;
    throw response.status === 429 || response.status >= 500 ? new Unwell(message) : new Error(message);
  }
  const { text, usage } = call.read(reply);
  if (typeof text !== "string") throw new Error("the model service sent no text");
  return { text, usage };
}

/** `names` is one model or a comma separated list, tried in that order. */
export function chatModel(baseUrl: string, names: string, options: ModelOptions = {}): Model {
  const base = baseUrl.replace(/\/+$/, "");
  const build = base.endsWith("/v1beta") ? geminiCall : chatCall;
  const list = names.split(",").map((n) => n.trim()).filter(Boolean);
  const limit = options.dailyLimit ?? DAILY_LIMIT;
  const now = options.now ?? (() => new Date());
  const calls = new Map<string, number>();
  let today = "";

  return {
    async ask(request) {
      const date = day.format(now());
      if (date !== today) {
        today = date;
        calls.clear();
      }
      const open = list.slice(request.spare ? -1 : 0).filter((n) => (calls.get(n) ?? 0) < limit);
      const deadline = Date.now() + request.timeoutMs;
      // The models ahead of the last share three fifths of the time; the rest is kept for it.
      const ahead = deadline - request.timeoutMs * 0.4;
      let failure: Error = new DaySpent();
      for (const [i, name] of open.entries()) {
        const share = Math.ceil((i < open.length - 1 ? ahead : deadline) - Date.now());
        if (share <= 0) continue;
        calls.set(name, (calls.get(name) ?? 0) + 1);
        try {
          return await send(build(base, name, request), share);
        } catch (error) {
          if (!(error instanceof Unwell)) throw error;
          failure = error;
        }
      }
      throw failure;
    },
  };
}

/** For our own letters: they leave the better models' daily calls to visitors. */
export const spareOnly = (model: Model | null): Model | null => model && { ask: (request) => model.ask({ ...request, spare: true }) };

/** MODEL_BASE_URL and MODEL_NAME. Without both there is no model. MODEL_DAILY_LIMIT is optional. */
export function modelFromEnv(env: NodeJS.ProcessEnv = process.env): Model | null {
  return env.MODEL_BASE_URL && env.MODEL_NAME
    ? chatModel(env.MODEL_BASE_URL, env.MODEL_NAME, { dailyLimit: Number(env.MODEL_DAILY_LIMIT) || undefined })
    : null;
}
