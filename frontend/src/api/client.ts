const API_URL = (import.meta.env.VITE_API_URL ?? "").replace(/\/+$/, "");

interface ApiErrorDetails {
  /** Requests to the weather service that this browser can make in the server's place. */
  weatherUrls?: string[];
  /** Seconds after which the same request should work. */
  waitS?: number | null;
}

/** An API failure with a message that is safe to show to the user. */
export class ApiError extends Error {
  readonly status: number; // 0 when the server could not be reached
  readonly weatherUrls: string[];
  readonly waitS: number | null;

  constructor(message: string, status: number, details: ApiErrorDetails = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.weatherUrls = details.weatherUrls ?? [];
    this.waitS = details.waitS ?? null;
  }

  /** Trouble on the way or on the server may pass; a request it refuses stays refused. */
  get mayPass(): boolean {
    return this.status === 0 || this.status >= 500 || this.waitS !== null;
  }
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      // Only with a body: any such header costs an extra request, which asks the API's site
      // whether it accepts it (a CORS preflight).
      headers: init.body ? { "Content-Type": "application/json" } : undefined,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("Can't reach the server. Check your connection and try again.", 0);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const { weather_urls } = (body ?? {}) as { weather_urls?: string[] };
    throw new ApiError(errorMessage(body, response.status), response.status, {
      weatherUrls: weather_urls,
    });
  }
  return body as T;
}

function errorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const record = body as Record<string, unknown>;
    if (typeof record.detail === "string") return record.detail;
    // DRF field errors: {"departure": ["Departure is in the past."], ...}
    for (const [field, messages] of Object.entries(record)) {
      const first = Array.isArray(messages) ? messages[0] : undefined;
      if (typeof first === "string") {
        const label = fieldLabel(field);
        const says = field === "non_field_errors" || first.startsWith(label);
        return says ? first : `${label}: ${first}`;
      }
    }
  }
  return status >= 500
    ? "The server had a problem. Please try again in a moment."
    : `Request failed (${status}).`;
}

function fieldLabel(field: string): string {
  const label = field.replace(/_/g, " ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}
