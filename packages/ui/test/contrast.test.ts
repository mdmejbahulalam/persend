import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(new URL("../src/tokens.css", import.meta.url), "utf8");
const tokens = (selector: RegExp) => Object.fromEntries(
  [...css.match(selector)![1]!.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((t) => [t[1]!, t[2]!]),
);
const light = tokens(/:root\s*\{([^}]*)\}/);
const dark = tokens(/:root\[data-theme="dark"\]\s*\{([^}]*)\}/);

// Dark is written twice: chosen in the app, or followed from the device. They must not drift apart.
it("has the same dark colours however dark was picked", () => {
  expect(tokens(/:root:not\(\[data-theme="light"\]\)\s*\{([^}]*)\}/)).toEqual(dark);
});

const luminance = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};
const ratio = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe.each([["light", light], ["dark", dark]])("%s theme contrast (WCAG AA)", (_, t) => {
  it.each(["text", "muted", "primary", "secondary", "success", "danger", "warning-text"])("%s text is readable", (token) => {
    for (const surface of ["background", "surface"]) {
      expect(ratio(t[token]!, t[surface]!), `${token} on ${surface}`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it("button text is readable", () => expect(ratio(t["on-primary"]!, t["primary"]!)).toBeGreaterThanOrEqual(4.5));
});
