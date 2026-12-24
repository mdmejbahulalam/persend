// Which addresses the app window may show, and which go to the person's own browser.
const parse = (url) => { try { return new URL(url); } catch { return null; } };

exports.isAppUrl = (url, appUrl) => parse(url)?.origin === new URL(appUrl).origin;
// Never hand file:, or other programs' schemes, to Windows.
exports.isSafeExternal = (url) => ["https:", "http:", "mailto:"].includes(parse(url)?.protocol);
