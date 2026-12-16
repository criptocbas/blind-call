import { PublicKey } from "@solana/web3.js";
import {
  BLIND_CALL_PROGRAM_ID,
  PERMISSION_PROGRAM_ID,
  PERMISSION_SEED,
  PRICE_FEED_SEED,
  SCAN_INTEL_SEED,
  SEAT_SECRET_SEED,
  TABLE_SEED,
  VAULT_AUTH_SEED,
  VAULT_SEED,
} from "./constants";

export function tableIdToLeBytes(tableId: bigint | number): Buffer {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64LE(BigInt(tableId));
  return buf;
}

export function deriveTablePda(
  tableId: bigint | number,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [TABLE_SEED, tableIdToLeBytes(tableId)],
    programId
  );
}

export function deriveVaultAuthPda(
  table: PublicKey,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_AUTH_SEED, table.toBuffer()],
    programId
  );
}

export function deriveTableVaultPda(
  table: PublicKey,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [VAULT_SEED, table.toBuffer()],
    programId
  );
}

export function deriveSeatSecretPda(
  table: PublicKey,
  seatIdx: 0 | 1,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [SEAT_SECRET_SEED, table.toBuffer(), Buffer.from([seatIdx])],
    programId
  );
}

export function deriveScanIntelPda(
  table: PublicKey,
  targetSeatIdx: 0 | 1,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [SCAN_INTEL_SEED, table.toBuffer(), Buffer.from([targetSeatIdx])],
    programId
  );
}

export function derivePriceFeedPda(
  table: PublicKey,
  programId: PublicKey = BLIND_CALL_PROGRAM_ID
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [PRICE_FEED_SEED, table.toBuffer()],
    programId
  );
}

export function derivePermissionPda(
  permissionedAccount: PublicKey
): [PublicKey, number] {
  return PublicKey.findProgramAddressSync(
    [PERMISSION_SEED, permissionedAccount.toBuffer()],
    PERMISSION_PROGRAM_ID
  );
}
