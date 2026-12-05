// Spotting wallet secrets in text, without refusing transaction hashes or ordinary sentences.
// - Private key: 64 hex characters. Bare, that is how keys are exported; with 0x it is usually a
//   transaction hash, so it counts only when the message says it is a key.
// - Recovery phrase: 12 or more consecutive words from the BIP39 English wordlist, the list every
//   Ethereum wallet's phrase is drawn from. Ordinary sentences almost never manage that.

import { english } from "viem/accounts";

const HEX_64 = /\b(0x)?[0-9a-fA-F]{64}\b/g;
const KEY_WORDS = /\b(private key|secret key|signing key|import key)\b/i;
/** The shortest recovery phrase wallets generate. */
const MIN_PHRASE_WORDS = 12;
const BIP39 = new Set(english);

/** A private key or recovery phrase, as far as text alone can tell. */
export function looksLikeSecret(text: string): boolean {
  return containsPrivateKey(text) || containsRecoveryPhrase(text);
}

function containsPrivateKey(text: string): boolean {
  const saysKey = KEY_WORDS.test(text);
  return [...text.matchAll(HEX_64)].some(([, prefix]) => prefix === undefined || saysKey);
}

function containsRecoveryPhrase(text: string): boolean {
  let run = 0;
  for (const word of text.toLowerCase().split(/[^a-z]+/)) {
    if (!word) continue;
    run = BIP39.has(word) ? run + 1 : 0;
    if (run >= MIN_PHRASE_WORDS) return true;
  }
  return false;
}

/** 64-hex strings in `text` (keys or hashes), lowercased. */
export const hex64In = (text: string): string[] => [...text.matchAll(HEX_64)].map(([match]) => match.toLowerCase());
