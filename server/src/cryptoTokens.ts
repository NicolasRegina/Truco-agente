import { randomBytes, randomInt } from 'node:crypto';

export const HUMAN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function randomAlphabetCode(
  length: number,
  alphabet: string = HUMAN_CODE_ALPHABET
): string {
  let code = '';
  for (let i = 0; i < length; i++) {
    code += alphabet[randomInt(0, alphabet.length)];
  }
  return code;
}

export function generateRoomId(): string {
  return randomAlphabetCode(6);
}

export function generateReconnectToken(): string {
  return randomBytes(24).toString('base64url');
}

export function generateDeviceToken(): string {
  return randomBytes(32).toString('base64url');
}

export function generateProfileSyncCode(): string {
  return `TRUCO-${randomAlphabetCode(6)}`;
}

export function generateEphemeralSyncCode(): string {
  return `TRUCO-${randomAlphabetCode(6)}`;
}
