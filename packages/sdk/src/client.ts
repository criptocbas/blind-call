import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, getAccount } from "@solana/spl-token";
import { AnchorProvider, BN, Program, Wallet } from "@anchor-lang/core";
import {
  EPHEMERAL_VAULT_ID,
  MAGIC_CONTEXT_ID,
  MAGIC_PROGRAM_ID,
} from "@magicblock-labs/ephemeral-rollups-sdk";
import {
  BLIND_CALL_PROGRAM_ID,
  CHIP_DECIMALS,
  DEFAULT_ANTE_CHIPS,
  DEFAULT_DEPOSIT_CHIPS,
  DEFAULT_SCAN_FEE_CHIPS,
  DEVNET_TEE_VALIDATOR,
  LeverageTier,
  MAGICBLOCK_DEVNET_TEE_HTTP,
  PERMISSION_PROGRAM_ID,
  PositionSide,
  SOL_USD_PYTH_LAZER_FEED,
} from "./constants";
import {
  derivePermissionPda,
  derivePriceFeedPda,
  deriveScanIntelPda,
  deriveSeatSecretPda,
  deriveTablePda,
  deriveTableVaultPda,
  deriveVaultAuthPda,
} from "./pdas";
import {
  TeeSession,
  decodePythLazerSolUsd,
  findL1SettlementTx,
  probeTeeAccountRead,
} from "./tee";
import {
  GUIDED_GHOST_BASE_CURVE_BPS,
  getGuidedGhostCurveBpsV2,
} from "./guided";
import idl from "./idl/blind_call.json";

export const CHIP_UNIT = 10 ** CHIP_DECIMALS;

export type PhaseName =
  | "waitingForPlayerB"
  | "preparing"
  | "sealing"
  | "street1"
  | "street2"
  | "settling"
  | "settled";

export type OutcomeName =
  | "none"
  | "standardPnlWin"
  | "foldWin"
  | "autoFoldTimeout"
  | "ghostPot"
  | "counterFlipTrap"
  | "exposedGhost"
  | "deadReadScan"
  | "splitPotTie";

export interface TableState {
  tableId: bigint;
  mint: PublicKey;
  authorityA: PublicKey;
  authorityB: PublicKey;
  approvedSignerA: PublicKey;
  approvedSignerB: PublicKey;
  depositA: number;
  depositB: number;
  ante: number;
  scanFee: number;
  remainingStackA: number;
  remainingStackB: number;
  committedA: number;
  committedB: number;
  pot: number;
  pendingRaise: number;
  raiserSeat: number;
  phase: PhaseName;
  handStartedAtMs: number;
  phaseEndsAtMs: number;
  startPriceE8: number;
  lastPriceE8: number;
  lastTickAtMs: number;
  isTurboReplay: boolean;
  isBotTable: boolean;
  permsReadyA: boolean;
  permsReadyB: boolean;
  aScannedBAtMs: number;
  bScannedAAtMs: number;
  aSealed: boolean;
  bSealed: boolean;
  winnerSeat: number;
  payoutA: number;
  payoutB: number;
  outcomeCode: OutcomeName;
  revealedSideA: number;
  revealedLevA: number;
  revealedPnlBpsA: number;
  revealedLiqA: boolean;
  revealedSideB: number;
  revealedLevB: number;
  revealedPnlBpsB: number;
  revealedLiqB: boolean;
  settled: boolean;
}

export interface SeatSecretState {
  seatIdx: number;
  sealed: boolean;
  side: number;
  leverage: number;
  entryPriceE8: number;
  liqPriceE8: number;
  realizedPnlBps: number;
  markedPnlBps: number;
  flipUsed: boolean;
  counterFlipped: boolean;
  liquidated: boolean;
  liquidatedAtMs: number;
  liquidatedAtSlot: number;
}

export interface ScanIntelState {
  targetSeatIdx: number;
  scanned: boolean;
  revealedSide: number;
  scannedAtMs: number;
}

export interface ActionReceipt {
  step: string;
  layer: "L1" | "TEE";
  signature: string;
  latencyMs: number;
  timestamp: number;
}

export interface TableBundle {
  tableId: bigint;
  tablePda: PublicKey;
  vaultAuthPda: PublicKey;
  tableVaultPda: PublicKey;
  seatAPda: PublicKey;
  seatBPda: PublicKey;
  scanAPda: PublicKey;
  scanBPda: PublicKey;
  priceFeedPda: PublicKey;
  seatPermA: PublicKey;
  seatPermB: PublicKey;
  scanPermA: PublicKey;
  scanPermB: PublicKey;
  mint: PublicKey;
  ataA: PublicKey;
  ataB: PublicKey;
}

export interface SettlementProof {
  settledVia: "magic_action" | "claim_payout_fallback";
  l1Signature: string;
  slot: number | null;
  blockTime: number | null;
  durationMs: number;
  balAAfter: number;
  balBAfter: number;
  vaultAfter: number;
}

export interface PrivacyProofSnapshot {
  playerAReadsSeatA: boolean;
  playerAReadsSeatB: boolean;
  publicReadsSeatA: boolean;
  publicReadsSeatB: boolean;
  checkedAt: number;
}

export type GameMode = "live" | "turbo" | "guided_ghost";

export interface MarketTelemetry {
  authoritativeTicksConfirmed: number;
  authoritativeTicksFailed: number;
  avgTickIntervalMs: number | null;
  maxTickGapMs: number | null;
  avgTickLatencyMs: number | null;
  visualVsAuthMaxDivergenceBps: number | null;
  visualVsAuthLastDivergenceBps: number | null;
}

export interface AtomicHandState {
  slot: number;
  fetchedAtMs: number;
  table: TableState | null;
  seat: SeatSecretState | null;
  rivalScan: ScanIntelState | null;
}

export interface PreparationTimings {
  pythAndBlockhashMs: number;
  createAndJoinMs: number;
  createAndJoinBatched: boolean;
  delegateBatchesMs: number;
  teeSyncWaitMs: number;
  teeSyncPolls: number;
  initPermissionsMs: number;
  initPermissionsBatched: boolean;
  totalPrepMs: number;
}

