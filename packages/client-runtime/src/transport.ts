import type { AttachmentRef } from "@codeforge/contracts";

interface TransportHandlers {
  onOpen(): void;
  onMessage(text: string): void;
  onClose(): void;
}

export interface Transport {
  send(text: string): void;
  close(): void;
}

/** Opens one connection; the client calls it again to reconnect. */
export type TransportFactory = (handlers: TransportHandlers, ticket: string | null) => Transport;

/** The browser (and Node 22+) WebSocket. Private to this package: UI code never touches it. */
export function webSocketTransport(url: string): TransportFactory {
  return (handlers, ticket) => {
    // The ticket is single-use and expires in seconds; the device token never goes in a URL.
    const socket = new WebSocket(ticket ? `${url}?ticket=${encodeURIComponent(ticket)}` : url);
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      handlers.onClose();
    };
    socket.onopen = () => handlers.onOpen();
    socket.onmessage = (event) => {
      if (typeof event.data === "string") handlers.onMessage(event.data);
    };
    socket.onclose = close;
    socket.onerror = () => socket.close();
    return {
      send: (text) => {
        if (socket.readyState === WebSocket.OPEN) socket.send(text);
      },
      close: () => socket.close(),
    };
  };
}

/**
 * Exchanges a device token for a connection ticket over HTTP (08). Null when the server does not
 * accept the token; a network failure rejects (the client retries).
 */
export function httpTicketSource(
  baseUrl: string,
  getToken: () => string | null,
): () => Promise<string | null> {
  return async () => {
    const token = getToken();
    if (!token) return null;
    const response = await fetch(`${baseUrl}/api/ticket`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error(`ticket request failed: ${response.status}`);
    return ((await response.json()) as { ticket: string }).ticket;
  };
}

/**
 * Uploads one file (`POST /api/attachments`, run scope). The server stores it in the data
 * directory and returns its reference; the bytes never travel inside a command (08).
 */
export async function uploadAttachment(
  baseUrl: string,
  token: string | null,
  file: Blob,
  name: string,
): Promise<{ ok: true; ref: AttachmentRef } | { ok: false; code: string; message: string }> {
  const response = await fetch(`${baseUrl}/api/attachments?name=${encodeURIComponent(name)}`, {
    method: "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": file.type || "application/octet-stream",
    },
    body: file,
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      ok: false,
      code: String(body.code ?? "internal"),
      message: String(body.message ?? "Upload failed."),
    };
  }
  return { ok: true, ref: body as unknown as AttachmentRef };
}

/**
 * Stores an image for an account's mark (`POST /api/account-icons`, admin scope). The server
 * names it by its content; the account then wears it through `instance.update` (decision 251).
 */
export async function uploadAccountIcon(
  baseUrl: string,
  token: string | null,
  image: Blob,
): Promise<{ ok: true; file: string } | { ok: false; code: string; message: string }> {
  const response = await fetch(`${baseUrl}/api/account-icons`, {
    method: "POST",
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      "content-type": image.type || "application/octet-stream",
    },
    body: image,
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok || typeof body.file !== "string") {
    return {
      ok: false,
      code: String(body.code ?? "internal"),
      message: String(body.message ?? "Upload failed."),
    };
  }
  return { ok: true, file: body.file };
}

/** An older page of a thread's history over HTTP (08), as `history.page` returns it. */
export function httpHistorySource(baseUrl: string, getToken: () => Promise<string | null>) {
  return async (threadId: string, beforeOrdinal: number, limit: number): Promise<unknown> => {
    const token = await getToken();
    const response = await fetch(
      `${baseUrl}/api/threads/${encodeURIComponent(threadId)}/history?beforeOrdinal=${beforeOrdinal}&limit=${limit}`,
      { headers: token ? { authorization: `Bearer ${token}` } : {} },
    );
    if (!response.ok) throw new Error(`history page failed: ${response.status}`);
    return response.json();
  };
}

/** Redeems a pairing code for a device token (`POST /api/pair`). */
export async function redeemPairing(
  baseUrl: string,
  code: string,
  label: string,
): Promise<{ token: string; deviceId: string } | { error: { code: string; message: string } }> {
  const response = await fetch(`${baseUrl}/api/pair`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, label }),
  });
  const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) {
    return {
      error: {
        code: String(body.code ?? "internal"),
        message: String(body.message ?? "Pairing failed."),
      },
    };
  }
  return { token: String(body.token), deviceId: String(body.deviceId) };
}

/** The same origin the page was loaded from: the bundle never embeds a server address. */
export function sameOriginSocketUrl(location: { protocol: string; host: string }): string {
  return `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws`;
}
