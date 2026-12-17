export interface ModelMessage {
  role: "system" | "user";
  content: string;
}

export class ModelUnavailableError extends Error {
  constructor() {
    super("The language model is unavailable.");
    this.name = "ModelUnavailableError";
  }
}

interface GeminiResponse {
  candidates?: {
    content?: { parts?: { text?: unknown }[] };
    finishReason?: string;
  }[];
  promptFeedback?: { blockReason?: string };
}

export async function completeWithModel(messages: ModelMessage[]): Promise<string> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new ModelUnavailableError();

  const model = process.env.GEMINI_MODEL ?? "gemini-3.5-flash-lite";
  if (!/^[a-zA-Z0-9.-]+$/.test(model)) throw new ModelUnavailableError();
  const instructions = messages.filter((message) => message.role === "system").map((message) => message.content).join("\n\n");
  const input = messages.filter((message) => message.role === "user").map((message) => message.content).join("\n\n");
  let response: Response;
  try {
    response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: {
        "x-goog-api-key": apiKey,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: instructions }] },
        contents: [{ role: "user", parts: [{ text: input }] }],
        generationConfig: {
          maxOutputTokens: 500,
          responseMimeType: "application/json",
          temperature: 0.1,
        },
      }),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
  } catch {
    throw new ModelUnavailableError();
  }

  if (!response.ok) throw new ModelUnavailableError();
  let payload: GeminiResponse;
  try {
    payload = await response.json() as GeminiResponse;
  } catch {
    throw new ModelUnavailableError();
  }

  const content = payload.candidates?.[0]?.content?.parts
    ?.map((part) => part.text)
    .filter((text): text is string => typeof text === "string")
    .join("");
  if (typeof content !== "string" || !content.trim()) throw new ModelUnavailableError();
  return content;
}