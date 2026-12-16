import { PublicKey } from "@solana/web3.js";
import { deriveTablePda } from "./pdas";

/**
 * Crockford Base32 alphabet (omits I, L, O, U to eliminate human transcription errors).
 */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CROCKFORD_MAP: Record<string, number> = Object.fromEntries(
  Array.from(CROCKFORD).map((ch, idx) => [ch, idx])
);

export type PvpModeTag = "live" | "turbo";

export interface DecodedTableCode {
  code: string;
  tableId: bigint;
  mode: PvpModeTag;
  tablePda: PublicKey;
}

function crc8(bytes: Uint8Array): number {
  let crc = 0x00;
  for (const b of bytes) {
    crc ^= b;
    for (let i = 0; i < 8; i++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

/**
 * Encodes a 64-bit `tableId` + `mode` ("live" | "turbo") + 8-bit CRC checksum
 * into a shareable human-friendly code: `BC-XXXX-XXXX-XXXX-XX`.
 *
 * Requires ZERO central database — both players derive the exact same Solana `Table` PDA
 * directly from the decoded `tableId`!
 */
export function encodeTableCode(
  tableId: bigint | number,
  mode: PvpModeTag = "live"
): string {
  const id = BigInt(tableId);
  if (id < 0n || id > 0xffffffffffffffffn) {
    throw new Error("tableId must fit in unsigned 64-bit integer");
  }

  // Payload layout (10 bytes = 80 bits = 16 Crockford Base32 chars):
  // [0]   : version (high 4 bits = 0x1) | mode (bit 0: 0=live, 1=turbo)
  // [1..8]: tableId big-endian uint64
  // [9]   : CRC-8 checksum over bytes [0..8]
  const payload = new Uint8Array(10);
  payload[0] = 0x10 | (mode === "turbo" ? 0x01 : 0x00);
  let tmp = id;
  for (let i = 8; i >= 1; i--) {
    payload[i] = Number(tmp & 0xffn);
    tmp >>= 8n;
  }
  payload[9] = crc8(payload.subarray(0, 9));

  let bits = 0n;
  for (const b of payload) {
    bits = (bits << 8n) | BigInt(b);
  }

  let raw = "";
  for (let i = 15; i >= 0; i--) {
    const idx = Number((bits >> BigInt(i * 5)) & 31n);
    raw += CROCKFORD[idx];
  }

  return `BC-${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}-${raw.slice(12, 16)}`;
}

/**
 * Decodes and checksum-validates a shareable table code back to `{ tableId, mode, tablePda }`.
 * Accepts case-insensitive input with or without hyphens / `BC-` prefix.
 */
export function decodeTableCode(input: string): DecodedTableCode {
  const normalized = input
    .trim()
    .toUpperCase()
    .replace(/^BC[-_]?/, "")
    .replace(/[-\s]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0");

  if (normalized.length !== 16) {
    throw new Error(`Invalid table code length: expected 16 Base32 characters, got ${normalized.length}`);
  }

  let bits = 0n;
  for (const ch of normalized) {
    const val = CROCKFORD_MAP[ch];
    if (val === undefined) {
      throw new Error(`Invalid character '${ch}' in table code`);
    }
    bits = (bits << 5n) | BigInt(val);
  }

  const payload = new Uint8Array(10);
  for (let i = 9; i >= 0; i--) {
    payload[i] = Number(bits & 0xffn);
    bits >>= 8n;
  }

  const expectedCrc = crc8(payload.subarray(0, 9));
  if (payload[9] !== expectedCrc) {
    throw new Error("Invalid table code checksum — please check for typos");
  }

  const version = (payload[0] >> 4) & 0x0f;
  if (version !== 1) {
    throw new Error(`Unsupported table code version: ${version}`);
  }
  const mode: PvpModeTag = (payload[0] & 0x01) === 1 ? "turbo" : "live";

  let tableId = 0n;
  for (let i = 1; i <= 8; i++) {
    tableId = (tableId << 8n) | BigInt(payload[i]);
  }

  const [tablePda] = deriveTablePda(tableId);
  return {
    code: encodeTableCode(tableId, mode),
    tableId,
    mode,
    tablePda,
  };
}

export function buildPvpJoinUrl(baseUrl: string, tableCode: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set("join", tableCode);
  return url.toString();
}

export function parseJoinCodeFromUrl(href: string): DecodedTableCode | null {
  try {
    const url = new URL(href);
    const join = url.searchParams.get("join");
    if (!join) return null;
    return decodeTableCode(join);
  } catch {
    return null;
  }
}

export interface PersistedPvpSession {
  version: 1;
  tableCode: string;
  tableId: string;
  seatIdx: 0 | 1;
  mode: PvpModeTag;
  authorityPubkey: string;
  burnerSecretKey: number[];
  mint: string;
  ataA: string;
  ataB?: string;
  savedAtMs: number;
}

const PVP_SESSION_STORAGE_PREFIX = "blind_call_pvp_session_v1:";

export function savePvpSessionToStorage(
  session: PersistedPvpSession,
  storage?: Pick<Storage, "setItem">
): void {
  const target =
    storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  if (!target) return;
  target.setItem(
    `${PVP_SESSION_STORAGE_PREFIX}${session.tableId}`,
    JSON.stringify(session)
  );
}

export function loadPvpSessionFromStorage(
  tableId: bigint | string,
  storage?: Pick<Storage, "getItem">
): PersistedPvpSession | null {
  const target =
    storage ?? (typeof window !== "undefined" ? window.sessionStorage : undefined);
  if (!target) return null;
  const raw = target.getItem(`${PVP_SESSION_STORAGE_PREFIX}${tableId.toString()}`);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as PersistedPvpSession;
    if (parsed.version !== 1 || !Array.isArray(parsed.burnerSecretKey) || parsed.burnerSecretKey.length !== 64) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
