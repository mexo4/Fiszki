/**
 * Generator identyfikatorów.
 * `crypto.randomUUID()` działa tylko w „bezpiecznym kontekście” (https lub localhost).
 * Na telefonie otwierającym http://192.168.x.x nie jest dostępny – wtedy używamy
 * `crypto.getRandomValues`, który działa wszędzie.
 */
export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}
