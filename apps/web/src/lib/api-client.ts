/**
 * Resolve the API base URL from Vite env (`VITE_API_URL` preferred, `VITE_API_BASE_URL` fallback).
 * Accepts either a bare backend origin (e.g. `https://icms-api.onrender.com`) or a `/api/v1` base URL.
 */
export function resolveApiBaseUrl(raw?: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    return '/api/v1';
  }
  const normalized = trimmed.replace(/\/+$/, '');
  return normalized.endsWith('/api/v1') ? normalized : `${normalized}/api/v1`;
}

export const API_BASE_URL = resolveApiBaseUrl(
  import.meta.env.VITE_API_URL ?? import.meta.env.VITE_API_BASE_URL,
);

export interface ApiEnvelope<T> {
  data: T;
  meta: {
    timestamp: string;
    [key: string]: unknown;
  };
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<ApiEnvelope<T>> {
  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...init,
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...init?.headers,
    },
  });

  const payload = await response.json().catch(() => null);

  if (!response.ok) {
    const err = payload?.error;
    throw new ApiError(
      response.status,
      err?.code ?? 'REQUEST_FAILED',
      err?.message ?? response.statusText,
      err?.details ?? [],
    );
  }

  return payload as ApiEnvelope<T>;
}
