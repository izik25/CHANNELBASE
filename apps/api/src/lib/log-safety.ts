/**
 * Query parameters that carry credentials: the session token on SSE and OAuth-start URLs
 * (EventSource and full-page navigations can't send headers), and Google's OAuth callback values.
 */
const SECRET_QUERY_PARAMS = new Set(["token", "code", "state"]);

/** The URL with credential-bearing query values replaced, safe to write to logs. */
export function scrubUrl(url: string | undefined): string | undefined {
  if (!url || !url.includes("?")) return url;
  const [path, query] = url.split("?", 2) as [string, string];
  const params = new URLSearchParams(query);
  for (const key of [...params.keys()]) {
    if (SECRET_QUERY_PARAMS.has(key.toLowerCase())) params.set(key, "[REDACTED]");
  }
  return `${path}?${params.toString()}`;
}
