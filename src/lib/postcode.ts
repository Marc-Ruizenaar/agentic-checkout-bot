export function normalizePostcode(postcode: string): string {
  return postcode.replace(/\s/g, '').toUpperCase();
}

export function postcodesMatch(a: string, b: string): boolean {
  const left = normalizePostcode(a);
  const right = normalizePostcode(b);
  return Boolean(left && right && left === right);
}
