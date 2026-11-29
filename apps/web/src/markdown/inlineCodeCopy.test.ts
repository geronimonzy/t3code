import { expect, it } from "vite-plus/test";
import { wordsHast } from "./wordsHast";
import { canCopyInlineCode } from "./inlineCodeCopy";
it("recognizes the inline marker emitted by static markdown and leaves links and selections alone", () => {
  const paragraph = wordsHast("Copy `something`", {
    math: false,
    breaks: false,
    escapeHtml: false,
    insights: false,
    extensions: {},
  }).children[0];
  const code = paragraph?.type === "element" ? paragraph.children[1] : null;
  const marked = code?.type === "element" && code.properties.dataInlineCode !== undefined;
  expect(canCopyInlineCode(marked, false, false)).toBe(true);
  expect(canCopyInlineCode(marked, true, false)).toBe(false);
  expect(canCopyInlineCode(marked, false, true)).toBe(false);
  expect(canCopyInlineCode(false, false, false)).toBe(false);
});