/**
 * Curated Turbo Volatility Replay multiplier paths (in bps delta from start price)
 * for clearly-labeled `TURBO VOL REPLAY` mode — includes authentic sharp liquidation
 * wicks followed by full market recoveries!
 */
export const TURBO_REPLAY_CURVES_BPS: number[][] = [
  // Curve 0: Classic Wick-Recovery Ghost Trap (-11.5 bps wick at ~5s, then rips +24 bps green!)
  [0, -2, -5, -11.5, -9, -3, 4, 11, 16, 21, 18, 24, 22, 19, 25, 28, 23, 27, 30, 26],
  // Curve 1: Upside Squeeze Trap (+12 bps spike kills 1000x Shorts, then dumps -22 bps!)
  [0, 3, 7, 12, 8, 2, -4, -10, -15, -19, -14, -22, -18, -25, -21, -24, -20, -23, -27, -25],
  // Curve 2: Double-Sided Whipsaw (tests both 250x & 1000x nerves!)
  [0, -4, -10.5, -6, 3, 11, 15, 9, -2, -8, -14, -9, 2, 10, 14, 18, 12, 16, 13, 17],
];

/**
 * Explicitly-labeled Guided Ghost Bluff Demo curve:
 * Triggers a swift transient liquidation wick (-14.5 bps for LONG, +14.5 bps for SHORT)
 * that silently liquidates a 1000x position inside Intel TDX, followed immediately by a
 * strong V-shaped recovery so the player's Ghost Raise looks completely convincing!
 */
export function getGuidedGhostCurveBps(playerSide: number): number[] {
  return getGuidedGhostCurveBpsV2(playerSide === -1 ? -1 : 1);
}
export { GUIDED_GHOST_BASE_CURVE_BPS };

function enumKey<T extends string>(obj: Record<string, unknown>): T {
  const keys = Object.keys(obj);
  return (keys[0] ?? "none") as T;
}

function parseTable(raw: Record<string, unknown>): TableState {
  return {
    tableId: BigInt(String(raw.tableId)),
    mint: raw.mint as PublicKey,
    authorityA: raw.authorityA as PublicKey,
    authorityB: raw.authorityB as PublicKey,
    approvedSignerA: raw.approvedSignerA as PublicKey,
    approvedSignerB: raw.approvedSignerB as PublicKey,
    depositA: Number(raw.depositA),
    depositB: Number(raw.depositB),
    ante: Number(raw.ante),
    scanFee: Number(raw.scanFee),
    remainingStackA: Number(raw.remainingStackA),
    remainingStackB: Number(raw.remainingStackB),
    committedA: Number(raw.committedA),
    committedB: Number(raw.committedB),
    pot: Number(raw.pot),
    pendingRaise: Number(raw.pendingRaise),
    raiserSeat: Number(raw.raiserSeat),
    phase: enumKey<PhaseName>(raw.phase as Record<string, unknown>),
    handStartedAtMs: Number(raw.handStartedAtMs),
    phaseEndsAtMs: Number(raw.phaseEndsAtMs),
    startPriceE8: Number(raw.startPriceE8),
    lastPriceE8: Number(raw.lastPriceE8),
    lastTickAtMs: Number(raw.lastTickAtMs),
    isTurboReplay: Boolean(raw.isTurboReplay),
    isBotTable: Boolean(raw.isBotTable),
    permsReadyA: Boolean(raw.permsReadyA),
    permsReadyB: Boolean(raw.permsReadyB),
    aScannedBAtMs: Number(raw.aScannedBAtMs),
    bScannedAAtMs: Number(raw.bScannedAAtMs),
    aSealed: Boolean(raw.aSealed),
    bSealed: Boolean(raw.bSealed),
    winnerSeat: Number(raw.winnerSeat),
    payoutA: Number(raw.payoutA),
    payoutB: Number(raw.payoutB),
    outcomeCode: enumKey<OutcomeName>(raw.outcomeCode as Record<string, unknown>),
    revealedSideA: Number(raw.revealedSideA),
    revealedLevA: Number(raw.revealedLevA),
    revealedPnlBpsA: Number(raw.revealedPnlBpsA),
    revealedLiqA: Boolean(raw.revealedLiqA),
    revealedSideB: Number(raw.revealedSideB),
    revealedLevB: Number(raw.revealedLevB),
    revealedPnlBpsB: Number(raw.revealedPnlBpsB),
    revealedLiqB: Boolean(raw.revealedLiqB),
    settled: Boolean(raw.settled),
  };
}

function parseSeatSecret(raw: Record<string, unknown>): SeatSecretState {
  return {
    seatIdx: Number(raw.seatIdx),
    sealed: Boolean(raw.sealed),
    side: Number(raw.side),
    leverage: Number(raw.leverage),
    entryPriceE8: Number(raw.entryPriceE8),
    liqPriceE8: Number(raw.liqPriceE8),
    realizedPnlBps: Number(raw.realizedPnlBps),
    markedPnlBps: Number(raw.markedPnlBps),
    flipUsed: Boolean(raw.flipUsed),
    counterFlipped: Boolean(raw.counterFlipped),
    liquidated: Boolean(raw.liquidated),
    liquidatedAtMs: Number(raw.liquidatedAtMs),
    liquidatedAtSlot: Number(raw.liquidatedAtSlot),
  };
}

function parseScanIntel(raw: Record<string, unknown>): ScanIntelState {
  return {
    targetSeatIdx: Number(raw.targetSeatIdx),
    scanned: Boolean(raw.scanned),
    revealedSide: Number(raw.revealedSide),
    scannedAtMs: Number(raw.scannedAtMs),
  };
}

