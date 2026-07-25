export function normalizePhone(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function phonesMatch(a: string, b: string): boolean {
  const left = normalizePhone(a);
  const right = normalizePhone(b);

  if (!left || !right) return false;
  if (left === right) return true;

  for (const leftVariant of phoneVariants(left)) {
    for (const rightVariant of phoneVariants(right)) {
      if (leftVariant === rightVariant) return true;

      const minLength = 9;
      if (leftVariant.length >= minLength && rightVariant.length >= minLength) {
        if (
          leftVariant.endsWith(rightVariant.slice(-minLength)) ||
          rightVariant.endsWith(leftVariant.slice(-minLength))
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function phoneVariants(digits: string): string[] {
  const variants = new Set<string>([digits]);

  if (digits.startsWith('31') && digits.length >= 11) {
    variants.add(`0${digits.slice(2)}`);
    variants.add(digits.slice(2));
  }

  if (digits.startsWith('0') && digits.length >= 10) {
    variants.add(`31${digits.slice(1)}`);
    variants.add(digits.slice(1));
  }

  if (digits.startsWith('6') && digits.length === 9) {
    variants.add(`0${digits}`);
    variants.add(`31${digits}`);
  }

  return [...variants];
}

export function looksLikePhone(text: string): boolean {
  const trimmed = text.trim();
  const digits = normalizePhone(trimmed);

  if (digits.length < 8 || digits.length > 15) return false;

  return /^[\d+\s().-]+$/.test(trimmed);
}
