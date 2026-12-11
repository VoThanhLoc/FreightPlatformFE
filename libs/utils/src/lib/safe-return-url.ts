/**
 * Returns `value` only if it is an application-internal path such as
 * `/vehicles?page=2`, so a crafted `returnUrl` cannot redirect off-site
 * (open redirect). Protocol-relative (`//host`) and backslash tricks are rejected.
 */
export function safeReturnUrl(value: string | null | undefined): string | null {
  if (!value || !value.startsWith('/') || value.startsWith('//')) {
    return null;
  }
  if (value.includes('\\') || hasControlCharacter(value)) {
    return null;
  }
  return value;
}

function hasControlCharacter(value: string): boolean {
  return Array.from(value).some((char) => char.charCodeAt(0) < 0x20);
}
