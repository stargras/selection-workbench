const HISTORY_BASE_DOMAINS = ['feishu.cn', 'larkoffice.com', 'larksuite.com'];

export function historyBaseLink(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    const trusted = HISTORY_BASE_DOMAINS.some((domain) => url.hostname === domain || url.hostname.endsWith('.' + domain));
    if (!trusted || url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/^\/base\/[a-zA-Z0-9]+\/?$/u.test(url.pathname)) return null;
    return url.href;
  } catch {
    return null;
  }
}
