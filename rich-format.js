// A fence closed implicitly at end-of-message must remain a code sample.
export function markViews(tokens, text) {
  const lines = text.split(/\r?\n/);
  for (const token of tokens) {
    if (
      token.type !== "fence" ||
      token.info.trim() !== "uwa-ui" ||
      token.level !== 0
    )
      continue;
    const [start, end] = token.map;
    const closing = lines[end - 1]?.trim();
    if (
      !/^(?: {4}| *\t)/.test(lines[end - 1]) &&
      end - start > 1 &&
      closing?.length >= token.markup.length &&
      [...closing].every((ch) => ch === token.markup[0]) &&
      token.content.length <= 200000
    )
      token.attrSet("data-embed", "true");
  }
}
