import { config } from "./config.js";

const MAX_BYTES = config.systemUploadLimitMb * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 20_000;
const MAX_REDIRECTS = 5;

export function isAllowedSource(url: URL) {
  return url.protocol === "https:" && config.systemSourceHosts.includes(url.hostname.toLowerCase());
}

function refuseUnallowed(url: URL) {
  if (url.protocol !== "https:") throw new Error(`Systems are fetched over HTTPS only, and that is ${url.protocol}//.`);
  if (!isAllowedSource(url))
    throw new Error(
      `This server does not fetch systems from ${url.hostname}. Allowed hosts: ${config.systemSourceHosts.join(", ")}.`
    );
}

/**
 * A GET that follows redirects itself, so every hop is checked rather than only
 * the address that was typed. A redirect is the ordinary case here — codeload
 * hands off to an object store — and it is also how an allowlist is escaped if
 * the check happens once at the start.
 */
async function fetchAllowed(target: string, accept: string, theme = false): Promise<Response> {
  let url = new URL(target);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (theme) {
      if (
        url.protocol !== "https:" ||
        url.username ||
        url.password ||
        url.port ||
        !config.themeSourceHosts.includes(url.hostname)
      )
        throw new Error("Use an HTTPS theme URL on an allowed host: " + config.themeSourceHosts.join(", "));
    } else refuseUnallowed(url);
    const response = await fetch(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: {
        accept,
        "user-agent": "devils-toys",
        ...(!theme && config.githubToken && url.hostname === "api.github.com"
          ? { authorization: `Bearer ${config.githubToken}` }
          : {})
      }
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) throw new Error(`${url.hostname} redirected without saying where.`);
      url = new URL(location, url);
      continue;
    }
    if (!response.ok)
      throw new Error(`${url.hostname} answered ${response.status} for that ${theme ? "theme" : "system"}.`);
    return response;
  }
  throw new Error("That download redirected too many times.");
}

/**
 * Reads a response body with a running total, so an oversized download is
 * abandoned partway rather than held in memory in full and measured afterwards.
 * `content-length` is checked first where it is offered, and never trusted alone.
 */
async function readCapped(response: Response, limit = MAX_BYTES): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > limit) throw new Error("That download is larger than this server accepts.");
  if (!response.body) throw new Error("That download arrived empty.");

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("That download is larger than this server accepts.");
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function download(target: string, accept: string, limit = MAX_BYTES, theme = false) {
  return readCapped(await fetchAllowed(target, accept, theme), limit);
}
