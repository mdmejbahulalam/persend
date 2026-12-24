// The "what do you want to share?" page. Window titles come from other programs, so they are escaped.
const escape = (text) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

exports.pickerHtml = (sources) => `<!doctype html><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>Share your screen</title>
<style>
  body { margin: 0; padding: 16px; font: 13px "Segoe UI", sans-serif; background: #fff; color: #171b2e; }
  h1 { font-size: 16px; margin: 0 0 12px; }
  main { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 12px; }
  a { display: block; padding: 8px; border: 1px solid #dde0ea; border-radius: 8px; color: inherit; text-decoration: none; }
  a:hover, a:focus-visible { border-color: #4f46e5; outline: 2px solid #4f46e5; }
  img { display: block; width: 100%; height: 112px; object-fit: contain; background: #f2f3f8; margin-bottom: 6px; }
  span { display: block; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  p { margin: 16px 0 0; } p a { display: inline-block; }
</style>
<h1>Choose what to share</h1>
<main>${sources.map((s, i) => `<a href="persend-pick:${i}"><img alt="" src="${escape(s.thumbnail)}"><span>${escape(s.name)}</span></a>`).join("")}</main>
<p><a href="persend-pick:cancel">Cancel</a></p>`;