export function buildTableBundle(
  tableId: bigint,
  mint: PublicKey,
  ataA: PublicKey,
  ataB: PublicKey
): TableBundle {
  const [tablePda] = deriveTablePda(tableId);
  const [vaultAuthPda] = deriveVaultAuthPda(tablePda);
  const [tableVaultPda] = deriveTableVaultPda(tablePda);
  const [seatAPda] = deriveSeatSecretPda(tablePda, 0);
  const [seatBPda] = deriveSeatSecretPda(tablePda, 1);
  const [scanAPda] = deriveScanIntelPda(tablePda, 0);
  const [scanBPda] = deriveScanIntelPda(tablePda, 1);
  const [priceFeedPda] = derivePriceFeedPda(tablePda);
  const [seatPermA] = derivePermissionPda(seatAPda);
  const [seatPermB] = derivePermissionPda(seatBPda);
  const [scanPermA] = derivePermissionPda(scanAPda);
  const [scanPermB] = derivePermissionPda(scanBPda);

  return {
    tableId,
    tablePda,
    vaultAuthPda,
    tableVaultPda,
    seatAPda,
    seatBPda,
    scanAPda,
    scanBPda,
    priceFeedPda,
    seatPermA,
    seatPermB,
    scanPermA,
    scanPermB,
    mint,
    ataA,
    ataB,
  };
}

function makeProgram(connection: Connection, signer: Keypair): Program {
  const wallet = new Wallet(signer);
  const provider = new AnchorProvider(connection, wallet, {
    commitment: "confirmed",
    preflightCommitment: "confirmed",
  });
  return new Program(idl as never, provider);
}

const RPC_READ_TIMEOUT_MS = 7_500;
const TEE_TX_CONFIRM_TIMEOUT_MS = 10_000;
const L1_TX_CONFIRM_TIMEOUT_MS = 25_000;

export async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`RPC timeout (${timeoutMs}ms) during ${label}`));
    }, timeoutMs);
  });
  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function confirmSignatureBounded(
  conn: Connection,
  signature: string,
  blockhash: string,
  lastValidBlockHeight: number,
  timeoutMs: number,
  isEr: boolean
): Promise<{ err: unknown }> {
  let settled = false;
  const wsPromise = conn
    .confirmTransaction({ signature, blockhash, lastValidBlockHeight }, "confirmed")
    .then((res) => ({ err: res.value.err }))
    .catch(() => new Promise<{ err: unknown }>(() => {}));

  const httpPollPromise = (async (): Promise<{ err: unknown }> => {
    const deadline = Date.now() + timeoutMs;
    // Let native WS confirmation win first without adding redundant HTTP RPC calls (avoids Devnet 429s!)
    const initialGraceMs = isEr ? 1_200 : 3_500;
    const pollStepMs = isEr ? 750 : 1_800;
    const sleepBounded = async (ms: number) => {
      const end = Math.min(deadline, Date.now() + ms);
      while (!settled && Date.now() < end) {
        await new Promise((r) => setTimeout(r, Math.min(150, end - Date.now())));
      }
    };

    await sleepBounded(initialGraceMs);
    while (!settled && Date.now() < deadline) {
      try {
        const statuses = await conn.getSignatureStatuses([signature]);
        const st = statuses?.value?.[0];
        if (
          st &&
          (st.err ||
            st.confirmationStatus === "confirmed" ||
            st.confirmationStatus === "finalized")
        ) {
          return { err: st.err ?? null };
        }
      } catch {
        // transient HTTP poll error — retry until deadline
      }
      await sleepBounded(pollStepMs);
    }
    if (settled) return { err: null };
    throw new Error(`Transaction confirmation timeout (${timeoutMs}ms) for ${signature}`);
  })();

  try {
    return await withTimeout(
      Promise.race([wsPromise, httpPollPromise]),
      timeoutMs + 250,
      `confirmTransaction(${signature.slice(0, 8)})`
    );
  } finally {
    settled = true;
    void httpPollPromise.catch(() => {});
  }
}

async function sendSignedTx(
  conn: Connection,
  ixs: TransactionInstruction[],
  payer: Keypair,
  signers: Keypair[],
  skipPreflight: boolean,
  prefetchedBlockhash?: { blockhash: string; lastValidBlockHeight: number }
): Promise<{ signature: string; latencyMs: number }> {
  const t0 = performance.now();
  const { blockhash, lastValidBlockHeight } =
    prefetchedBlockhash ??
    (await withTimeout(
      conn.getLatestBlockhash("confirmed"),
      RPC_READ_TIMEOUT_MS,
      "getLatestBlockhash"
    ));
  const tx = new Transaction({
    feePayer: payer.publicKey,
    blockhash,
    lastValidBlockHeight,
  }).add(...ixs);
  tx.sign(...signers);
  const signature = await withTimeout(
    conn.sendRawTransaction(tx.serialize(), {
      skipPreflight,
    }),
    RPC_READ_TIMEOUT_MS,
    "sendRawTransaction"
  );
  const conf = await confirmSignatureBounded(
    conn,
    signature,
    blockhash,
    lastValidBlockHeight,
    skipPreflight ? TEE_TX_CONFIRM_TIMEOUT_MS : L1_TX_CONFIRM_TIMEOUT_MS,
    skipPreflight
  );
  if (conf.err) {
    let logs = "";
    try {
      const info = await withTimeout(
        conn.getTransaction(signature, {
          commitment: "confirmed",
          maxSupportedTransactionVersion: 0,
        }),
        4_000,
        "getTransaction(logs)"
      );
      logs = info?.meta?.logMessages?.join(" | ") ?? "";
    } catch {
      // ignore log fetch failure
    }
    throw new Error(
      `TX ${signature} failed: ${JSON.stringify(conf.err)} ${logs}`
    );
  }
  return { signature, latencyMs: Math.round(performance.now() - t0) };
}

const OPT_NONE = null as unknown as PublicKey;

export class BlindCallClient {
  public readonly l1Program: Program;
  public readonly teeProgram: Program;
  public readonly l1Connection: Connection;
  public readonly teeConnection: Connection;
  public readonly authority: Keypair;
  public readonly burner: Keypair;
  public readonly unauthTeeConnection: Connection;

  constructor(params: {
    authority: Keypair;
    burner: Keypair;
    session: TeeSession;
    teeHttpUrl?: string;
  }) {
    this.authority = params.authority;
    this.burner = params.burner;
    this.l1Connection = params.session.l1Connection;
    this.teeConnection = params.session.teeConnection;
    this.l1Program = makeProgram(this.l1Connection, this.authority);
    this.teeProgram = makeProgram(this.teeConnection, this.burner);
    this.unauthTeeConnection = new Connection(
      params.teeHttpUrl ?? MAGICBLOCK_DEVNET_TEE_HTTP,
      "confirmed"
    );
  }

