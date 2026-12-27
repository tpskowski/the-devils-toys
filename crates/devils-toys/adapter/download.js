import { config } from "../../../server/src/config.js";
export function download(target, accept, limit = config.systemUploadLimitMb * 1024 * 1024, theme = false) {
  return deferWork("download", { target, accept, limit, theme });
}
export function isAllowedSource(url) {
  return url.protocol === "https:" && config.systemSourceHosts.includes(url.hostname.toLowerCase());
}
