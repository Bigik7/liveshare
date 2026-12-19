const ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";

export function createId(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = "";
  for (let index = 0; index < length; index += 1) {
    out += ALPHABET[bytes[index]! % ALPHABET.length];
  }
  return out;
}

export function isSessionId(value: string): boolean {
  return /^[a-z0-9]{8}$/.test(value);
}

export function isToken(value: string): boolean {
  return /^[a-z0-9]{20,32}$/.test(value);
}

export function isPeerId(value: string): boolean {
  return /^[a-z0-9]{8,16}$/.test(value);
}
