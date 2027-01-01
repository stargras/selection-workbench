export async function localJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (!path.startsWith('/api/')) throw new Error('仅允许本机应用 API');
  const response = await fetch(path, { ...options, credentials: 'omit', redirect: 'error',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Local': '1', ...options.headers } });
  const value = await response.json();
  if (!response.ok) throw new Error([value.message ?? value.error?.message ?? '请求未完成'].flat().join('；'));
  return value as T;
}
