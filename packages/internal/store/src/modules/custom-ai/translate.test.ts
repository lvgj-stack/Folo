import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { parseJSONObjectReply, requestChatCompletion } from "./client"
import { chunkSegments, translateEntries, translateSegments } from "./translate"

const provider = { baseURL: "https://ai.example.com/v1", apiKey: "key", model: "test-model" }

type ChatBody = { messages: { role: string; content: string }[]; response_format?: unknown }

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })

const chatReply = (content: string) => jsonResponse({ choices: [{ message: { content } }] })

/** Answers every request by prefixing each JSON value with "译:" */
const translatingFetch = vi.fn(async (_url: string, init: RequestInit) => {
  const body = JSON.parse(init.body as string) as ChatBody
  const input = JSON.parse(body.messages.at(-1)!.content) as Record<string, string>
  const output = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, `译:${v}`]))
  return chatReply(JSON.stringify(output))
})

describe("custom AI translation", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", translatingFetch)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
  })

  it("chunks segments by size and count", () => {
    const segments = Array.from({ length: 5 }, (_, id) => ({ id, text: "x".repeat(10) }))
    expect(chunkSegments(segments, { maxChars: 25, maxSegments: 10 }).map((c) => c.length)).toEqual(
      [2, 2, 1],
    )
    expect(
      chunkSegments(segments, { maxChars: 1000, maxSegments: 2 }).map((c) => c.length),
    ).toEqual([2, 2, 1])
  })

  it("reads JSON replies wrapped in a code fence", () => {
    expect(parseJSONObjectReply('```json\n{"0":"一"}\n```')).toEqual({ "0": "一" })
    expect(parseJSONObjectReply("not json")).toBeNull()
    expect(parseJSONObjectReply("[1,2]")).toBeNull()
  })

  it("sends the model, key and JSON mode to the chat completions endpoint", async () => {
    const { translations, complete } = await translateSegments(
      provider,
      [{ id: 0, text: "Hello" }],
      { language: "zh-CN" },
    )

    expect(translations.get(0)).toBe("译:Hello")
    expect(complete).toBe(true)
    const [url, init] = translatingFetch.mock.calls[0]!
    expect(url).toBe("https://ai.example.com/v1/chat/completions")
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer key")
    const body = JSON.parse(init.body as string) as ChatBody & { model: string }
    expect(body.model).toBe("test-model")
    expect(body.response_format).toEqual({ type: "json_object" })
    expect(body.messages[0]!.content).toContain("Simplified Chinese")
  })

  it("retries without JSON mode when the provider rejects it", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        jsonResponse({ error: { message: "response_format unsupported" } }, 400),
      )
      .mockResolvedValueOnce(chatReply('Here you go: {"0":"你好"}'))
    vi.stubGlobal("fetch", fetchMock)

    const { translations } = await translateSegments(provider, [{ id: 0, text: "Hi" }], {
      language: "zh-CN",
    })

    expect(translations.get(0)).toBe("你好")
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const secondBody = JSON.parse(fetchMock.mock.calls[1]![1].body as string) as ChatBody
    expect(secondBody.response_format).toBeUndefined()
  })

  it("reports a partial translation as incomplete and throws when nothing was translated", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => chatReply('{"0":"一"}')),
    )
    const partial = await translateSegments(
      provider,
      [
        { id: 0, text: "One" },
        { id: 1, text: "Two" },
      ],
      { language: "zh-CN" },
    )
    expect(partial.complete).toBe(false)
    expect([...partial.translations]).toEqual([[0, "一"]])

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => jsonResponse({ error: { message: "invalid api key" } }, 401)),
    )
    await expect(
      translateSegments(provider, [{ id: 0, text: "One" }], { language: "zh-CN" }),
    ).rejects.toThrow("AI provider error 401: invalid api key")
  })

  it("translates titles and HTML of several entries in one pool and reports progress", async () => {
    const progress: number[] = []
    const { translations, incompleteEntryIds } = await translateEntries(
      provider,
      [
        {
          entryId: "a",
          texts: { title: "Title A" },
          htmls: {
            content:
              "<h1>Heading</h1><p>First paragraph.</p><pre><code>code()</code></pre><p>已经是中文。</p>",
          },
        },
        { entryId: "b", texts: { title: "已经是中文标题" }, htmls: { content: "Short post" } },
      ],
      {
        language: "zh-CN",
        mode: "bilingual",
        onProgress: (partial) => progress.push(partial.size),
      },
    )

    expect(incompleteEntryIds.size).toBe(0)
    expect(translations.get("a")).toEqual({
      title: "译:Title A",
      content:
        '<h1>Heading<br><span lang="zh-CN">译:Heading</span></h1><p>First paragraph.</p><p lang="zh-CN">译:First paragraph.</p><pre><code>code()</code></pre><p>已经是中文。</p>',
    })
    expect(translations.get("b")).toEqual({
      content: 'Short post<br><span lang="zh-CN">译:Short post</span>',
    })
    // Four short segments fit in one request
    expect(translatingFetch).toHaveBeenCalledTimes(1)
    expect(progress).toEqual([2])
  })

  it("explains an unreachable provider", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch")
      }),
    )
    await expect(
      requestChatCompletion(provider, { messages: [{ role: "user", content: "hi" }] }),
    ).rejects.toThrow("Cannot reach the AI provider at https://ai.example.com/v1: Failed to fetch")
  })
})
