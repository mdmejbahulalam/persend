// For addresses that customers type in (identity providers, webhooks): never reach into our own network.
import { lookup } from "node:dns";
import * as http from "node:http";
import * as https from "node:https";
import { BlockList, isIP, type LookupFunction } from "node:net";
import type { ServerEnv } from "@persend/shared";

const blocked = new BlockList();
for (const [net, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16],
  ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]] as const) blocked.addSubnet(net, prefix, "ipv4");
for (const [net, prefix] of [["::", 128], ["::1", 128], ["64:ff9b::", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) blocked.addSubnet(net, prefix, "ipv6");

export const isPrivateAddress = (address: string) => blocked.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

const MAX_BYTES = 1024 * 1024;
export type SafeFetch = (url: string, init?: { method?: string; headers?: Record<string, string>; body?: unknown }) => Promise<Response>;

export function safeFetch(env: ServerEnv): SafeFetch {
  const allow = env.ALLOW_PRIVATE_URLS;
  // Checked on the address actually connected to, so a name that changes its answer gains nothing.
  const guarded: LookupFunction = (host, options, done) => {
    lookup(host, { ...options, all: true }, (error, addresses) => {
      if (error) return done(error, "", 4);
      if (!allow && addresses.some((a) => isPrivateAddress(a.address))) return done(new Error("That address is not allowed"), "", 4);
      if ((options as { all?: boolean }).all) return (done as unknown as (e: null, a: typeof addresses) => void)(null, addresses);
      done(null, addresses[0]!.address, addresses[0]!.family);
    });
  };
  return (raw, init = {}) => new Promise((resolve, reject) => {
    const url = new URL(raw);
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (url.username || url.password || !(url.protocol === "https:" || (allow && url.protocol === "http:"))) return reject(new Error("Use an https address"));
    if (!allow && isIP(host) && isPrivateAddress(host)) return reject(new Error("That address is not allowed"));
    const body = init.body == null ? undefined : String(init.body);
    // Redirects are returned as they are, never followed.
    const request = (url.protocol === "https:" ? https : http).request(url, {
      method: init.method ?? "GET", lookup: guarded, signal: AbortSignal.timeout(10_000),
      headers: { ...init.headers, ...(body !== undefined && { "content-length": String(Buffer.byteLength(body)) }) },
    }, (res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      res.on("data", (chunk: Buffer) => {
        if ((size += chunk.length) > MAX_BYTES) request.destroy(new Error("The response was too large"));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve(new Response([204, 304].includes(res.statusCode!) ? null : Buffer.concat(chunks), {
        status: res.statusCode!, headers: Object.entries(res.headers).flatMap(([k, v]) => (v === undefined ? [] : [[k, String(v)] as [string, string]])),
      })));
      res.on("error", reject);
    });
    request.on("error", reject);
    request.end(body);
  });
}
