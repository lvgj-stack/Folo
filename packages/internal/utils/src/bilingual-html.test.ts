import { describe, expect, it } from "vitest"

import { createBilingualDocument, isTextInScriptOf } from "./bilingual-html"

const translateAll = (segments: { id: number; text: string }[], prefix = "T:") =>
  new Map(segments.map(({ id, text }) => [id, `${prefix}${text}`]))

describe("createBilingualDocument", () => {
  it("adds a translated paragraph after each paragraph", () => {
    const doc = createBilingualDocument("<p>Hello <b>world</b></p><p>Second one</p>", {
      mode: "bilingual",
      lang: "zh-CN",
    })

    expect(doc.segments).toEqual([
      { id: 0, text: "Hello world" },
      { id: 1, text: "Second one" },
    ])
    expect(doc.apply(translateAll(doc.segments))).toBe(
      '<p>Hello <b>world</b></p><p lang="zh-CN">T:Hello world</p><p>Second one</p><p lang="zh-CN">T:Second one</p>',
    )
  })

  it("appends the translation inside list items, headings and table cells", () => {
    const doc = createBilingualDocument(
      "<h2>Title</h2><ul><li>First</li></ul><table><tr><td>Cell</td></tr></table>",
      { mode: "bilingual", lang: "zh-CN" },
    )

    expect(doc.segments.map((s) => s.text)).toEqual(["Title", "First", "Cell"])
    const html = doc.apply(translateAll(doc.segments))
    expect(html).toContain('<h2>Title<br><span lang="zh-CN">T:Title</span></h2>')
    expect(html).toContain('<li>First<br><span lang="zh-CN">T:First</span></li>')
    expect(html).toContain('<td>Cell<br><span lang="zh-CN">T:Cell</span></td>')
  })

  it("translates the text of a list item before its nested list separately", () => {
    const doc = createBilingualDocument("<ul><li>Parent<ul><li>Child</li></ul></li></ul>", {
      mode: "bilingual",
      lang: "zh-CN",
    })
    expect(doc.segments.map((s) => s.text)).toEqual(["Parent", "Child"])
  })

  it("leaves code blocks, media and text without letters alone", () => {
    const doc = createBilingualDocument(
      '<pre><code>const a = 1</code></pre><p><img src="a.png"></p><p>2024 — 42%</p><p>https://example.com/a</p><p>Use <code>npm</code> here</p>',
      { mode: "bilingual", lang: "zh-CN" },
    )
    expect(doc.segments.map((s) => s.text)).toEqual(["Use npm here"])
  })

  it("keeps a paragraph ending in a line break whole", () => {
    const doc = createBilingualDocument("<p>Text<br></p>", { mode: "bilingual", lang: "zh-CN" })
    expect(doc.apply(translateAll(doc.segments))).toBe('<p>Text<br></p><p lang="zh-CN">T:Text</p>')
  })

  it("splits social media text at blank lines", () => {
    const doc = createBilingualDocument("First line<br>still first<br><br>Second para", {
      mode: "bilingual",
      lang: "zh-CN",
    })

    expect(doc.segments.map((s) => s.text)).toEqual(["First line\nstill first", "Second para"])
    expect(doc.apply(translateAll(doc.segments))).toBe(
      'First line<br>still first<br><span lang="zh-CN">T:First line<br>still first</span><br><br>Second para<br><span lang="zh-CN">T:Second para</span>',
    )
  })

  it("replaces the text but keeps images in translation-only mode", () => {
    const doc = createBilingualDocument('<p><img src="a.png">Caption <a href="#">link</a></p>', {
      mode: "translation-only",
      lang: "zh-CN",
    })

    expect(doc.apply(new Map([[0, "说明 链接"]]))).toBe('<p><img src="a.png">说明 链接</p>')
  })

  it("applies translations as they arrive and skips segments already applied", () => {
    const doc = createBilingualDocument("<p>One</p><p>Two</p>", {
      mode: "bilingual",
      lang: "zh-CN",
    })

    expect(doc.apply(new Map([[1, "二"]]))).toBe('<p>One</p><p>Two</p><p lang="zh-CN">二</p>')
    expect(
      doc.apply(
        new Map([
          [0, "一"],
          [1, "二"],
        ]),
      ),
    ).toBe('<p>One</p><p lang="zh-CN">一</p><p>Two</p><p lang="zh-CN">二</p>')
  })

  it("skips the segments the caller marks", () => {
    const doc = createBilingualDocument("<p>English text</p><p>已经是中文了</p>", {
      mode: "bilingual",
      lang: "zh-CN",
      skipSegment: (text) => isTextInScriptOf(text, "zh-CN"),
    })
    expect(doc.segments.map((s) => s.text)).toEqual(["English text"])
  })
})

describe("isTextInScriptOf", () => {
  it("detects CJK text and never claims Latin targets", () => {
    expect(isTextInScriptOf("这是一段中文 with English", "zh-CN")).toBe(true)
    expect(isTextInScriptOf("使用 React 和 TypeScript 构建应用", "zh-CN")).toBe(true)
    expect(isTextInScriptOf("Mostly English text 中文", "zh-CN")).toBe(false)
    expect(isTextInScriptOf("これは日本語です", "ja")).toBe(true)
    expect(isTextInScriptOf("Already English", "en")).toBe(false)
  })
})