  async readLivePythSolUsd(): Promise<{
    priceE8: bigint;
    priceUsd: number;
    publishTimeSec: number;
  }> {
    const info = await withTimeout(
      this.teeConnection.getAccountInfo(SOL_USD_PYTH_LAZER_FEED, "confirmed"),
      RPC_READ_TIMEOUT_MS,
      "readLivePythSolUsd"
    );
    if (!info) {
      throw new Error("Live Pyth Lazer SOL/USD feed unavailable on devnet-tee");
    }
    return decodePythLazerSolUsd(info.data);
  }

  async fetchTable(tablePda: PublicKey, layer: "L1" | "TEE" = "TEE"): Promise<TableState | null> {
    const prog = layer === "TEE" ? this.teeProgram : this.l1Program;
    const ns = prog.account as Record<
      string,
      { fetchNullable: (k: PublicKey) => Promise<Record<string, unknown> | null> }
    >;
    const raw = await withTimeout(
      ns.table.fetchNullable(tablePda),
      RPC_READ_TIMEOUT_MS,
      `fetchTable(${layer})`
    );
    return raw ? parseTable(raw) : null;
  }

  async fetchSeatSecret(seatPda: PublicKey): Promise<SeatSecretState | null> {
    const ns = this.teeProgram.account as Record<
      string,
      { fetchNullable: (k: PublicKey) => Promise<Record<string, unknown> | null> }
    >;
    const raw = await ns.seatSecret.fetchNullable(seatPda);
    return raw ? parseSeatSecret(raw) : null;
  }

  async fetchScanIntel(scanPda: PublicKey): Promise<ScanIntelState | null> {
    const ns = this.teeProgram.account as Record<
      string,
      { fetchNullable: (k: PublicKey) => Promise<Record<string, unknown> | null> }
    >;
    const raw = await ns.scanIntel.fetchNullable(scanPda);
    return raw ? parseScanIntel(raw) : null;
  }

  /**
   * Atomically fetches `Table`, caller's private `SeatSecret`, and (optionally) opponent's
   * `ScanIntel` in a SINGLE `getMultipleAccountsInfoAndContext` RPC call from the exact same
   * TEE slot — guaranteeing 0-tick lag between authoritative market price, marked PnL, and
   * silent liquidation status!
   */
  async fetchAtomicHandState(
    bundle: TableBundle,
    seatIdx: 0 | 1,
    options?: { includeRivalScan?: boolean }
  ): Promise<AtomicHandState> {
    const mySeatPda = seatIdx === 0 ? bundle.seatAPda : bundle.seatBPda;
    const oppScanPda = seatIdx === 0 ? bundle.scanBPda : bundle.scanAPda;
    const keys = options?.includeRivalScan
      ? [bundle.tablePda, mySeatPda, oppScanPda]
      : [bundle.tablePda, mySeatPda];

    const res = await withTimeout(
      this.teeConnection.getMultipleAccountsInfoAndContext(keys, "confirmed"),
      RPC_READ_TIMEOUT_MS,
      "fetchAtomicHandState"
    );
    const fetchedAtMs = Date.now();
    const [tableInfo, seatInfo, scanInfo] = res.value;
    const coder = this.teeProgram.coder.accounts;

    let table: TableState | null = null;
    if (tableInfo?.data && tableInfo.data.length > 8) {
      table = parseTable(
        coder.decode("table", Buffer.from(tableInfo.data)) as Record<string, unknown>
      );
    }

    let seat: SeatSecretState | null = null;
    if (seatInfo?.data && seatInfo.data.length > 8) {
      seat = parseSeatSecret(
        coder.decode("seatSecret", Buffer.from(seatInfo.data)) as Record<string, unknown>
      );
    }

    let rivalScan: ScanIntelState | null = null;
    if (scanInfo?.data && scanInfo.data.length > 8) {
      rivalScan = parseScanIntel(
        coder.decode("scanIntel", Buffer.from(scanInfo.data)) as Record<string, unknown>
      );
    }

    return {
      slot: res.context.slot,
      fetchedAtMs,
      table,
      seat,
      rivalScan,
    };
  }

  /**
   * Executes `tick_market` on TEE and immediately fetches a single-slot atomic snapshot
   * of `[Table, SeatSecret, ScanIntel]` so market tick, PnL, and liquidation stay 100% in sync.
   */
  async tickMarketAndSync(
    bundle: TableBundle,
    seatIdx: 0 | 1,
    isTurboReplay: boolean,
    turboPriceE8?: bigint,
    options?: { includeRivalScan?: boolean }
  ): Promise<{ receipt: ActionReceipt; snapshot: AtomicHandState }> {
    const receipt = await this.tickMarket(bundle, isTurboReplay, turboPriceE8);
    const snapshot = await this.fetchAtomicHandState(bundle, seatIdx, options);
    return { receipt, snapshot };
  }

  async getChipBalance(ata: PublicKey): Promise<number> {
    const acct = await getAccount(this.l1Connection, ata, "confirmed");
    return Number(acct.amount);
  }

