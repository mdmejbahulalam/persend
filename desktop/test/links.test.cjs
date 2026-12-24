const test = require("node:test");
const assert = require("node:assert");
const { isAppUrl, isSafeExternal } = require("../src/links.cjs");

const APP = "https://persend.up.railway.app";

test("only PerSend's own origin stays in the window", () => {
  assert.ok(isAppUrl(`${APP}/w/acme`, APP));
  assert.ok(!isAppUrl("https://persend.up.railway.app.evil.example/", APP));
  assert.ok(!isAppUrl("http://persend.up.railway.app/", APP));
  assert.ok(!isAppUrl("not a url", APP));
});

test("only web and mail links are handed to Windows", () => {
  assert.ok(isSafeExternal("https://example.com"));
  assert.ok(isSafeExternal("mailto:a@example.com"));
  assert.ok(!isSafeExternal("file:///C:/Windows/System32/calc.exe"));
  assert.ok(!isSafeExternal("ms-msdt:/id"));
});

test("a window title can't add markup to the share picker", () => {
  const { pickerHtml } = require("../src/picker.cjs");
  const html = pickerHtml([{ name: '<a href="persend-pick:0">x</a>', thumbnail: "data:image/jpeg;base64,AA==" }]);
  assert.ok(!html.includes('<a href="persend-pick:0">x'));
  assert.ok(html.includes("&#60;a href=&#34;persend-pick:0&#34;&#62;x"));
});
