import { FollowAPIError } from "@follow-app/client-sdk"
import { beforeEach, describe, expect, test, vi } from "vitest"

import { apiContext } from "../../context"
import type { FollowAPI } from "../../types"
import { provideCustomAIProviderSettings } from "../custom-ai/provider"
import { useEntryStore } from "../entry/store"
import type { EntryModel } from "../entry/types"
import { SummaryGeneratingStatus } from "./enum"
import { summarySyncService, useSummaryStore } from "./store"
import { getGenerateSummaryStatusId } from "./utils"

const { insertSummaryMock } = vi.hoisted(() => ({
  insertSummaryMock: vi.fn(),
}))

vi.mock("@follow/database/services/entry", () => ({
  EntryService: { patch: vi.fn() },
}))

vi.mock("@follow/database/services/summary", () => ({
  summaryService: {
    getAllSummaries: vi.fn(),
    insertSummary: insertSummaryMock,
    reset: vi.fn(),
  },
}))

const createEntry = (id: string): EntryModel => ({
  id,
  guid: `${id}-guid`,
  insertedAt: new Date("2026-01-01T00:00:00.000Z"),
  publishedAt: new Date("2026-01-01T00:00:00.000Z"),
})

describe("summarySyncService", () => {
  const entryId = "entry-1"
  const actionLanguage = "en"
  const target = "content"
  const summaryApiMock = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()

    useEntryStore.setState({
      data: {
        [entryId]: createEntry(entryId),
      },
    })
    useSummaryStore.setState({
      data: {},
      generatingStatus: {},
    })
    apiContext.provide({
      ai: {
        summary: summaryApiMock,
      },
    } as unknown as FollowAPI)
  })

  test.each([
    { apiData: null, expected: null },
    { apiData: "", expected: null },
  ])(
    "treats empty API summary data as unavailable instead of payment failure",
    async ({ apiData, expected }) => {
      summaryApiMock.mockResolvedValue({ data: apiData })

      await expect(
        summarySyncService.generateSummary({
          entryId,
          target,
          actionLanguage,
        }),
      ).resolves.toBe(expected)

      expect(insertSummaryMock).not.toHaveBeenCalled()
      expect(
        useSummaryStore.getState().generatingStatus[
          getGenerateSummaryStatusId(entryId, actionLanguage, target)
        ],
      ).toBe(SummaryGeneratingStatus.Success)
    },
  )

  test("keeps real API payment errors for the upgrade prompt", async () => {
    const paymentError = new FollowAPIError("Payment required", 402)
    summaryApiMock.mockRejectedValue(paymentError)

    await expect(
      summarySyncService.generateSummary({
        entryId,
        target,
        actionLanguage,
      }),
    ).rejects.toBe(paymentError)

    expect(
      useSummaryStore.getState().generatingStatus[
        getGenerateSummaryStatusId(entryId, actionLanguage, target)
      ],
    ).toBe(SummaryGeneratingStatus.Error)
  })

  test("summarizes on this device with a custom AI provider, loading the content first", async () => {
    // Content is only fetched for real entry ids
    const bizEntryId = "132271570944012345"
    const getEntryMock = vi.fn().mockResolvedValue({
      data: {
        entries: {
          ...createEntry(bizEntryId),
          id: bizEntryId,
          title: "Foxes",
          content: "<p>Foxes are small omnivorous mammals.</p>",
        },
        feeds: { id: "feed-1", type: "feed" },
      },
    })
    apiContext.provide({
      ai: { summary: summaryApiMock },
      entries: { get: getEntryMock },
    } as unknown as FollowAPI)
    useEntryStore.setState({
      data: { [bizEntryId]: { ...createEntry(bizEntryId), title: "Foxes" } },
    })
    provideCustomAIProviderSettings(() => ({
      enabled: true,
      baseURL: "https://ai.example.com/v1",
      apiKey: "key",
      model: "test-model",
    }))
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: "**TL;DR**: Foxes are mammals." } }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        ),
    )
    vi.stubGlobal("fetch", fetchMock)

    try {
      await expect(
        summarySyncService.generateSummary({ entryId: bizEntryId, target, actionLanguage }),
      ).resolves.toBe("**TL;DR**: Foxes are mammals.")
    } finally {
      vi.unstubAllGlobals()
      provideCustomAIProviderSettings(() => null)
    }

    expect(summaryApiMock).not.toHaveBeenCalled()
    expect(getEntryMock).toHaveBeenCalledWith({ id: bizEntryId })
    const body = JSON.parse(
      (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string,
    ) as {
      messages: { content: string }[]
    }
    expect(body.messages[1]!.content).toBe("Title: Foxes\n\nFoxes are small omnivorous mammals.")
    expect(insertSummaryMock).toHaveBeenCalled()
  })
})
