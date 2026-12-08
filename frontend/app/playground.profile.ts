export type PlaygroundUser = { user_id: string; name: string; lastname: string | null };

export async function playgroundToken(): Promise<string> {
  const response = await fetch("/ws-access-token.json", { cache: "no-store" });
  if (response.status === 404) {
    throw new Error("Playground access token is missing. Start the combined playground with node frontend/scripts/start.test.server.mjs.");
  }
  if (!response.ok) throw new Error(`Test access token request failed (${response.status})`);
  return ((await response.json()) as { token: string }).token;
}

export async function profileRequest<T>(path = "", init?: RequestInit): Promise<T> {
  const response = await fetch(`/playground/profile${path}`, {
    ...init,
    credentials: "same-origin",
    cache: "no-store",
    headers: { Authorization: `Bearer ${await playgroundToken()}`, ...init?.headers },
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message ?? `Profile request failed (${response.status})`);
  return data as T;
}