  /**
   * Creates a 1v1 Bot table on L1, seats Player B, delegates all 6 PDAs in 3 concurrent
   * L1 transactions, and initializes ER permissions on `devnet-tee` (transitioning
   * `Preparing -> Sealing` with a fresh full 5s position-selection clock!).
   *
   * Phase 2C Preparation Pipeline Optimizations:
   *  1. Parallel Pyth seed read + L1 blockhash prefetch
   *  2. Atomic single-tx `create_table + join_table` (saves 1 full Devnet L1 confirmation round!)
   *  3. Shared blockhash across all 3 concurrent delegation batches (fewer RPC calls)
   *  4. 120ms fast TEE propagation polling (down from 350ms)
   *  5. Atomic single-tx `init_seat_permissions(0) + init_seat_permissions(1)` on TEE
   *     (removes sequential ER round-trip & 250ms artificial sleep!)
   */
  async setupBotHand(params: {
    tableId: bigint;
    mint: PublicKey;
    ataA: PublicKey;
    ataB: PublicKey;
    botAuthority: Keypair;
    botBurner: Keypair;
    botTeeClient: BlindCallClient;
    isTurboReplay: boolean;
    depositChips?: number;
    anteChips?: number;
    scanFeeChips?: number;
    onProgress?: (stage: string, receipt?: ActionReceipt) => void;
  }): Promise<{
    bundle: TableBundle;
    receipts: ActionReceipt[];
    initialPythUsd: number;
    timings: PreparationTimings;
  }> {
    const tTotalStart = performance.now();
    const receipts: ActionReceipt[] = [];
    const bundle = buildTableBundle(params.tableId, params.mint, params.ataA, params.ataB);
    const deposit = (params.depositChips ?? DEFAULT_DEPOSIT_CHIPS) * CHIP_UNIT;
    const ante = (params.anteChips ?? DEFAULT_ANTE_CHIPS) * CHIP_UNIT;
    const scanFee = (params.scanFeeChips ?? DEFAULT_SCAN_FEE_CHIPS) * CHIP_UNIT;

    const tPythStart = performance.now();
    const [livePyth, createBlockhash] = await Promise.all([
      this.readLivePythSolUsd(),
      this.l1Connection.getLatestBlockhash("confirmed"),
    ]);
    const pythAndBlockhashMs = Math.round(performance.now() - tPythStart);
    params.onProgress?.("Creating escrow table & seating Onchain Bot on Solana Devnet...");

    const [createIx, joinIx] = await Promise.all([
      this.l1Program.methods
        .createTable(
          new BN(params.tableId.toString()),
          this.burner.publicKey,
          new BN(deposit),
          new BN(ante),
          new BN(scanFee),
          params.isTurboReplay,
          true,
          new BN(livePyth.priceE8.toString())
        )
        .accountsPartial({
          authorityA: this.authority.publicKey,
          mint: params.mint,
          authorityAAta: params.ataA,
          table: bundle.tablePda,
          vaultAuth: bundle.vaultAuthPda,
          tableVault: bundle.tableVaultPda,
          seatSecretA: bundle.seatAPda,
          scanIntelA: bundle.scanAPda,
          priceFeed: bundle.priceFeedPda,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction(),
      params.botTeeClient.l1Program.methods
        .joinTable(params.botBurner.publicKey)
        .accountsPartial({
          authorityB: params.botAuthority.publicKey,
          table: bundle.tablePda,
          authorityBAta: params.ataB,
          tableVault: bundle.tableVaultPda,
          seatSecretB: bundle.seatBPda,
          scanIntelB: bundle.scanBPda,
          tokenProgram: TOKEN_PROGRAM_ID,
          systemProgram: SystemProgram.programId,
        })
        .instruction(),
    ]);

    // Optimization #1: Combine create_table + join_table into ONE atomic L1 tx (~850 bytes << 1232B)!
    // Pre-build delegation instructions in parallel while create+join confirms.
    const tCreateStart = performance.now();
    let createAndJoinBatched = true;
    const pairs: Array<Array<[string, Record<string, unknown>, PublicKey]>> = [
      [
        ["Table", { table: {} }, bundle.tablePda],
        ["PriceFeed", { priceFeed: {} }, bundle.priceFeedPda],
      ],
      [
        ["SeatSecretA", { seatSecretA: {} }, bundle.seatAPda],
        ["ScanIntelA", { scanIntelA: {} }, bundle.scanAPda],
      ],
      [
        ["SeatSecretB", { seatSecretB: {} }, bundle.seatBPda],
        ["ScanIntelB", { scanIntelB: {} }, bundle.scanBPda],
      ],
    ];
    const delegationIxBatchesPromise = Promise.all(
      pairs.map((pair) =>
        Promise.all(
          pair.map(([, kindArg, pda]) =>
            this.l1Program.methods
              .delegatePda(
                kindArg,
                new BN(params.tableId.toString()),
                bundle.tablePda,
                DEVNET_TEE_VALIDATOR
              )
              .accountsPartial({ payer: this.authority.publicKey, pda })
              .instruction()
          )
        )
      )
    );

    try {
      const rCombined = await sendSignedTx(
        this.l1Connection,
        [createIx, joinIx],
        this.authority,
        [this.authority, params.botAuthority],
        false,
        createBlockhash
      );
      const recCombined: ActionReceipt = {
        step: "create_and_join_table",
        layer: "L1",
        ...rCombined,
        timestamp: Date.now(),
      };
      receipts.push(recCombined);
      params.onProgress?.("Delegating 6 PDAs to Intel TDX enclave...", recCombined);
    } catch {
      // Safe fallback to sequential create_table -> join_table if RPC rejects combined tx
      createAndJoinBatched = false;
      const rCreate = await sendSignedTx(
        this.l1Connection,
        [createIx],
        this.authority,
        [this.authority],
        false
      );
      const recCreate: ActionReceipt = {
        step: "create_table",
        layer: "L1",
        ...rCreate,
        timestamp: Date.now(),
      };
      receipts.push(recCreate);
      params.onProgress?.("Seating authenticated Onchain Bot...", recCreate);

      const rJoin = await sendSignedTx(
        this.l1Connection,
        [joinIx],
        params.botAuthority,
        [params.botAuthority],
        false
      );
      const recJoin: ActionReceipt = {
        step: "join_table",
        layer: "L1",
        ...rJoin,
        timestamp: Date.now(),
      };
      receipts.push(recJoin);
      params.onProgress?.("Delegating 6 PDAs to Intel TDX enclave...", recJoin);
    }
    const createAndJoinMs = Math.round(performance.now() - tCreateStart);

    // Optimization #2: Reuse ONE fresh L1 blockhash across all 3 concurrent delegation batches!
    const tDelStart = performance.now();
    const [delegationIxBatches, delBlockhash] = await Promise.all([
      delegationIxBatchesPromise,
      this.l1Connection.getLatestBlockhash("confirmed"),
    ]);

    const delegateReceipts = await Promise.all(
      delegationIxBatches.map(async (ixs, idx) => {
        const res = await sendSignedTx(
          this.l1Connection,
          ixs,
          this.authority,
          [this.authority],
          false,
          delBlockhash
        );
        return {
          step: `delegate_batch_${idx + 1}`,
          layer: "L1" as const,
          ...res,
          timestamp: Date.now(),
        };
      })
    );
    receipts.push(...delegateReceipts);
    const delegateBatchesMs = Math.round(performance.now() - tDelStart);

    // Optimization #3: Fast 120ms TEE propagation polling (check immediately at t=0!)
    params.onProgress?.("Syncing private Intel TDX enclave...");
    const tSyncStart = performance.now();
    let teeSyncPolls = 0;
    const pdaList = [
      bundle.tablePda,
      bundle.priceFeedPda,
      bundle.seatAPda,
      bundle.scanAPda,
      bundle.seatBPda,
      bundle.scanBPda,
    ];
    for (let i = 0; i < 60; i++) {
      teeSyncPolls++;
      const infos = await this.teeConnection
        .getMultipleAccountsInfo(pdaList, "confirmed")
        .catch(() => null);
      if (infos && infos.every((acct) => acct !== null)) break;
      await new Promise((r) => setTimeout(r, 120));
    }
    const teeSyncWaitMs = Math.round(performance.now() - tSyncStart);

    // Optimization #4: Combine BOTH seats' init_seat_permissions into ONE atomic TEE tx!
    // (InitSeatPermissions requires no authority signer — each PDA signs its own permission CPI.)
    params.onProgress?.("Sealing Intel TDX ACL permissions...");
    const tPermStart = performance.now();
    let initPermissionsBatched = true;
    let lastPermRec: ActionReceipt;
    try {
      const [permAIx, permBIx] = await Promise.all([
        this.buildInitSeatPermissionsIx(bundle, 0),
        this.buildInitSeatPermissionsIx(bundle, 1),
      ]);
      const res = await sendSignedTx(
        this.teeConnection,
        [permAIx, permBIx],
        this.burner,
        [this.burner],
        true
      );
      lastPermRec = {
        step: "init_permissions_AB",
        layer: "TEE",
        ...res,
        timestamp: Date.now(),
      };
      receipts.push(lastPermRec);
    } catch {
      initPermissionsBatched = false;
      const permARec = await this.initSeatPermissions(bundle, 0);
      receipts.push(permARec);
      const permBRec = await params.botTeeClient.initSeatPermissions(bundle, 1);
      receipts.push(permBRec);
      lastPermRec = permBRec;
    }
    const initPermissionsMs = Math.round(performance.now() - tPermStart);

    // Confirm read-your-own-writes visibility on TEE (`Preparing -> Sealing`) without blind sleep!
    for (let i = 0; i < 15; i++) {
      const t = await this.fetchTable(bundle.tablePda, "TEE").catch(() => null);
      if (t && t.phase !== "preparing") break;
      await new Promise((r) => setTimeout(r, 80));
    }

    const totalPrepMs = Math.round(performance.now() - tTotalStart);

    params.onProgress?.("Ready — 5s Position Selection Active!", lastPermRec);

    return {
      bundle,
      receipts,
      initialPythUsd: livePyth.priceUsd,
      timings: {
        pythAndBlockhashMs,
        createAndJoinMs,
        createAndJoinBatched,
        delegateBatchesMs,
        teeSyncWaitMs,
        teeSyncPolls,
        initPermissionsMs,
        initPermissionsBatched,
        totalPrepMs,
      },
    };
  }

  private async buildInitSeatPermissionsIx(
    bundle: TableBundle,
    seatIdx: 0 | 1
  ): Promise<TransactionInstruction> {
    return this.teeProgram.methods
      .initSeatPermissions(seatIdx)
      .accountsPartial({
        table: bundle.tablePda,
        seatSecret: seatIdx === 0 ? bundle.seatAPda : bundle.seatBPda,
        scanIntel: seatIdx === 0 ? bundle.scanAPda : bundle.scanBPda,
        seatPermission: seatIdx === 0 ? bundle.seatPermA : bundle.seatPermB,
        scanPermission: seatIdx === 0 ? bundle.scanPermA : bundle.scanPermB,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
        permissionProgram: PERMISSION_PROGRAM_ID,
      })
      .instruction();
  }

  async initSeatPermissions(bundle: TableBundle, seatIdx: 0 | 1): Promise<ActionReceipt> {
    const ix = await this.buildInitSeatPermissionsIx(bundle, seatIdx);
    const res = await sendSignedTx(
      this.teeConnection,
      [ix],
      this.burner,
      [this.burner],
      true
    );
    return {
      step: `init_permissions_${seatIdx === 0 ? "A" : "B"}`,
      layer: "TEE",
      ...res,
      timestamp: Date.now(),
    };
  }

  async sealHand(
    bundle: TableBundle,
    seatIdx: 0 | 1,
    side: PositionSide,
    leverage: LeverageTier,
    isTurboReplay: boolean
  ): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .sealHand(side, leverage)
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecret: seatIdx === 0 ? bundle.seatAPda : bundle.seatBPda,
        priceFeed: bundle.priceFeedPda,
        pythOracle: isTurboReplay ? OPT_NONE : SOL_USD_PYTH_LAZER_FEED,
      })
      .instruction();
    const res = await sendSignedTx(
      this.teeConnection,
      [ix],
      this.burner,
      [this.burner],
      true
    );
    return { step: "seal_hand", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async tickMarket(
    bundle: TableBundle,
    isTurboReplay: boolean,
    turboPriceE8?: bigint
  ): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .tickMarket(isTurboReplay && turboPriceE8 ? new BN(turboPriceE8.toString()) : null)
      .accountsPartial({
        signer: isTurboReplay ? this.burner.publicKey : OPT_NONE,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        priceFeed: bundle.priceFeedPda,
        pythOracle: isTurboReplay ? OPT_NONE : SOL_USD_PYTH_LAZER_FEED,
      })
      .instruction();
    const res = await sendSignedTx(
      this.teeConnection,
      [ix],
      this.burner,
      [this.burner],
      true
    );
    return { step: "tick_market", layer: "TEE", ...res, timestamp: Date.now() };
  }

