const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/*
 * The session lives in an HttpOnly cookie set by the API, which page script can't read; every
 * request just sends it along (credentials: "include", needed when the API is on another port
 * in development).
 */

const LEGACY_TOKEN_KEY = "channelbase_token";
let legacyMigration: Promise<void> | undefined;

/**
 * Browsers signed in before the cookie kept the token in localStorage. Trade it for the cookie
 * once, then delete it, so those users stay signed in and the token leaves script reach.
 */
function migrateLegacyToken(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  legacyMigration ??= (async () => {
    let token: string | null = null;
    try {
      token = window.localStorage.getItem(LEGACY_TOKEN_KEY);
      window.localStorage.removeItem(LEGACY_TOKEN_KEY);
    } catch {
      return;
    }
    if (!token) return;
    await fetch(`${API_URL}/auth/session`, { method: "POST", credentials: "include", headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  })();
  return legacyMigration;
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  await migrateLegacyToken();
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
    },
  });

  if (response.status === 204) return undefined as T;

  const isJson = response.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await response.json().catch(() => undefined) : undefined;

  if (!response.ok) {
    throw new ApiError(response.status, (body as { error?: string })?.error ?? response.statusText, body);
  }
  return body as T;
}

export const api = {
  get: <T>(path: string) => request<T>(path),
  post: <T>(path: string, data?: unknown) => request<T>(path, { method: "POST", body: data ? JSON.stringify(data) : undefined }),
  patch: <T>(path: string, data?: unknown) => request<T>(path, { method: "PATCH", body: data ? JSON.stringify(data) : undefined }),
  delete: <T>(path: string) => request<T>(path, { method: "DELETE" }),
};

export function apiUrl(path: string): string {
  return `${API_URL}${path}`;
}

export function openEventStream(path: string, onMessage: (data: string) => void, onError?: () => void): () => void {
  // The session cookie authenticates the stream; withCredentials sends it to the API's port in development.
  const source = new EventSource(`${API_URL}${path}`, { withCredentials: true });
  source.onmessage = (event) => onMessage(event.data);
  source.onerror = () => {
    onError?.();
  };
  return () => source.close();
}
