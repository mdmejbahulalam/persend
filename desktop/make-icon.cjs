// Draws build/icon.png from the brand mark, using the repository's Playwright browser.
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("@playwright/test");

(async () => {
  const svg = fs.readFileSync(path.join(__dirname, "../apps/web/public/brand/persend-mark.svg"), "base64");
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 512, height: 512 } });
  await page.setContent(`<body style="margin:0"><img src="data:image/svg+xml;base64,${svg}" style="width:512px;height:512px">`);
  fs.mkdirSync(path.join(__dirname, "build"), { recursive: true });
  await page.screenshot({ path: path.join(__dirname, "build/icon.png"), omitBackground: true });
  await browser.close();
})();