  private cleanupAccounts(bundle: TableBundle, include: boolean) {
    if (!include) {
      return {
        magicContext: OPT_NONE,
        magicProgram: OPT_NONE,
        tableVault: OPT_NONE,
        vaultAuth: OPT_NONE,
        authorityAAta: OPT_NONE,
        authorityBAta: OPT_NONE,
        ephemeralVault: OPT_NONE,
        permissionProgram: OPT_NONE,
        seatPermA: OPT_NONE,
        seatPermB: OPT_NONE,
        scanPermA: OPT_NONE,
        scanPermB: OPT_NONE,
      };
    }
    return {
      magicContext: MAGIC_CONTEXT_ID,
      magicProgram: MAGIC_PROGRAM_ID,
      tableVault: bundle.tableVaultPda,
      vaultAuth: bundle.vaultAuthPda,
      authorityAAta: bundle.ataA,
      authorityBAta: bundle.ataB,
      ephemeralVault: EPHEMERAL_VAULT_ID,
      permissionProgram: PERMISSION_PROGRAM_ID,
      seatPermA: bundle.seatPermA,
      seatPermB: bundle.seatPermB,
      scanPermA: bundle.scanPermA,
      scanPermB: bundle.scanPermB,
    };
  }

  async raise(bundle: TableBundle, amountBaseUnits: number): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .playerAction({ raise: { amount: new BN(amountBaseUnits) } })
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        scanIntelA: bundle.scanAPda,
        scanIntelB: bundle.scanBPda,
        priceFeed: bundle.priceFeedPda,
        ...this.cleanupAccounts(bundle, false),
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "raise", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async call(bundle: TableBundle): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .playerAction({ call: {} })
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        scanIntelA: bundle.scanAPda,
        scanIntelB: bundle.scanBPda,
        priceFeed: bundle.priceFeedPda,
        ...this.cleanupAccounts(bundle, false),
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "call", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async fold(bundle: TableBundle): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .playerAction({ fold: {} })
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        scanIntelA: bundle.scanAPda,
        scanIntelB: bundle.scanBPda,
        priceFeed: bundle.priceFeedPda,
        ...this.cleanupAccounts(bundle, true),
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "fold", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async scanOpponent(bundle: TableBundle, scannerSeat: 0 | 1): Promise<ActionReceipt> {
    const targetSeatPda = scannerSeat === 0 ? bundle.seatBPda : bundle.seatAPda;
    const targetScanPda = scannerSeat === 0 ? bundle.scanBPda : bundle.scanAPda;
    const targetScanPerm = scannerSeat === 0 ? bundle.scanPermB : bundle.scanPermA;
    const ix = await this.teeProgram.methods
      .scanOpponent()
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        targetSeatSecret: targetSeatPda,
        targetScanIntel: targetScanPda,
        scanPermission: targetScanPerm,
        ephemeralVault: EPHEMERAL_VAULT_ID,
        magicProgram: MAGIC_PROGRAM_ID,
        permissionProgram: PERMISSION_PROGRAM_ID,
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "scan_opponent", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async flipSides(
    bundle: TableBundle,
    seatIdx: 0 | 1,
    isTurboReplay: boolean
  ): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .flipSides()
      .accountsPartial({
        signer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecret: seatIdx === 0 ? bundle.seatAPda : bundle.seatBPda,
        otherSeatSecret: seatIdx === 0 ? bundle.seatBPda : bundle.seatAPda,
        priceFeed: bundle.priceFeedPda,
        pythOracle: isTurboReplay ? OPT_NONE : SOL_USD_PYTH_LAZER_FEED,
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "flip_sides", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async showdown(bundle: TableBundle, isTurboReplay: boolean): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .showdown()
      .accountsPartial({
        payer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        scanIntelA: bundle.scanAPda,
        scanIntelB: bundle.scanBPda,
        priceFeed: bundle.priceFeedPda,
        pythOracle: isTurboReplay ? OPT_NONE : SOL_USD_PYTH_LAZER_FEED,
        ...this.cleanupAccounts(bundle, true),
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "showdown", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async probePrivacyProof(bundle: TableBundle): Promise<PrivacyProofSnapshot> {
    const [aReadsA, aReadsB, pubA, pubB] = await Promise.all([
      probeTeeAccountRead(this.teeConnection, bundle.seatAPda),
      probeTeeAccountRead(this.teeConnection, bundle.seatBPda),
      probeTeeAccountRead(this.unauthTeeConnection, bundle.seatAPda),
      probeTeeAccountRead(this.unauthTeeConnection, bundle.seatBPda),
    ]);
    return {
      playerAReadsSeatA: aReadsA.readable,
      playerAReadsSeatB: aReadsB.readable,
      publicReadsSeatA: pubA.readable,
      publicReadsSeatB: pubB.readable,
      checkedAt: Date.now(),
    };
  }

  async finalizeUndelegate(bundle: TableBundle): Promise<ActionReceipt> {
    const ix = await this.teeProgram.methods
      .finalizeUndelegate()
      .accountsPartial({
        payer: this.burner.publicKey,
        table: bundle.tablePda,
        seatSecretA: bundle.seatAPda,
        seatSecretB: bundle.seatBPda,
        scanIntelA: bundle.scanAPda,
        scanIntelB: bundle.scanBPda,
        priceFeed: bundle.priceFeedPda,
        ...this.cleanupAccounts(bundle, true),
      })
      .instruction();
    const res = await sendSignedTx(this.teeConnection, [ix], this.burner, [this.burner], true);
    return { step: "finalize_undelegate", layer: "TEE", ...res, timestamp: Date.now() };
  }

  async waitForL1Settlement(
    bundle: TableBundle,
    startedAtMs: number,
    options?: { onStatus?: (msg: string) => void; maxPolls?: number }
  ): Promise<{ table: TableState; proof: SettlementProof }> {
    const maxPolls = options?.maxPolls ?? 28;
    let triedFinalizeRecovery = false;

    for (let i = 0; i < maxPolls; i++) {
      try {
        const info = await this.l1Connection.getAccountInfo(bundle.tablePda, "confirmed");
        if (info && info.owner.equals(BLIND_CALL_PROGRAM_ID)) {
          const table = await this.fetchTable(bundle.tablePda, "L1");
          if (table?.settled) {
            const tx = await findL1SettlementTx(
              this.l1Connection,
              bundle.tablePda,
              startedAtMs
            ).catch(() => null);
            const [balAAfter, balBAfter, vaultAfter] = await Promise.all([
              this.getChipBalance(bundle.ataA),
              this.getChipBalance(bundle.ataB),
              this.getChipBalance(bundle.tableVaultPda),
            ]);
            return {
              table,
              proof: {
                settledVia: "magic_action",
                l1Signature: tx?.signature ?? "",
                slot: tx?.slot ?? null,
                blockTime: tx?.blockTime ?? null,
                durationMs: Date.now() - startedAtMs,
                balAAfter,
                balBAfter,
                vaultAfter,
              },
            };
          }
          if (i >= 10) {
            options?.onStatus?.("Magic Action delayed — invoking permissionless ClaimPayout on Solana L1...");
            const claimIx = await this.l1Program.methods
              .claimPayout()
              .accountsPartial({
                table: bundle.tablePda,
                vaultAuth: bundle.vaultAuthPda,
                tableVault: bundle.tableVaultPda,
                authorityAAta: bundle.ataA,
                authorityBAta: bundle.ataB,
                tokenProgram: TOKEN_PROGRAM_ID,
              })
              .instruction();
            const res = await sendSignedTx(
              this.l1Connection,
              [claimIx],
              this.authority,
              [this.authority],
              false
            );
            const settledTable = (await this.fetchTable(bundle.tablePda, "L1"))!;
            const [balAAfter, balBAfter, vaultAfter] = await Promise.all([
              this.getChipBalance(bundle.ataA),
              this.getChipBalance(bundle.ataB),
              this.getChipBalance(bundle.tableVaultPda),
            ]);
            return {
              table: settledTable,
              proof: {
                settledVia: "claim_payout_fallback",
                l1Signature: res.signature,
                slot: null,
                blockTime: Math.floor(Date.now() / 1000),
                durationMs: Date.now() - startedAtMs,
                balAAfter,
                balBAfter,
                vaultAfter,
              },
            };
          }
        } else if (i >= 12 && !triedFinalizeRecovery) {
          // Table still delegated on TEE after ~10s: check if stuck in Settling and recover!
          triedFinalizeRecovery = true;
          const teeTable = await this.fetchTable(bundle.tablePda, "TEE").catch(() => null);
          if (teeTable && teeTable.phase === "settling") {
            options?.onStatus?.("Reconciling TEE undelegation via FinalizeUndelegate...");
            await this.finalizeUndelegate(bundle).catch(() => {});
          }
        }
      } catch {
        // continue polling
      }
      await new Promise((r) => setTimeout(r, 800));
    }
    throw new Error(
      "L1 settlement confirmation timed out — use Retry / Reconcile to claim payouts safely."
    );
  }

  /**
   * User-triggered idempotent reconciliation: inspects L1 & TEE, executes `showdown` if the
   * hand expired while still in `Street1`/`Street2`, runs `finalizeUndelegate` if still
   * delegated in `Settling`, runs `claimPayout` if undelegated & unsettled, or returns
   * the confirmed L1 receipt if already settled.
   */
  async reconcileSettlement(
    bundle: TableBundle,
    startedAtMs: number,
    onStatus?: (msg: string) => void,
    options?: { isTurboReplay?: boolean }
  ): Promise<{ table: TableState; proof: SettlementProof }> {
    onStatus?.("Checking Solana L1 & TEE enclave state...");
    const l1Info = await withTimeout(
      this.l1Connection.getAccountInfo(bundle.tablePda, "confirmed"),
      RPC_READ_TIMEOUT_MS,
      "reconcile.getAccountInfo(L1)"
    );
    if (l1Info && l1Info.owner.equals(BLIND_CALL_PROGRAM_ID)) {
      const l1Table = await this.fetchTable(bundle.tablePda, "L1");
      if (l1Table?.settled) {
        return this.waitForL1Settlement(bundle, startedAtMs, { onStatus, maxPolls: 3 });
      }
      if (l1Table && (l1Table.phase === "settling" || l1Table.phase === "settled")) {
        onStatus?.("Table undelegated on L1 — executing ClaimPayout recovery...");
        const claimIx = await this.l1Program.methods
          .claimPayout()
          .accountsPartial({
            table: bundle.tablePda,
            vaultAuth: bundle.vaultAuthPda,
            tableVault: bundle.tableVaultPda,
            authorityAAta: bundle.ataA,
            authorityBAta: bundle.ataB,
            tokenProgram: TOKEN_PROGRAM_ID,
          })
          .instruction();
        const res = await sendSignedTx(
          this.l1Connection,
          [claimIx],
          this.authority,
          [this.authority],
          false
        );
        const settledTable = (await this.fetchTable(bundle.tablePda, "L1"))!;
        const [balAAfter, balBAfter, vaultAfter] = await Promise.all([
          this.getChipBalance(bundle.ataA),
          this.getChipBalance(bundle.ataB),
          this.getChipBalance(bundle.tableVaultPda),
        ]);
        return {
          table: settledTable,
          proof: {
            settledVia: "claim_payout_fallback",
            l1Signature: res.signature,
            slot: null,
            blockTime: Math.floor(Date.now() / 1000),
            durationMs: Date.now() - startedAtMs,
            balAAfter,
            balBAfter,
            vaultAfter,
          },
        };
      }
    }

    const teeTable = await this.fetchTable(bundle.tablePda, "TEE").catch(() => null);
    if (teeTable) {
      if (
        (teeTable.phase === "street1" || teeTable.phase === "street2") &&
        teeTable.phaseEndsAtMs > 0 &&
        Date.now() >= teeTable.phaseEndsAtMs
      ) {
        onStatus?.("Hand expired on TEE — submitting Showdown & undelegation...");
        await this.showdown(
          bundle,
          options?.isTurboReplay ?? teeTable.isTurboReplay
        ).catch(() => {});
      }
      const teeAfter = await this.fetchTable(bundle.tablePda, "TEE").catch(() => null);
      if (teeAfter && teeAfter.phase === "settling") {
        onStatus?.("Triggering FinalizeUndelegate on Intel TDX enclave...");
        await this.finalizeUndelegate(bundle).catch(() => {});
      }
    }
    return this.waitForL1Settlement(bundle, startedAtMs, { onStatus, maxPolls: 20 });
  }
}
