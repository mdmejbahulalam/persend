// A minimal browser: keeps cookies and sends the CSRF header.
export class Client {
  cookies = new Map<string, string>();
  constructor(private readonly base: string, private readonly origin = "http://localhost:3000") {}

  async request(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const form = body instanceof FormData;
    const res = await fetch(this.base + path, {
      method,
      redirect: "manual",
      headers: {
        Origin: this.origin,
        Cookie: [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
        "x-csrf-token": this.cookies.get("ps_csrf") ?? "",
        ...(body !== undefined && !form && { "Content-Type": "application/json" }),
        ...headers,
      },
      body: form ? body : body === undefined ? undefined : JSON.stringify(body),
    });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const [name, value] = pair!.split("=");
      if (value) this.cookies.set(name!, value);
      else this.cookies.delete(name!);
    }
    const text = await res.text();
    const json = res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : null;
    return { status: res.status, body: json, headers: res.headers };
  }
  get = (path: string) => this.request("GET", path);
  post = (path: string, body: unknown = {}) => this.request("POST", path, body);
  put = (path: string, body: unknown = {}) => this.request("PUT", path, body);
  patch = (path: string, body: unknown = {}) => this.request("PATCH", path, body);
  delete = (path: string, body?: unknown) => this.request("DELETE", path, body);
}
