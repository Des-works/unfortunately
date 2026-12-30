// A small client for an OpenAI compatible chat completions service.
// It sends no key: in production the base URL is a connector gateway that adds it.

export interface Usage {
  prompt_tokens?: number;
  completion_tokens?: number;
}

export interface Ask {
  system: string;
  text: string;
  /** A JPEG. */
  image?: Buffer;
  timeoutMs: number;
}

export interface Model {
  ask(request: Ask): Promise<{ text: string; usage: Usage }>;
}

export function chatModel(baseUrl: string, name: string): Model {
  const endpoint = `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
  return {
    async ask({ system, text, image, timeoutMs }) {
      const content: object[] = [{ type: "text", text }];
      if (image) content.push({ type: "image_url", image_url: { url: `data:image/jpeg;base64,${image.toString("base64")}` } });
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          model: name,
          messages: [{ role: "system", content: system }, { role: "user", content }],
          response_format: { type: "json_object" },
          temperature: 0.4,
          max_tokens: 1500,
        }),
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) throw new Error(`the model service answered ${response.status}`);
      const body = (await response.json()) as { choices?: { message?: { content?: unknown } }[]; usage?: Usage };
      const answer = body.choices?.[0]?.message?.content;
      if (typeof answer !== "string") throw new Error("the model service sent no text");
      return { text: answer, usage: body.usage ?? {} };
    },
  };
}

/** The only two settings: MODEL_BASE_URL and MODEL_NAME. Without both there is no model. */
export function modelFromEnv(env: NodeJS.ProcessEnv = process.env): Model | null {
  return env.MODEL_BASE_URL && env.MODEL_NAME ? chatModel(env.MODEL_BASE_URL, env.MODEL_NAME) : null;
}
