import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

export interface Page { url: string; text: string }
export interface DocLink { title: string; url: string; description: string }

const privateNets = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16]] as const) privateNets.addSubnet(net, bits);
for (const [net, bits] of [['::', 127], ['fc00::', 7], ['fe80::', 10]] as const) privateNets.addSubnet(net, bits, 'ipv6');

/** Customers choose this URL, so it must not become a way to read our internal network. */
export async function assertPublic(raw: string, host?: string): Promise<URL> {
  const url = new URL(raw);
  if (url.protocol !== 'https:') throw new Error('Documentation URL must use https');
  if (host && url.hostname !== host) throw new Error(`Refusing to leave ${host} for ${url.hostname}`);
  const name = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = isIP(name) ? [{ address: name, family: isIP(name) }] : await lookup(name, { all: true });
  if (addresses.some((a) => privateNets.check(a.address, a.family === 6 ? 'ipv6' : 'ipv4'))) throw new Error(`${url.hostname} is a private address`);
  return url;
}

async function get(raw: string, host: string): Promise<{ text: string; type: string } | null> {
  let target = raw;
  for (let hop = 0; hop < 5; hop++) {
    const url = await assertPublic(target, host);
    const res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { accept: 'text/markdown, text/plain' } });
    if (res.status >= 300 && res.status < 400) { target = new URL(res.headers.get('location') ?? '', url).href; continue; }
    if (!res.ok) return null;
    const text = await res.text();
    if (text.length > 1_000_000) throw new Error(`${raw} is too large`);
    return { text, type: res.headers.get('content-type') ?? '' };
  }
  throw new Error(`Too many redirects for ${raw}`);
}

export function parseIndex(text: string, hostname: string): DocLink[] {
  // [ \t], not \s: a link without a description must not swallow the line after it.
  return [...text.matchAll(/^[ \t]*-[ \t]*\[([^\]]+)\]\((https:\/\/[^)\s]+)\):?[ \t]*(.*)$/gm)]
    .map(([, title, url, description]) => ({ title: title!, url: url!, description: description! }))
    .filter((l) => new URL(l.url).hostname === hostname && l.url.endsWith('.md'));
}

/** Reads the site's llms.txt index, the convention for agent-readable docs. */
export async function readIndex(docsUrl: string): Promise<DocLink[]> {
  const { origin, hostname } = await assertPublic(docsUrl);
  const index = await get(`${origin}/llms.txt`, hostname);
  if (!index || index.type.includes('html')) throw new Error(`${hostname} has no llms.txt. This prototype cannot read HTML-only docs yet.`);
  const links = parseIndex(index.text, hostname);
  if (!links.length) throw new Error(`No readable pages in ${origin}/llms.txt`);
  return links;
}

export async function readPages(urls: string[]): Promise<Page[]> {
  const pages = await Promise.all(urls.map(async (url) => {
    const page = await get(url, new URL(url).hostname);
    if (!page || page.type.includes('html')) throw new Error(`Could not read ${url} as text`);
    return { url, text: page.text };
  }));
  return pages;
}
