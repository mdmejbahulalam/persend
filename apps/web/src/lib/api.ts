// Browser API client. Sends the CSRF header and renews an expired access token once.
export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly details?: { path: string; message: string }[]) {
    super(message);
  }
}

const csrf = () => document.cookie.match(/(?:^|; )ps_csrf=([^;]+)/)?.[1] ?? "";

async function send(method: string, path: string, body?: unknown) {
  const form = body instanceof FormData;
  return fetch(`/api/v1${path}`, {
    method,
    credentials: "same-origin",
    headers: { "x-csrf-token": csrf(), ...(body !== undefined && !form && { "Content-Type": "application/json" }) },
    body: form ? body : body === undefined ? undefined : JSON.stringify(body),
  });
}

let refreshing: Promise<boolean> | null = null;

/** One refresh at a time, across tabs where the browser supports locks. */
function refresh() {
  refreshing ??= (async () => {
    const run = async () => {
      const res = await send("POST", "/auth/refresh");
      return res.ok || res.status === 409;
    };
    return navigator.locks ? navigator.locks.request("persend-refresh", run) : run();
  })().finally(() => (refreshing = null));
  return refreshing;
}

export async function api<T = void>(path: string, options: { method?: string; body?: unknown } = {}): Promise<T> {
  const { method = "GET", body } = options;
  let res: Response;
  try {
    res = await send(method, path, body);
    if (res.status === 401 && !path.startsWith("/auth/") && (await refresh())) res = await send(method, path, body);
  } catch {
    throw new ApiError(0, "NETWORK", "Can't reach the server. Check your connection and try again.");
  }
  if (!res.ok) {
    const error = (await res.json().catch(() => null))?.error;
    throw new ApiError(res.status, error?.code ?? "UNKNOWN", error?.message ?? "Something went wrong", error?.details);
  }
  const type = res.headers.get("content-type");
  return (type?.includes("json") ? await res.json() : undefined) as T;
}

export const errorMessage = (error: unknown) =>
  error instanceof ApiError ? (error.details?.[0] ? `${error.details[0].path}: ${error.details[0].message}` : error.message) : "Something went wrong";

/** Only same-site paths, so a crafted link cannot send people elsewhere after sign-in. */
export const safeNext = (value: string | null) => (value && /^\/(?![/\\])/.test(value) ? value : null);
