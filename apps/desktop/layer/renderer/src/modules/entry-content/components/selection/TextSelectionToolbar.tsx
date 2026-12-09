import { Spring } from "@follow/components/constants/spring.js"
import { RootPortal } from "@follow/components/ui/portal/index.js"
import type { SupportedActionLanguage } from "@follow/shared"
import { explainSelection } from "@follow/store/custom-ai/explain"
import { getActiveCustomAIProvider } from "@follow/store/custom-ai/provider"
import { getEntry } from "@follow/store/entry/getter"
import { cn } from "@follow/utils"
import { m } from "motion/react"
import type { CSSProperties, MouseEventHandler } from "react"
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"

import { getActionLanguage, useIsCustomAIProviderReady } from "~/atoms/settings/general"
import { Markdown } from "~/components/ui/markdown/Markdown"
import { PlainModal } from "~/components/ui/modal/stacked/custom-modal"
import { useModalStack } from "~/components/ui/modal/stacked/hooks"
import { copyToClipboard } from "~/lib/clipboard"
import type { TextSelectionEvent } from "~/lib/simple-text-selection"

import { SharePosterModal } from "./SharePosterModal"

const styles = {
  toolbar: {
    backgroundImage:
      "linear-gradient(to bottom right, rgba(var(--color-background) / 0.98), rgba(var(--color-background) / 0.95))",
    boxShadow:
      "0 8px 24px rgba(0, 0, 0, 0.12), 0 4px 12px rgba(0, 0, 0, 0.08), 0 2px 6px rgba(0, 0, 0, 0.06), 0 4px 16px hsl(var(--fo-a) / 0.08), 0 2px 8px hsl(var(--fo-a) / 0.06), 0 1px 3px rgba(0, 0, 0, 0.04)",
  } as CSSProperties,
  innerGlow: {
    background:
      "linear-gradient(to bottom right, hsl(var(--fo-a) / 0.02), transparent, hsl(var(--fo-a) / 0.02))",
  } as CSSProperties,
}

type TextSelectionToolbarProps = {
  selection: TextSelectionEvent | null
  onRequestClose: () => void
  onAskAI?: (selection: TextSelectionEvent) => void
  entryId?: string
}

const DEFAULT_DIMENSIONS = {
  width: 220,
  height: 48,
}

const VIEWPORT_PADDING = 12

type Explanation = { status: "loading" | "done" | "error"; text: string }

