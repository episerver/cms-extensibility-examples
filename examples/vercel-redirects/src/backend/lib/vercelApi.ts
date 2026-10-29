const BASE_URL = 'https://api.vercel.com';
const TIMEOUT_MS = 20_000;

export class VercelApiError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
    this.name = 'VercelApiError';
  }
}

interface RequestOptions {
  query?: Record<string, string | number | undefined>;
  body?: unknown;
}

export async function vercelFetch<T>(
  token: string,
  method: 'GET' | 'PUT' | 'PATCH' | 'POST' | 'DELETE',
  path: string,
  {query, body}: RequestOptions = {},
): Promise<T> {
  const url = new URL(path, BASE_URL);
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== '') {
      url.searchParams.set(key, String(value));
    }
  }

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      ...(body !== undefined ? {'Content-Type': 'application/json'} : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  const text = await res.text();
  let json: unknown = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    // Non-JSON body, fall back to the status text below.
  }

  if (!res.ok) {
    const apiError = (json as {error?: {message?: string; code?: string}} | null)?.error;
    throw new VercelApiError(res.status, apiError?.message ?? `Vercel API responded with ${res.status}.`, apiError?.code);
  }
  return json as T;
}
