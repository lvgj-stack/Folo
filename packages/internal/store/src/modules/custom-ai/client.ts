import type { ReadyCustomAIProvider } from "@follow/shared/settings/custom-ai"

export interface ChatMessage {
  role: "system" | "user" | "assistant"
  content: string
}

export class CustomAIRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message)
    this.name = "CustomAIRequestError"
  }
}

const DEFAULT_TIMEOUT_MS = 120_000

type ChatCompletionContent = string | { type?: string; text?: string }[] | null | undefined

interface ChatCompletionResponse {
  choices?: { message?: { content?: ChatCompletionContent } }[]
  error?: { message?: string } | string
}

const readContent = (content: ChatCompletionContent) => {
  if (typeof content === "string") return content
  if (Array.isArray(content)) return content.map((part) => part.text ?? "").join("")
  return ""
}

const readErrorMessage = async (response: Response) => {
  const text = await response.text().catch(() => "")
  try {
    const json = JSON.parse(text) as ChatCompletionResponse
    const error = typeof json.error === "string" ? json.error : json.error?.message
    if (error) return error
  } catch {
    // Not JSON, use the text as it is
  }
  return text.slice(0, 300) || response.statusText
}

const postChatCompletion = async (
  provider: ReadyCustomAIProvider,
  body: Record<string, unknown>,
  timeoutMs: number,
  signal?: AbortSignal,
) => {
  // AbortSignal.timeout and AbortSignal.any are missing in React Native, so abort by hand
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const abort = () => controller.abort()
  signal?.addEventListener("abort", abort)

  try {
    return await fetch(`${provider.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${provider.apiKey}`,
      },
      body: JSON.stringify({ model: provider.model, ...body }),
      signal: controller.signal,
    })
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted) {
      throw new CustomAIRequestError(`The AI provider did not answer within ${timeoutMs / 1000}s`)
    }
    throw new CustomAIRequestError(
      `Cannot reach the AI provider at ${provider.baseURL}: ${(error as Error).message}`,
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener("abort", abort)
  }
}

/** Sends a chat completion request to an OpenAI-compatible API and returns the reply text */
export const requestChatCompletion = async (
  provider: ReadyCustomAIProvider,
  {
    messages,
    json = false,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    signal,
  }: {
    messages: ChatMessage[]
    /** Ask for a JSON object reply where the provider supports it */
    json?: boolean
    timeoutMs?: number
    signal?: AbortSignal
  },
): Promise<string> => {
  let response = await postChatCompletion(
    provider,
    { messages, ...(json ? { response_format: { type: "json_object" } } : {}) },
    timeoutMs,
    signal,
  )

  // Some OpenAI-compatible providers reject response_format; the prompt asks for JSON anyway
  if (json && response.status === 400) {
    response = await postChatCompletion(provider, { messages }, timeoutMs, signal)
  }

  if (!response.ok) {
    throw new CustomAIRequestError(
      `AI provider error ${response.status}: ${await readErrorMessage(response)}`,
      response.status,
    )
  }

  const data = (await response.json()) as ChatCompletionResponse
  const content = readContent(data.choices?.[0]?.message?.content).trim()
  if (!content) {
    throw new CustomAIRequestError("The AI provider returned an empty reply")
  }
  return content
}

/** Lists the model ids an OpenAI-compatible API offers, for suggestions while choosing one */
export const listModels = async ({
  baseURL,
  apiKey,
}: {
  baseURL: string
  apiKey: string
}): Promise<string[]> => {
  const url = baseURL.trim().replace(/\/+$/, "")
  if (!/^https?:\/\//i.test(url) || !apiKey.trim()) return []
  const response = await fetch(`${url}/models`, {
    headers: { Authorization: `Bearer ${apiKey.trim()}` },
  })
  if (!response.ok) {
    throw new CustomAIRequestError(
      `AI provider error ${response.status}: ${await readErrorMessage(response)}`,
      response.status,
    )
  }
  const data = (await response.json()) as { data?: { id?: unknown }[] }
  return (data.data ?? [])
    .map((model) => model.id)
    .filter((id): id is string => typeof id === "string")
    .sort()
}

/** Reads the JSON object in a model reply, which may be wrapped in a Markdown code fence */
export const parseJSONObjectReply = (reply: string): Record<string, unknown> | null => {
  const start = reply.indexOf("{")
  const end = reply.lastIndexOf("}")
  if (start === -1 || end <= start) return null
  try {
    const value = JSON.parse(reply.slice(start, end + 1)) as unknown
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}
