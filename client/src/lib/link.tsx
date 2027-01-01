import type { AnchorHTMLAttributes } from 'react';

export function UniversalLink({ to, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { to: string }) {
  let destination: URL;
  try { destination = new URL(to, location.origin); } catch { return <span>{children}</span>; }
  if (!['http:', 'https:'].includes(destination.protocol) || destination.username || destination.password) return <span>{children}</span>;
  return <a {...props} href={destination.href} rel="noopener noreferrer">{children}</a>;
}
