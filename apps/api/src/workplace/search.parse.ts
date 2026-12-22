// Understands from:, in:, after:, before:, has:file and has:link; everything else is search words.
export function parseSearch(input: string) {
  let from: string | undefined, inChannel: string | undefined, after: Date | undefined, before: Date | undefined;
  let hasFile = false, hasLink = false;
  const words: string[] = [];
  for (const [token] of input.matchAll(/\w+:"[^"]*"|\S+/g)) {
    const [, key, raw] = /^(from|in|after|before|has):(.+)$/i.exec(token) ?? [];
    const value = raw?.replace(/^"|"$/g, "") ?? "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : undefined;
    const name = key?.toLowerCase();
    if (name === "from") from = value.replace(/^@/, "").replace(/[%_\\]/g, "\\$&");
    else if (name === "in") inChannel = value.replace(/^#/, "").replace(/[%_\\]/g, "\\$&");
    else if (name === "after" && date && !Number.isNaN(+date)) after = new Date(+date + 86_400_000);
    else if (name === "before" && date && !Number.isNaN(+date)) before = date;
    else if (name === "has" && value.toLowerCase() === "file") hasFile = true;
    else if (name === "has" && value.toLowerCase() === "link") hasLink = true;
    else words.push(token);
  }
  const terms = (words.join(" ").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 10).map((w) => `${w}:*`).join(" & ");
  return {
    text: words.join(" "), terms, from, in: inChannel, after, before, hasFile, hasLink,
    filtered: Boolean(from || inChannel || after || before || hasFile || hasLink),
  };
}