export function TextSelectionToolbar({
  selection,
  onRequestClose,
  onAskAI,
  entryId,
}: TextSelectionToolbarProps) {
  const { t } = useTranslation()
  const { present } = useModalStack()
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const [toolbarSize, setToolbarSize] = useState(DEFAULT_DIMENSIONS)
  const [copied, setCopied] = useState(false)
  const [viewport, setViewport] = useState(() => getViewport())
  const isCustomAIProviderReady = useIsCustomAIProviderReady()
  const [explanation, setExplanation] = useState<Explanation | null>(null)
  const explainAbortRef = useRef<AbortController | null>(null)

  // A new selection starts without the explanation of the previous one
  useEffect(() => {
    setExplanation(null)
    return () => explainAbortRef.current?.abort()
  }, [selection])

  useEffect(() => {
    const handleResize = () => setViewport(getViewport())
    window.addEventListener("resize", handleResize)
    return () => {
      window.removeEventListener("resize", handleResize)
    }
  }, [])

  useEffect(() => {
    if (!selection) return

    const handleScroll = (event: Event) => {
      // Scrolling a long explanation inside the toolbar keeps it open
      if (toolbarRef.current?.contains(event.target as Node)) return
      onRequestClose()
    }
    window.addEventListener("scroll", handleScroll, true)
    return () => {
      window.removeEventListener("scroll", handleScroll, true)
    }
  }, [selection, onRequestClose])

  useLayoutEffect(() => {
    if (!selection || !toolbarRef.current) return
    const rect = toolbarRef.current.getBoundingClientRect()
    setToolbarSize({
      width: rect.width || DEFAULT_DIMENSIONS.width,
      height: rect.height || DEFAULT_DIMENSIONS.height,
    })
  }, [selection, copied, explanation])

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  const position = useMemo(() => {
    if (!selection) return null
    const { rect } = selection
    const toolbarHeight = toolbarSize.height || DEFAULT_DIMENSIONS.height
    const toolbarWidth = toolbarSize.width || DEFAULT_DIMENSIONS.width
    const viewportWidth = viewport.width || toolbarWidth

    let top = rect.top - toolbarHeight - VIEWPORT_PADDING
    if (top < VIEWPORT_PADDING) {
      top = rect.bottom + VIEWPORT_PADDING
    }

    let left = rect.left + rect.width / 2 - toolbarWidth / 2
    const maxLeft = Math.max(VIEWPORT_PADDING, viewportWidth - toolbarWidth - VIEWPORT_PADDING)
    left = clamp(left, VIEWPORT_PADDING, maxLeft)

    return { top, left }
  }, [selection, toolbarSize, viewport])

  const handleCopy = useCallback(async () => {
    if (!selection) return
    await copyToClipboard(selection.selectedText)
    setCopied(true)
  }, [selection])

  const handleShare = useCallback(() => {
    if (!selection || !entryId) return
    present({
      CustomModalComponent: PlainModal,
      title: t("entry_content.selection_toolbar.share_poster"),
      id: "share-poster",
      content: () => <SharePosterModal selectedText={selection.selectedText} entryId={entryId} />,
      clickOutsideToDismiss: true,
    })
    onRequestClose()
  }, [selection, entryId, present, onRequestClose, t])

  const handleExplain = useCallback(async () => {
    const provider = getActiveCustomAIProvider()
    if (!selection || !provider) return
    explainAbortRef.current?.abort()
    const controller = new AbortController()
    explainAbortRef.current = controller

    setExplanation({ status: "loading", text: "" })
    try {
      const text = await explainSelection(provider, {
        text: selection.selectedText,
        articleTitle: entryId ? getEntry(entryId)?.title : undefined,
        language: getActionLanguage() as SupportedActionLanguage,
        signal: controller.signal,
      })
      if (!controller.signal.aborted) setExplanation({ status: "done", text })
    } catch (error) {
      if (!controller.signal.aborted) {
        setExplanation({ status: "error", text: (error as Error).message })
      }
    }
  }, [selection, entryId])

  const handleMouseDown: MouseEventHandler<HTMLDivElement> = (event) => {
    event.preventDefault()
  }

  if (!selection || !position) return null

  return (
    <RootPortal>
      <m.div
        ref={toolbarRef}
        style={{
          top: position.top,
          left: position.left,
          ...styles.toolbar,
        }}
        className="pointer-events-auto fixed z-[70] rounded-xl border border-border/50 bg-material-ultra-thick p-px backdrop-blur-background"
        onMouseDown={handleMouseDown}
        layout="position"
        initial={{ opacity: 0, y: 4, scale: 0.95 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={Spring.presets.smooth}
      >
        {/* Inner glow layer */}
        <div className="pointer-events-none absolute inset-0 rounded-xl" style={styles.innerGlow} />
        <div className="relative flex items-center gap-1 text-[0.85rem] font-medium text-text">
          <ToolbarButton
            iconClassName={copied ? "i-mgc-check-cute-re" : "i-mgc-copy-cute-re"}
            label={
              copied
                ? t("entry_content.selection_toolbar.copied")
                : t("entry_content.selection_toolbar.copy")
            }
            onClick={handleCopy}
            active={copied}
          />
          {entryId ? (
            <ToolbarButton
              iconClassName="i-mgc-share-forward-cute-re"
              label={t("entry_content.selection_toolbar.share")}
              onClick={handleShare}
            />
          ) : null}
          {isCustomAIProviderReady ? (
            <ToolbarButton
              iconClassName="i-mgc-translate-2-cute-re"
              label={t("entry_content.selection_toolbar.explain")}
              onClick={handleExplain}
              active={!!explanation}
            />
          ) : null}
          {onAskAI ? (
            <ToolbarButton
              iconClassName="i-mingcute-sparkles-2-line"
              label={t("entry_content.selection_toolbar.ask_ai")}
              onClick={() => onAskAI(selection)}
            />
          ) : null}
        </div>
        {explanation ? (
          <div className="relative max-h-[50vh] w-[min(26rem,calc(100vw-1.5rem))] overflow-y-auto border-t border-border/50 px-3 py-2.5 text-sm text-text">
            {explanation.status === "loading" ? (
              <div className="flex items-center gap-2 text-text-secondary">
                <i className="i-mgc-loading-3-cute-re animate-spin" />
                <span>{t("entry_content.selection_toolbar.explaining")}</span>
              </div>
            ) : explanation.status === "error" ? (
              <p className="text-red">{explanation.text}</p>
            ) : (
              <Markdown className="prose-sm max-w-none prose-p:my-1 prose-ul:my-1">
                {explanation.text}
              </Markdown>
            )}
          </div>
        ) : null}
      </m.div>
    </RootPortal>
  )
}

type ToolbarButtonProps = {
  iconClassName: string
  label: string
  onClick?: () => void
  active?: boolean
}

function ToolbarButton({ iconClassName, label, onClick, active }: ToolbarButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm transition-all duration-200",
        active
          ? "bg-fill/80 text-text shadow-sm"
          : "text-text-secondary hover:bg-fill/60 hover:text-text active:scale-95",
      )}
      aria-label={label}
    >
      <i className={cn("text-base", iconClassName)} />
      <span>{label}</span>
    </button>
  )
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max)

function getViewport() {
  if (typeof window === "undefined") {
    return { width: 0, height: 0 }
  }

  return { width: window.innerWidth, height: window.innerHeight }
}
