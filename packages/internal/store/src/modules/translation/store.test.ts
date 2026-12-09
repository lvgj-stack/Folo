import { UserRole } from "@follow/constants"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import { apiContext } from "../../context"
import type { FollowAPI } from "../../types"
import { provideCustomAIProviderSettings } from "../custom-ai/provider"
import { useEntryStore } from "../entry/store"
import type { EntryModel } from "../entry/types"
import { useUserStore } from "../user/store"
import { translationSyncService, useTranslationStore } from "./store"

const { insertTranslationMock } = vi.hoisted(() => ({
  insertTranslationMock: vi.fn(),
}))

vi.mock("@follow/database/services/translation", () => ({
  TranslationService: {
    getTranslationToHydrate: vi.fn(),
    insertTranslation: insertTranslationMock,
    reset: vi.fn(),
  },
}))

const entryId = "entry-1"

const createEntry = (): EntryModel => ({
  id: entryId,
  guid: `${entryId}-guid`,
  title: "The quick brown fox jumps over the lazy dog",
  content:
    "<p>This is the first paragraph of a rather long English article about foxes.</p><p>And here is the second paragraph, still written in English.</p>",
  insertedAt: new Date("2026-01-01T00:00:00.000Z"),
  publishedAt: new Date("2026-01-01T00:00:00.000Z"),
})

const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
  const body = JSON.parse(init.body as string) as { messages: { content: string }[] }
  const input = JSON.parse(body.messages.at(-1)!.content) as Record<string, string>
  const output = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, `译:${v}`]))
  return new Response(
    JSON.stringify({ choices: [{ message: { content: JSON.stringify(output) } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  )
})

describe("translationSyncService with a custom AI provider", () => {
  const translationBatchMock = vi.fn()

  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock)
    useEntryStore.setState({ data: { [entryId]: createEntry() } })
    useTranslationStore.setState({ data: {} })
    useUserStore.setState({ role: UserRole.Free })
    apiContext.provide({ ai: { translationBatch: translationBatchMock } } as unknown as FollowAPI)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.clearAllMocks()
    provideCustomAIProviderSettings(() => null)
  })

  test("translates on this device for a free plan, without the Folo server", async () => {
    provideCustomAIProviderSettings(() => ({
      enabled: true,
      baseURL: "https://ai.example.com/v1/",
      apiKey: "key",
      model: "test-model",
    }))

    const result = await translationSyncService.generateTranslation({
      entryId,
      language: "zh-CN",
      withContent: true,
      target: "content",
      mode: "bilingual",
    })

    expect(translationBatchMock).not.toHaveBeenCalled()
    expect(fetchMock.mock.calls[0]![0]).toBe("https://ai.example.com/v1/chat/completions")
    expect(result?.title).toBe("译:The quick brown fox jumps over the lazy dog")
    expect(result?.content).toContain(
      '<p lang="zh-CN">译:This is the first paragraph of a rather long English article about foxes.</p>',
    )
    expect(useTranslationStore.getState().data[entryId]?.["zh-CN"]?.content).toBe(result?.content)
    expect(insertTranslationMock).toHaveBeenCalledWith(result)
  })

  test("stays off for a free plan when the provider is disabled or incomplete", async () => {
    provideCustomAIProviderSettings(() => ({
      enabled: true,
      baseURL: "https://ai.example.com/v1",
      apiKey: "",
      model: "test-model",
    }))

    const result = await translationSyncService.generateTranslation({
      entryId,
      language: "zh-CN",
      target: "content",
    })

    expect(result).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(translationBatchMock).not.toHaveBeenCalled()
  })
})
