#![cfg(test)]

use anchor_lang::{AccountDeserialize, InstructionData, ToAccountMetas};
use blind_call::{
    accounts as bc_accounts,
    constants::*,
    instruction as bc_ix,
    state::{ActionKind, OutcomeCode, Phase, ScanIntel, SeatSecret, Table},
};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_pubkey::Pubkey;
use solana_signer::Signer;
use solana_system_interface::program as system_program;
use solana_transaction::Transaction;
use spl_token::solana_program::program_option::COption;
use spl_token::solana_program::program_pack::Pack;
use spl_token::state::{Account as SplTokenAccount, AccountState, Mint as SplMint};

const BASE_TS: i64 = 1_797_390_000;
const BASE_PRICE_E8: i64 = 100_00000000; // $100.00000000 SOL/USD
const DEPOSIT: u64 = 100_000_000; // 100 demo USDC (6 dec)
const ANTE: u64 = 10_000_000; // 10 demo USDC
const SCAN_FEE: u64 = 5_000_000; // 5 demo USDC

fn program_id() -> Pubkey {
    Pubkey::new_from_array(blind_call::ID.to_bytes())
}

fn to_svm_pubkey(pk: anchor_lang::prelude::Pubkey) -> Pubkey {
    Pubkey::new_from_array(pk.to_bytes())
}

fn to_anchor_pubkey(pk: Pubkey) -> anchor_lang::prelude::Pubkey {
    anchor_lang::prelude::Pubkey::new_from_array(pk.to_bytes())
}

fn token_program_id() -> Pubkey {
    Pubkey::new_from_array(spl_token::ID.to_bytes())
}

struct TestEnv {
    svm: LiteSVM,
    mint: Pubkey,
    auth_a: Keypair,
    auth_b: Keypair,
    signer_a: Keypair,
    signer_b: Keypair,
    ata_a: Pubkey,
    ata_b: Pubkey,
}

impl TestEnv {
    fn new() -> Self {
        let mut svm = LiteSVM::new();

        // Load compiled SBF binary (prefers `target/litesvm/blind_call.so` for LiteSVM 0.11 SBPF compatibility,
        // falling back to `target/deploy/blind_call.so`).
        let litesvm_so = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/litesvm/blind_call.so");
        let deploy_so = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/blind_call.so");
        let so_path = if std::path::Path::new(litesvm_so).exists() {
            litesvm_so
        } else {
            deploy_so
        };
        let program_bytes = std::fs::read(so_path)
            .expect("compiled blind_call.so must exist — run `bun run test:litesvm` or `anchor build`");
        svm.add_program(program_id(), &program_bytes)
            .expect("failed to load blind_call.so into LiteSVM");

        // Initialize deterministic Clock
        let mut clock = svm.get_sysvar::<Clock>();
        clock.unix_timestamp = BASE_TS;
        clock.slot = 1_000;
        svm.set_sysvar(&clock);

        let auth_a = Keypair::new();
        let auth_b = Keypair::new();
        let signer_a = Keypair::new();
        let signer_b = Keypair::new();
        for kp in [&auth_a, &auth_b, &signer_a, &signer_b] {
            svm.airdrop(&kp.pubkey(), 10_000_000_000).unwrap();
        }

        // Create SPL Mint + funded Token Accounts for authority_a & authority_b
        let mint = Pubkey::new_unique();
        let mut mint_data = vec![0u8; SplMint::LEN];
        SplMint {
            mint_authority: COption::Some(spl_token::solana_program::pubkey::Pubkey::new_from_array(
                auth_a.pubkey().to_bytes(),
            )),
            supply: DEPOSIT * 10,
            decimals: 6,
            is_initialized: true,
            freeze_authority: COption::None,
        }
        .pack_into_slice(&mut mint_data);
        svm.set_account(
            mint,
            Account {
                lamports: 1_461_600,
                data: mint_data,
                owner: token_program_id(),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();

        let ata_a = Self::create_spl_account(&mut svm, mint, auth_a.pubkey(), DEPOSIT * 2);
        let ata_b = Self::create_spl_account(&mut svm, mint, auth_b.pubkey(), DEPOSIT * 2);

        let mut env = Self {
            svm,
            mint,
            auth_a,
            auth_b,
            signer_a,
            signer_b,
            ata_a,
            ata_b,
        };
        env.set_live_pyth_price(BASE_PRICE_E8, BASE_TS);
        env
    }

    fn create_spl_account(svm: &mut LiteSVM, mint: Pubkey, owner: Pubkey, amount: u64) -> Pubkey {
        let addr = Pubkey::new_unique();
        let mut data = vec![0u8; SplTokenAccount::LEN];
        SplTokenAccount {
            mint: spl_token::solana_program::pubkey::Pubkey::new_from_array(mint.to_bytes()),
            owner: spl_token::solana_program::pubkey::Pubkey::new_from_array(owner.to_bytes()),
            amount,
            delegate: COption::None,
            state: AccountState::Initialized,
            is_native: COption::None,
            delegated_amount: 0,
            close_authority: COption::None,
        }
        .pack_into_slice(&mut data);
        svm.set_account(
            addr,
            Account {
                lamports: 2_039_280,
                data,
                owner: token_program_id(),
                executable: false,
                rent_epoch: 0,
            },
        )
        .unwrap();
        addr
    }

    /// Writes an exact MagicBlock Pyth Lazer SOL/USD feed PDA (`ENYwebB...`) matching
    /// the verified 134-byte layout observed live on `devnet-tee.magicblock.app`.
    fn set_live_pyth_price(&mut self, price_e8: i64, publish_time_secs: i64) {
        let mut data = vec![0u8; 134];
        data[PYTH_LAZER_PRICE_OFFSET..PYTH_LAZER_PRICE_OFFSET + 8]
            .copy_from_slice(&price_e8.to_le_bytes());
        data[89..93].copy_from_slice(&8i32.to_le_bytes()); // Matches real devnet-tee (+8 expo quirk!)
        data[PYTH_LAZER_PUB_TIME_OFFSET..PYTH_LAZER_PUB_TIME_OFFSET + 8]
            .copy_from_slice(&publish_time_secs.to_le_bytes());
        self.svm
            .set_account(
                to_svm_pubkey(SOL_USD_PYTH_LAZER_FEED),
                Account {
                    lamports: 1_800_000,
                    data,
                    owner: to_svm_pubkey(PYTH_LAZER_ORACLE_PROGRAM_ID),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }

    fn advance_clock(&mut self, delta_secs: i64, delta_slots: u64) {
        let mut clock = self.svm.get_sysvar::<Clock>();
        clock.unix_timestamp += delta_secs;
        clock.slot += delta_slots;
        self.svm.set_sysvar(&clock);
        self.svm.expire_blockhash();
    }

    fn current_ts(&self) -> i64 {
        self.svm.get_sysvar::<Clock>().unix_timestamp
    }

    fn spl_balance(&self, addr: Pubkey) -> u64 {
        let acct = self.svm.get_account(&addr).expect("spl account missing");
        SplTokenAccount::unpack(&acct.data).unwrap().amount
    }

    fn fetch_anchor<T: AccountDeserialize>(&self, addr: Pubkey) -> T {
        let acct = self.svm.get_account(&addr).expect("anchor account missing");
        let mut slice: &[u8] = &acct.data;
        T::try_deserialize(&mut slice).expect("anchor deserialize failed")
    }

    fn send_ix(
        &mut self,
        metas: Vec<anchor_lang::prelude::AccountMeta>,
        data: Vec<u8>,
        payer: &Keypair,
        signers: &[&Keypair],
    ) -> Result<(), String> {
        let ix = Instruction {
            program_id: program_id(),
            accounts: metas
                .into_iter()
                .map(|m| AccountMeta {
                    pubkey: to_svm_pubkey(m.pubkey),
                    is_signer: m.is_signer,
                    is_writable: m.is_writable,
                })
                .collect(),
            data,
        };
        self.svm.expire_blockhash();
        let bh = self.svm.latest_blockhash();
        let msg = Message::new(&[ix], Some(&payer.pubkey()));
        let tx = Transaction::new(signers, msg, bh);
        self.svm
            .send_transaction(tx)
            .map(|_| ())
            .map_err(|e| format!("{:?}", e))
    }

    fn pdas(&self, table_id: u64) -> TablePdas {
        let pid = program_id();
        let (table, _) = Pubkey::find_program_address(&[TABLE_SEED, &table_id.to_le_bytes()], &pid);
        let (vault_auth, _) =
            Pubkey::find_program_address(&[VAULT_AUTH_SEED, table.as_ref()], &pid);
        let (table_vault, _) = Pubkey::find_program_address(&[VAULT_SEED, table.as_ref()], &pid);
        let (seat_a, _) =
            Pubkey::find_program_address(&[SEAT_SECRET_SEED, table.as_ref(), &[SEAT_A]], &pid);
        let (seat_b, _) =
            Pubkey::find_program_address(&[SEAT_SECRET_SEED, table.as_ref(), &[SEAT_B]], &pid);
        let (scan_a, _) =
            Pubkey::find_program_address(&[SCAN_INTEL_SEED, table.as_ref(), &[SEAT_A]], &pid);
        let (scan_b, _) =
            Pubkey::find_program_address(&[SCAN_INTEL_SEED, table.as_ref(), &[SEAT_B]], &pid);
        let (price_feed, _) =
            Pubkey::find_program_address(&[PRICE_FEED_SEED, table.as_ref()], &pid);
        TablePdas {
            table,
            vault_auth,
            table_vault,
            seat_a,
            seat_b,
            scan_a,
            scan_b,
            price_feed,
        }
    }

    fn create_table(&mut self, table_id: u64, is_turbo_replay: bool) -> TablePdas {
        let p = self.pdas(table_id);
        let metas = bc_accounts::CreateTable {
            authority_a: to_anchor_pubkey(self.auth_a.pubkey()),
            mint: to_anchor_pubkey(self.mint),
            authority_a_ata: to_anchor_pubkey(self.ata_a),
            table: to_anchor_pubkey(p.table),
            vault_auth: to_anchor_pubkey(p.vault_auth),
            table_vault: to_anchor_pubkey(p.table_vault),
            seat_secret_a: to_anchor_pubkey(p.seat_a),
            scan_intel_a: to_anchor_pubkey(p.scan_a),
            price_feed: to_anchor_pubkey(p.price_feed),
            token_program: anchor_spl::token::ID,
            system_program: to_anchor_pubkey(system_program::ID),
        }
        .to_account_metas(None);

        let data = bc_ix::CreateTable {
            table_id,
            approved_signer_a: to_anchor_pubkey(self.signer_a.pubkey()),
            deposit: DEPOSIT,
            ante: ANTE,
            scan_fee: SCAN_FEE,
            is_turbo_replay,
            is_bot_table: false,
            initial_price_e8: BASE_PRICE_E8,
        }
        .data();

        let payer = self.auth_a.insecure_clone();
        self.send_ix(metas, data, &payer, &[&payer]).unwrap();
        p
    }

    fn join_table(&mut self, p: &TablePdas) {
        self.join_table_raw(p);
        // Complete ER permission readiness transition: Preparing -> Sealing
        self.init_seat_permissions(p, SEAT_A).unwrap();
        self.init_seat_permissions(p, SEAT_B).unwrap();
    }

    fn join_table_raw(&mut self, p: &TablePdas) {
        let metas = bc_accounts::JoinTable {
            authority_b: to_anchor_pubkey(self.auth_b.pubkey()),
            table: to_anchor_pubkey(p.table),
            authority_b_ata: to_anchor_pubkey(self.ata_b),
            table_vault: to_anchor_pubkey(p.table_vault),
            seat_secret_b: to_anchor_pubkey(p.seat_b),
            scan_intel_b: to_anchor_pubkey(p.scan_b),
            token_program: anchor_spl::token::ID,
            system_program: to_anchor_pubkey(system_program::ID),
        }
        .to_account_metas(None);
        let data = bc_ix::JoinTable {
            approved_signer_b: to_anchor_pubkey(self.signer_b.pubkey()),
        }
        .data();
        let payer = self.auth_b.insecure_clone();
        self.send_ix(metas, data, &payer, &[&payer]).unwrap();
    }

    fn init_seat_permissions(&mut self, p: &TablePdas, seat_idx: u8) -> Result<(), String> {
        let (payer, seat_pda, scan_pda) = if seat_idx == SEAT_A {
            (self.signer_a.insecure_clone(), p.seat_a, p.scan_a)
        } else {
            (self.signer_b.insecure_clone(), p.seat_b, p.scan_b)
        };
        let metas = bc_accounts::InitSeatPermissions {
            table: to_anchor_pubkey(p.table),
            seat_secret: to_anchor_pubkey(seat_pda),
            scan_intel: to_anchor_pubkey(scan_pda),
            seat_permission: None,
            scan_permission: None,
            ephemeral_vault: None,
            magic_program: None,
            permission_program: None,
        }
        .to_account_metas(None);
        let data = bc_ix::InitSeatPermissions { seat_idx }.data();
        self.send_ix(metas, data, &payer, &[&payer])
    }

    fn seal_hand(
        &mut self,
        p: &TablePdas,
        seat_idx: u8,
        side: i8,
        leverage: u16,
        pass_pyth: bool,
    ) -> Result<(), String> {
        let (signer, seat_pda) = if seat_idx == SEAT_A {
            (self.signer_a.insecure_clone(), p.seat_a)
        } else {
            (self.signer_b.insecure_clone(), p.seat_b)
        };
        let metas = bc_accounts::SealHand {
            signer: to_anchor_pubkey(signer.pubkey()),
            table: to_anchor_pubkey(p.table),
            seat_secret: to_anchor_pubkey(seat_pda),
            price_feed: to_anchor_pubkey(p.price_feed),
            pyth_oracle: if pass_pyth {
                Some(SOL_USD_PYTH_LAZER_FEED)
            } else {
                None
            },
        }
        .to_account_metas(None);
        let data = bc_ix::SealHand { side, leverage }.data();
        self.send_ix(metas, data, &signer, &[&signer])
    }

    fn tick_market(
        &mut self,
        p: &TablePdas,
        turbo_price_e8: Option<i64>,
        pusher: Option<&Keypair>,
        pass_pyth: bool,
    ) -> Result<(), String> {
        let fee_payer = pusher
            .map(|k| k.insecure_clone())
            .unwrap_or_else(|| self.signer_a.insecure_clone());
        let metas = bc_accounts::TickMarket {
            signer: pusher.map(|k| to_anchor_pubkey(k.pubkey())),
            table: to_anchor_pubkey(p.table),
            seat_secret_a: to_anchor_pubkey(p.seat_a),
            seat_secret_b: to_anchor_pubkey(p.seat_b),
            price_feed: to_anchor_pubkey(p.price_feed),
            pyth_oracle: if pass_pyth {
                Some(SOL_USD_PYTH_LAZER_FEED)
            } else {
                None
            },
        }
        .to_account_metas(None);
        let data = bc_ix::TickMarket { turbo_price_e8 }.data();
        self.send_ix(metas, data, &fee_payer, &[&fee_payer])
    }

    fn player_action(&mut self, p: &TablePdas, seat_idx: u8, action: ActionKind) -> Result<(), String> {
        let signer = if seat_idx == SEAT_A {
            self.signer_a.insecure_clone()
        } else {
            self.signer_b.insecure_clone()
        };
        let metas = bc_accounts::PlayerAction {
            signer: to_anchor_pubkey(signer.pubkey()),
            table: to_anchor_pubkey(p.table),
            seat_secret_a: to_anchor_pubkey(p.seat_a),
            seat_secret_b: to_anchor_pubkey(p.seat_b),
            scan_intel_a: to_anchor_pubkey(p.scan_a),
            scan_intel_b: to_anchor_pubkey(p.scan_b),
            price_feed: to_anchor_pubkey(p.price_feed),
            magic_context: None,
            magic_program: None,
            table_vault: None,
            vault_auth: None,
            authority_a_ata: None,
            authority_b_ata: None,
            ephemeral_vault: None,
            permission_program: None,
            seat_perm_a: None,
            seat_perm_b: None,
            scan_perm_a: None,
            scan_perm_b: None,
        }
        .to_account_metas(None);
        let data = bc_ix::PlayerAction { action }.data();
        self.send_ix(metas, data, &signer, &[&signer])
    }

    fn scan_opponent(&mut self, p: &TablePdas, scanner_seat: u8) -> Result<(), String> {
        let (signer, target_seat, target_scan) = if scanner_seat == SEAT_A {
            (self.signer_a.insecure_clone(), p.seat_b, p.scan_b)
        } else {
            (self.signer_b.insecure_clone(), p.seat_a, p.scan_a)
        };
        let metas = bc_accounts::ScanOpponent {
            signer: to_anchor_pubkey(signer.pubkey()),
            table: to_anchor_pubkey(p.table),
            target_seat_secret: to_anchor_pubkey(target_seat),
            target_scan_intel: to_anchor_pubkey(target_scan),
            scan_permission: None,
            ephemeral_vault: None,
            magic_program: None,
            permission_program: None,
        }
        .to_account_metas(None);
        let data = bc_ix::ScanOpponent {}.data();
        self.send_ix(metas, data, &signer, &[&signer])
    }

    fn flip_sides(&mut self, p: &TablePdas, seat_idx: u8, pass_pyth: bool) -> Result<(), String> {
        let (signer, seat_pda, other_seat_pda) = if seat_idx == SEAT_A {
            (self.signer_a.insecure_clone(), p.seat_a, p.seat_b)
        } else {
            (self.signer_b.insecure_clone(), p.seat_b, p.seat_a)
        };
        let metas = bc_accounts::FlipSides {
            signer: to_anchor_pubkey(signer.pubkey()),
            table: to_anchor_pubkey(p.table),
            seat_secret: to_anchor_pubkey(seat_pda),
            other_seat_secret: to_anchor_pubkey(other_seat_pda),
            price_feed: to_anchor_pubkey(p.price_feed),
            pyth_oracle: if pass_pyth {
                Some(SOL_USD_PYTH_LAZER_FEED)
            } else {
                None
            },
        }
        .to_account_metas(None);
        let data = bc_ix::FlipSides {}.data();
        self.send_ix(metas, data, &signer, &[&signer])
    }

    fn showdown(&mut self, p: &TablePdas, pass_pyth: bool) -> Result<(), String> {
        let payer = self.signer_a.insecure_clone();
        let metas = bc_accounts::Showdown {
            payer: to_anchor_pubkey(payer.pubkey()),
            table: to_anchor_pubkey(p.table),
            seat_secret_a: to_anchor_pubkey(p.seat_a),
            seat_secret_b: to_anchor_pubkey(p.seat_b),
            scan_intel_a: to_anchor_pubkey(p.scan_a),
            scan_intel_b: to_anchor_pubkey(p.scan_b),
            price_feed: to_anchor_pubkey(p.price_feed),
            pyth_oracle: if pass_pyth {
                Some(SOL_USD_PYTH_LAZER_FEED)
            } else {
                None
            },
            magic_context: None,
            magic_program: None,
            table_vault: None,
            vault_auth: None,
            authority_a_ata: None,
            authority_b_ata: None,
            ephemeral_vault: None,
            permission_program: None,
            seat_perm_a: None,
            seat_perm_b: None,
            scan_perm_a: None,
            scan_perm_b: None,
        }
        .to_account_metas(None);
        let data = bc_ix::Showdown {}.data();
        self.send_ix(metas, data, &payer, &[&payer])
    }

    fn claim_payout(&mut self, p: &TablePdas) -> Result<(), String> {
        let payer = self.auth_a.insecure_clone();
        let metas = bc_accounts::ClaimPayout {
            table: to_anchor_pubkey(p.table),
            vault_auth: to_anchor_pubkey(p.vault_auth),
            table_vault: to_anchor_pubkey(p.table_vault),
            authority_a_ata: to_anchor_pubkey(self.ata_a),
            authority_b_ata: to_anchor_pubkey(self.ata_b),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let data = bc_ix::ClaimPayout {}.data();
        self.send_ix(metas, data, &payer, &[&payer])
    }

    fn settle_payouts_l1(&mut self, p: &TablePdas) -> Result<(), String> {
        let payer = self.auth_a.insecure_clone();
        let escrow = Pubkey::new_unique();
        let metas = bc_accounts::SettlePayoutsL1 {
            table: to_anchor_pubkey(p.table),
            vault_auth: to_anchor_pubkey(p.vault_auth),
            table_vault: to_anchor_pubkey(p.table_vault),
            authority_a_ata: to_anchor_pubkey(self.ata_a),
            authority_b_ata: to_anchor_pubkey(self.ata_b),
            token_program: anchor_spl::token::ID,
            source_program: blind_call::ID,
            escrow_auth: to_anchor_pubkey(payer.pubkey()),
            escrow: to_anchor_pubkey(escrow),
        }
        .to_account_metas(None);
        let data = bc_ix::SettlePayoutsL1 {}.data();
        self.send_ix(metas, data, &payer, &[&payer])
    }

    fn cancel_table(&mut self, p: &TablePdas) -> Result<(), String> {
        let payer = self.auth_a.insecure_clone();
        let metas = bc_accounts::CancelTable {
            authority_a: to_anchor_pubkey(self.auth_a.pubkey()),
            table: to_anchor_pubkey(p.table),
            vault_auth: to_anchor_pubkey(p.vault_auth),
            table_vault: to_anchor_pubkey(p.table_vault),
            authority_a_ata: to_anchor_pubkey(self.ata_a),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let data = bc_ix::CancelTable {}.data();
        self.send_ix(metas, data, &payer, &[&payer])
    }

    /// Asserts exact SPL conservation + vault drain + payout idempotency.
    fn settle_and_verify_conservation(
        &mut self,
        p: &TablePdas,
        use_magic_action_ix: bool,
        expected_outcome: OutcomeCode,
        expected_winner: u8,
    ) {
        let table_before: Table = self.fetch_anchor(p.table);
        assert_eq!(table_before.phase, Phase::Settling);
        assert_eq!(table_before.outcome_code, expected_outcome);
        assert_eq!(table_before.winner_seat, expected_winner);
        assert_eq!(table_before.payout_a + table_before.payout_b, DEPOSIT * 2);

        if use_magic_action_ix {
            self.settle_payouts_l1(p).expect("settle_payouts_l1 should succeed");
        } else {
            self.claim_payout(p).expect("claim_payout should succeed");
        }

        let table_after: Table = self.fetch_anchor(p.table);
        assert_eq!(table_after.phase, Phase::Settled);
        assert!(table_after.settled);
        assert_eq!(self.spl_balance(p.table_vault), 0);
        assert_eq!(
            self.spl_balance(self.ata_a) + self.spl_balance(self.ata_b),
            DEPOSIT * 4,
            "Total SPL chips across both wallets MUST be conserved to the last unit"
        );

        // Idempotency check: BOTH settlement paths MUST fail once settled!
        assert!(self.claim_payout(p).is_err(), "double claim_payout must fail");
        assert!(
            self.settle_payouts_l1(p).is_err(),
            "double settle_payouts_l1 must fail"
        );
    }
}

struct TablePdas {
    table: Pubkey,
    vault_auth: Pubkey,
    table_vault: Pubkey,
    seat_a: Pubkey,
    seat_b: Pubkey,
    scan_a: Pubkey,
    scan_b: Pubkey,
    price_feed: Pubkey,
}

#[test]
fn test_01_standard_pnl_win_live_pyth_and_magic_action_settlement() {
    let mut env = TestEnv::new();
    let p = env.create_table(1, false); // LIVE Pyth mode!
    env.join_table(&p);

    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

    // Street1 raise & call
    env.advance_clock(5, 50);
    env.player_action(&p, SEAT_A, ActionKind::Raise { amount: 25_000_000 })
        .unwrap();
    env.player_action(&p, SEAT_B, ActionKind::Call).unwrap();

    // Live Pyth moves +0.50% -> A (LONG 50x) = +25%, B (SHORT 50x) = -25%
    env.advance_clock(12, 120);
    let ts = env.current_ts();
    env.set_live_pyth_price(100_50000000, ts);
    env.tick_market(&p, None, None, true).unwrap();
    let t: Table = env.fetch_anchor(p.table);
    assert_eq!(t.phase, Phase::Street2);

    // Expire clock -> Showdown
    env.advance_clock(15, 150);
    let ts2 = env.current_ts();
    env.set_live_pyth_price(100_50000000, ts2);
    env.showdown(&p, true).unwrap();

    env.settle_and_verify_conservation(&p, true, OutcomeCode::StandardPnlWin, SEAT_A);
    assert_eq!(env.spl_balance(env.ata_a), DEPOSIT * 2 + ANTE + 25_000_000);
    assert_eq!(env.spl_balance(env.ata_b), DEPOSIT * 2 - ANTE - 25_000_000);
}

#[test]
fn test_02_fold_win_and_fold_disallowed_without_raise() {
    let mut env = TestEnv::new();
    let p = env.create_table(2, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SPICY, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SPICY, false).unwrap();

    // Folding without an active raise MUST fail
    assert!(env.player_action(&p, SEAT_B, ActionKind::Fold).is_err());

    // Player A raises 30 -> Player B folds -> FoldWin for Seat A
    env.player_action(&p, SEAT_A, ActionKind::Raise { amount: 30_000_000 })
        .unwrap();
    env.player_action(&p, SEAT_B, ActionKind::Fold).unwrap();

    env.settle_and_verify_conservation(&p, false, OutcomeCode::FoldWin, SEAT_A);
    assert_eq!(env.spl_balance(env.ata_a), DEPOSIT * 2 + ANTE);
    assert_eq!(env.spl_balance(env.ata_b), DEPOSIT * 2 - ANTE);
}

#[test]
fn test_03_auto_fold_timeout_on_unanswered_raise() {
    let mut env = TestEnv::new();
    let p = env.create_table(3, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();

    env.advance_clock(20, 200);
    env.player_action(&p, SEAT_A, ActionKind::Raise { amount: 40_000_000 })
        .unwrap();

    // Player B stalls past 00:00 -> Showdown enforces AutoFoldTimeout in favor of raiser A!
    env.advance_clock(11, 110);
    env.showdown(&p, false).unwrap();

    env.settle_and_verify_conservation(&p, false, OutcomeCode::AutoFoldTimeout, SEAT_A);
}

#[test]
fn test_04_ghost_pot_wick_recovery_bluff_via_fold() {
    let mut env = TestEnv::new();
    let p = env.create_table(4, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_SHORT, LEVERAGE_SPICY, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_LONG, LEVERAGE_DEGEN, false).unwrap();

    // Red wick -0.095% silently liquidates B (LONG 1000x) into a Ghost!
    env.advance_clock(6, 60);
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(99_90500000), Some(&pa), false).unwrap();
    let seat_b: SeatSecret = env.fetch_anchor(p.seat_b);
    assert!(seat_b.liquidated);
    assert_eq!(seat_b.marked_pnl_bps, -10_000);

    // Ghost CANNOT flip sides!
    assert!(env.flip_sides(&p, SEAT_B, false).is_err());

    // SOL rips green +0.20% -> A scans B -> ScanIntel reveals ONLY SIDE_LONG (not Ghost status!)
    env.advance_clock(6, 60);
    env.tick_market(&p, Some(100_20000000), Some(&pa), false).unwrap();
    env.scan_opponent(&p, SEAT_A).unwrap();
    let intel_b: ScanIntel = env.fetch_anchor(p.scan_b);
    assert!(intel_b.scanned);
    assert_eq!(intel_b.revealed_side, SIDE_LONG);

    // Ghost B shoves +50 raise into the green pump -> A folds -> GHOST POT!
    env.player_action(&p, SEAT_B, ActionKind::Raise { amount: 50_000_000 })
        .unwrap();
    env.player_action(&p, SEAT_A, ActionKind::Fold).unwrap();

    env.settle_and_verify_conservation(&p, false, OutcomeCode::GhostPot, SEAT_B);
    let t: Table = env.fetch_anchor(p.table);
    assert!(t.revealed_liq_b);
    assert_eq!(t.revealed_pnl_bps_b, -10_000);
}

#[test]
fn test_05_counter_flip_trap_stale_scan_and_cumulative_flip_math() {
    let mut env = TestEnv::new();
    let p = env.create_table(5, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_LONG, LEVERAGE_DEGEN, false).unwrap();

    // Tick +0.02% -> B (LONG 1000x) is at +2_000 bps (+20%)
    env.advance_clock(8, 80);
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(100_02000000), Some(&pa), false).unwrap();

    // A scans B -> ScanIntel captures SIDE_LONG
    env.scan_opponent(&p, SEAT_A).unwrap();
    assert_eq!(env.fetch_anchor::<ScanIntel>(p.scan_b).revealed_side, SIDE_LONG);

    // 2 seconds later (inside 3s Counter-Flip window), B slams FLIP SIDES -> SHORT!
    env.advance_clock(2, 20);
    env.flip_sides(&p, SEAT_B, false).unwrap();
    let seat_b: SeatSecret = env.fetch_anchor(p.seat_b);
    assert_eq!(seat_b.side, SIDE_SHORT);
    assert!(seat_b.flip_used);
    assert!(seat_b.counter_flipped);
    assert_eq!(seat_b.realized_pnl_bps, 2_000);
    // Cumulative headroom = 9_500 + 2_000 = 11_500 bps -> +0.115% above 100.02 = 100.13502300
    assert_eq!(seat_b.liq_price_e8, 100_13502300);
    // CRITICAL: ScanIntel snapshot stays stale (`SIDE_LONG`)!
    assert_eq!(env.fetch_anchor::<ScanIntel>(p.scan_b).revealed_side, SIDE_LONG);
    // Second flip MUST fail
    assert!(env.flip_sides(&p, SEAT_B, false).is_err());

    // Price dumps to 99.95 -> B prints huge profit on SHORT while A bleeds -> CounterFlipTrap!
    env.advance_clock(21, 210);
    env.tick_market(&p, Some(99_95000000), Some(&pa), false).unwrap_err(); // Expired!
    // Update replay feed BEFORE expiration in a clean tick? No, let's check showdown uses last price or set price at t=28s:
    // Actually test a fresh hand where tick happens at t=25s before expiry!
    let mut env2 = TestEnv::new();
    let p2 = env2.create_table(50, true);
    env2.join_table(&p2);
    env2.seal_hand(&p2, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env2.seal_hand(&p2, SEAT_B, SIDE_LONG, LEVERAGE_DEGEN, false).unwrap();
    env2.advance_clock(8, 80);
    let pa2 = env2.signer_a.insecure_clone();
    env2.tick_market(&p2, Some(100_02000000), Some(&pa2), false).unwrap();
    env2.scan_opponent(&p2, SEAT_A).unwrap();
    env2.advance_clock(2, 20);
    env2.flip_sides(&p2, SEAT_B, false).unwrap();
    env2.advance_clock(15, 150);
    env2.tick_market(&p2, Some(99_95000000), Some(&pa2), false).unwrap();
    env2.advance_clock(6, 60);
    env2.showdown(&p2, false).unwrap();
    env2.settle_and_verify_conservation(&p2, false, OutcomeCode::CounterFlipTrap, SEAT_B);
}

#[test]
fn test_06_exposed_ghost_single_and_double_liquidation_slot_order() {
    // Part A: Single Ghost exposed at showdown
    let mut env = TestEnv::new();
    let p = env.create_table(6, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_LONG, LEVERAGE_DEGEN, false).unwrap();
    env.advance_clock(10, 100);
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(99_90000000), Some(&pa), false).unwrap();
    env.advance_clock(21, 210);
    env.showdown(&p, false).unwrap();
    env.settle_and_verify_conservation(&p, false, OutcomeCode::ExposedGhost, SEAT_A);

    // Part B: Double liquidation in the SAME unix second, ordered by ER slot!
    let mut env2 = TestEnv::new();
    let p2 = env2.create_table(61, true);
    env2.join_table(&p2);
    env2.seal_hand(&p2, SEAT_A, SIDE_LONG, LEVERAGE_DEGEN, false).unwrap(); // liqs at -0.095%
    env2.seal_hand(&p2, SEAT_B, SIDE_LONG, LEVERAGE_SPICY, false).unwrap(); // liqs at -0.38%
    env2.advance_clock(5, 50);
    let pa2 = env2.signer_a.insecure_clone();
    // Slot +0: -0.10% liquidates Seat A ONLY
    env2.tick_market(&p2, Some(99_90000000), Some(&pa2), false).unwrap();
    // Same unix second, +20 ER slots (~200ms later!): -0.40% liquidates Seat B!
    env2.advance_clock(0, 20);
    env2.tick_market(&p2, Some(99_60000000), Some(&pa2), false).unwrap();
    let sa: SeatSecret = env2.fetch_anchor(p2.seat_a);
    let sb: SeatSecret = env2.fetch_anchor(p2.seat_b);
    assert!(sa.liquidated && sb.liquidated);
    assert_eq!(sa.liquidated_at_ms, sb.liquidated_at_ms); // Same unix second!
    assert!(sb.liquidated_at_slot > sa.liquidated_at_slot); // B survived 20 slots longer!

    env2.advance_clock(26, 260);
    env2.showdown(&p2, false).unwrap();
    env2.settle_and_verify_conservation(&p2, false, OutcomeCode::ExposedGhost, SEAT_B);
}

#[test]
fn test_07_dead_read_scan_outcome() {
    let mut env = TestEnv::new();
    let p = env.create_table(7, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SPICY, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SPICY, false).unwrap();

    env.advance_clock(10, 100);
    env.scan_opponent(&p, SEAT_A).unwrap(); // A scans B; B does NOT counter-flip
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(100_10000000), Some(&pa), false).unwrap();
    env.advance_clock(21, 210);
    env.showdown(&p, false).unwrap();

    env.settle_and_verify_conservation(&p, false, OutcomeCode::DeadReadScan, SEAT_A);
}

#[test]
fn test_08_split_pot_tie_exact_equal_pnl() {
    let mut env = TestEnv::new();
    let p = env.create_table(8, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SPICY, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_LONG, LEVERAGE_SPICY, false).unwrap();

    env.advance_clock(10, 100);
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(100_12000000), Some(&pa), false).unwrap();
    env.advance_clock(21, 210);
    env.showdown(&p, false).unwrap();

    env.settle_and_verify_conservation(&p, false, OutcomeCode::SplitPotTie, SEAT_SPLIT_TIE);
    assert_eq!(env.spl_balance(env.ata_a), DEPOSIT * 2);
    assert_eq!(env.spl_balance(env.ata_b), DEPOSIT * 2);
}

#[test]
fn test_09_exact_liquidation_boundaries_all_three_leverages_on_sbf() {
    for (idx, (lev, survive_price, liq_price)) in [
        (LEVERAGE_SAFE, 98_10010000i64, 98_10000000i64),
        (LEVERAGE_SPICY, 99_62010000i64, 99_62000000i64),
        (LEVERAGE_DEGEN, 99_90510000i64, 99_90500000i64),
    ]
    .into_iter()
    .enumerate()
    {
        let mut env = TestEnv::new();
        let p = env.create_table(90 + idx as u64, true);
        env.join_table(&p);
        env.seal_hand(&p, SEAT_A, SIDE_LONG, lev, false).unwrap();
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();

        let pa = env.signer_a.insecure_clone();
        env.advance_clock(5, 50);
        env.tick_market(&p, Some(survive_price), Some(&pa), false).unwrap();
        assert!(
            !env.fetch_anchor::<SeatSecret>(p.seat_a).liquidated,
            "leverage {} must survive 1 tick before boundary",
            lev
        );

        env.advance_clock(1, 10);
        env.tick_market(&p, Some(liq_price), Some(&pa), false).unwrap();
        assert!(
            env.fetch_anchor::<SeatSecret>(p.seat_a).liquidated,
            "leverage {} must silently liquidate at exact -9500 bps boundary",
            lev
        );
    }
}

#[test]
fn test_10_shared_entry_price_and_auto_seal_timeout() {
    let mut env = TestEnv::new();
    let p = env.create_table(10, true);
    env.join_table(&p);

    // Only Seat A seals; Seat B is AFK
    env.seal_hand(&p, SEAT_A, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();
    assert_eq!(env.fetch_anchor::<Table>(p.table).phase, Phase::Sealing);

    // Price moves during Sealing window; 6s later tick_market auto-seals Seat B (LONG 250x)
    env.advance_clock(6, 60);
    let pa = env.signer_a.insecure_clone();
    env.tick_market(&p, Some(101_00000000), Some(&pa), false).unwrap();

    let t: Table = env.fetch_anchor(p.table);
    let sa: SeatSecret = env.fetch_anchor(p.seat_a);
    let sb: SeatSecret = env.fetch_anchor(p.seat_b);
    assert_eq!(t.phase, Phase::Street1);
    assert_eq!(t.start_price_e8, 101_00000000);
    assert_eq!(sa.entry_price_e8, 101_00000000);
    assert_eq!(sb.entry_price_e8, 101_00000000);
    assert!(sb.sealed && sb.side == SIDE_LONG && sb.leverage == LEVERAGE_SPICY);
}

#[test]
fn test_11_betting_locks_call_reservation_and_expiration_enforcement() {
    let mut env = TestEnv::new();
    let p = env.create_table(11, true);
    env.join_table(&p);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();

    // 1. Raise > remaining stack (90) rejected
    assert!(env
        .player_action(&p, SEAT_A, ActionKind::Raise { amount: 91_000_000 })
        .is_err());

    // 2. Call-reservation solvency lock: A raises all-in (90) -> B has 90 left -> B CANNOT spend 5 on Scan!
    env.player_action(&p, SEAT_A, ActionKind::Raise { amount: 90_000_000 })
        .unwrap();
    assert!(
        env.scan_opponent(&p, SEAT_B).is_err(),
        "Scan MUST fail when remaining_stack < scan_fee + required_to_call"
    );

    // Test fresh table for time locks & expiration
    let mut env2 = TestEnv::new();
    let p2 = env2.create_table(110, true);
    env2.join_table(&p2);
    env2.seal_hand(&p2, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env2.seal_hand(&p2, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();

    // At 4s remaining (< 5s Raise lock): Raise rejected, Scan still allowed (4s >= 3s)!
    env2.advance_clock(26, 260);
    assert!(env2
        .player_action(&p2, SEAT_A, ActionKind::Raise { amount: 10_000_000 })
        .is_err());
    env2.scan_opponent(&p2, SEAT_A).unwrap();

    // At 2s remaining (< 3s Scan lock): Scan rejected!
    env2.advance_clock(2, 20);
    assert!(env2.scan_opponent(&p2, SEAT_B).is_err());

    // At 0s (expired): Raise, Check, Flip, Scan, TickMarket ALL rejected!
    env2.advance_clock(2, 20);
    assert!(env2.player_action(&p2, SEAT_A, ActionKind::Check).is_err());
    assert!(env2.flip_sides(&p2, SEAT_A, false).is_err());
    assert!(env2.scan_opponent(&p2, SEAT_B).is_err());
    let pa2 = env2.signer_a.insecure_clone();
    assert!(env2.tick_market(&p2, Some(100_10000000), Some(&pa2), false).is_err());

    // Showdown still succeeds!
    env2.showdown(&p2, false).unwrap();
    env2.settle_and_verify_conservation(&p2, false, OutcomeCode::SplitPotTie, SEAT_SPLIT_TIE);
}

#[test]
fn test_12_cancel_table_refund_and_post_join_rejection() {
    let mut env = TestEnv::new();
    let bal_before = env.spl_balance(env.ata_a);
    let p = env.create_table(12, true);
    assert_eq!(env.spl_balance(env.ata_a), bal_before - DEPOSIT);

    env.cancel_table(&p).expect("cancel_table should refund 100%");
    assert_eq!(env.spl_balance(env.ata_a), bal_before);
    assert_eq!(env.spl_balance(p.table_vault), 0);
    assert!(env.cancel_table(&p).is_err(), "double cancel must fail");

    // Once Player B joins, cancel_table MUST fail!
    let p2 = env.create_table(120, true);
    env.join_table(&p2);
    assert!(env.cancel_table(&p2).is_err());
}

#[test]
fn test_13_oracle_freshness_outage_handling_and_replay_separation() {
    let mut env = TestEnv::new();
    let p = env.create_table(13, false); // LIVE mode!
    env.join_table(&p);

    // 1. Live mode rejects missing Pyth oracle on seal_hand (2nd sealer triggers start)
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
    assert!(
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).is_err(),
        "LIVE mode MUST reject missing Pyth oracle"
    );

    // 2. Live mode rejects stale Pyth oracle (> 30s old)
    let ts = env.current_ts();
    env.set_live_pyth_price(BASE_PRICE_E8, ts - 31);
    assert!(
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).is_err(),
        "LIVE mode MUST reject stale Pyth oracle (>30s)"
    );

    // Fresh oracle succeeds
    env.set_live_pyth_price(BASE_PRICE_E8, ts);
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

    // 3. Live mode rejects Turbo Replay price injection!
    let pa = env.signer_a.insecure_clone();
    assert!(
        env.tick_market(&p, Some(105_00000000), Some(&pa), true).is_err(),
        "LIVE mode MUST reject turbo_price_e8 injection"
    );

    // Record one fresh live tick at +0.20%
    env.advance_clock(10, 100);
    let ts2 = env.current_ts();
    env.set_live_pyth_price(100_20000000, ts2);
    env.tick_market(&p, None, None, true).unwrap();

    // 4. Explicit outage handling at showdown: Pyth goes stale (>30s) when hand expires!
    //    Active flip_sides MUST fail on stale oracle, but showdown MUST safely settle via last_price_e8!
    env.advance_clock(35, 350); // Now 35s since ts2 -> stale!
    assert!(env.flip_sides(&p, SEAT_A, true).is_err());
    env.showdown(&p, true)
        .expect("Showdown MUST survive live oracle outage via last_price_e8 fallback");
    env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_A);

    // 5. Turbo Replay mode rejects unauthorized pusher!
    let mut env2 = TestEnv::new();
    let p2 = env2.create_table(130, true);
    env2.join_table(&p2);
    env2.seal_hand(&p2, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
    env2.seal_hand(&p2, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();
    let stranger = Keypair::new();
    env2.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    assert!(
        env2.tick_market(&p2, Some(101_00000000), Some(&stranger), false)
            .is_err(),
        "Turbo Replay MUST reject unauthorized stranger price push"
    );
}

#[test]
fn test_14_preparing_readiness_and_delayed_showdown_anti_snipe() {
    let mut env = TestEnv::new();
    let p = env.create_table(14, false); // LIVE mode!
    env.join_table_raw(&p);

    // 1. After join_table, phase MUST be Preparing with phase_ends_at_ms == 0 (5s timer NOT started!)
    let t0: Table = env.fetch_anchor(p.table);
    assert_eq!(t0.phase, Phase::Preparing);
    assert_eq!(t0.phase_ends_at_ms, 0);

    // Simulate 10s of L1 delegation + TEE sync latency before permissions finish!
    env.advance_clock(10, 100);
    // Sealing while still Preparing MUST fail
    assert!(env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).is_err());

    // Seat A permission alone keeps Preparing
    env.init_seat_permissions(&p, SEAT_A).unwrap();
    assert_eq!(env.fetch_anchor::<Table>(p.table).phase, Phase::Preparing);

    // Seat B permission completes readiness -> transitions to Sealing with FULL 5-second window!
    env.init_seat_permissions(&p, SEAT_B).unwrap();
    let t1: Table = env.fetch_anchor(p.table);
    assert_eq!(t1.phase, Phase::Sealing);
    assert_eq!(t1.phase_ends_at_ms, env.current_ts() * 1_000 + SEAL_WINDOW_MS);

    let ts = env.current_ts();
    env.set_live_pyth_price(BASE_PRICE_E8, ts);
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

    // 2. Capture finish-line tick at 0:01 remaining: SOL = $100.30 (Seat A LONG winning!)
    env.advance_clock(29, 290);
    let ts_end = env.current_ts();
    env.set_live_pyth_price(100_30000000, ts_end);
    env.tick_market(&p, None, None, true).unwrap();

    // 3. Delayed showdown (8s PAST expiration) while SOL reverses to $99.50!
    //    Anti-snipe finish-line lock MUST still settle at $100.30 (Seat A wins)!
    env.advance_clock(9, 90);
    let ts_late = env.current_ts();
    env.set_live_pyth_price(99_50000000, ts_late);

    // Strict outage check: missing oracle in LIVE mode MUST still fail!
    assert!(env.showdown(&p, false).is_err());

    // Genuine oracle passed -> anti-snipe locks settlement at $100.30!
    env.showdown(&p, true).unwrap();
    let t_fin: Table = env.fetch_anchor(p.table);
    assert_eq!(t_fin.last_price_e8, 100_30000000);
    env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_A);
}

#[test]
fn test_15_deterministic_expiration_pricing_across_delays() {
    // Part 1: Compare 5 identical LIVE hands with finish-line tick at 0:01 ($100.30)
    // across +0s, +1s, +4s, +25s, and +60s (stale oracle outage!) showdown delays
    // while live post-expiry Pyth prices diverge wildly ($100.40, $99.50, $99.10, $95.00, stale).
    // ALL 5 delays MUST produce IDENTICAL closing price, PnLs, winner, outcome, and payouts!
    let delay_cases: [(i64, i64, bool); 5] = [
        (0, 100_40000000, false),  // +0s exact expiry
        (1, 99_50000000, false),   // +1s past expiry (former grace-window discontinuity!)
        (4, 99_10000000, false),   // +4s delayed
        (25, 95_00000000, false),  // +25s heavily delayed
        (60, 88_00000000, true),   // +60s delayed with stale Pyth oracle outage
    ];

    let mut live_results = Vec::new();
    for (idx, (delay_sec, post_expiry_price, stale_oracle)) in delay_cases.into_iter().enumerate() {
        let mut env = TestEnv::new();
        let p = env.create_table(151 + idx as u64, false);
        env.join_table(&p);
        env.set_live_pyth_price(BASE_PRICE_E8, env.current_ts());
        env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

        // Finish-line tick at t=29s (0:01 remaining): $100.30 -> Seat A LONG +15%, Seat B SHORT -15%
        env.advance_clock(29, 290);
        let tick_ts = env.current_ts();
        env.set_live_pyth_price(100_30000000, tick_ts);
        env.tick_market(&p, None, None, true).unwrap();

        // Advance to phase_ends_at_ms + delay_sec
        env.advance_clock(1 + delay_sec, (1 + delay_sec) as u64 * 10);
        let oracle_ts = if stale_oracle { tick_ts } else { env.current_ts() };
        env.set_live_pyth_price(post_expiry_price, oracle_ts);

        // Missing oracle MUST still be rejected even when pre-expiry snapshot is locked
        assert!(env.showdown(&p, false).is_err());

        env.showdown(&p, true).unwrap();
        let t: Table = env.fetch_anchor(p.table);
        live_results.push((
            t.last_price_e8,
            t.winner_seat,
            t.outcome_code,
            t.payout_a,
            t.payout_b,
            t.revealed_pnl_bps_a,
            t.revealed_pnl_bps_b,
        ));
        env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_A);
    }

    assert_eq!(live_results[0].0, 100_30000000);
    for (idx, res) in live_results.iter().enumerate() {
        assert_eq!(
            *res, live_results[0],
            "LIVE showdown delay case {} diverged from +0s baseline!",
            idx
        );
    }

    // Part 2: Early last tick (t=15s, $100.20, NO tick in final 3s) across +0s, +6s, and +25s delays
    // ALL 3 delays MUST also lock identically to the last pre-expiration price ($100.20)!
    let mut early_tick_results = Vec::new();
    for (idx, (delay_sec, post_price)) in [(0i64, 99_40000000i64), (6, 98_00000000), (25, 105_00000000)]
        .into_iter()
        .enumerate()
    {
        let mut env = TestEnv::new();
        let p = env.create_table(160 + idx as u64, false);
        env.join_table(&p);
        env.set_live_pyth_price(BASE_PRICE_E8, env.current_ts());
        env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

        env.advance_clock(15, 150);
        env.set_live_pyth_price(100_20000000, env.current_ts());
        env.tick_market(&p, None, None, true).unwrap();

        env.advance_clock(15 + delay_sec, (15 + delay_sec) as u64 * 10);
        env.set_live_pyth_price(post_price, env.current_ts());
        env.showdown(&p, true).unwrap();
        let t: Table = env.fetch_anchor(p.table);
        early_tick_results.push((t.last_price_e8, t.payout_a, t.payout_b, t.revealed_pnl_bps_a));
        env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_A);
    }
    assert_eq!(early_tick_results[0].0, 100_20000000);
    assert_eq!(early_tick_results[0], early_tick_results[1]);
    assert_eq!(early_tick_results[0], early_tick_results[2]);

    // Part 3: Turbo Replay mode across +0s, +1s, +10s delays -> identical closing price & payouts
    let mut turbo_results = Vec::new();
    for (idx, delay_sec) in [0i64, 1, 10].into_iter().enumerate() {
        let mut env = TestEnv::new();
        let p = env.create_table(170 + idx as u64, true);
        env.join_table(&p);
        env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, false).unwrap();
        env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, false).unwrap();
        let pa = env.signer_a.insecure_clone();
        env.advance_clock(28, 280);
        env.tick_market(&p, Some(100_25000000), Some(&pa), false).unwrap();
        env.advance_clock(2 + delay_sec, (2 + delay_sec) as u64 * 10);
        env.showdown(&p, false).unwrap();
        let t: Table = env.fetch_anchor(p.table);
        turbo_results.push((t.last_price_e8, t.payout_a, t.payout_b, t.revealed_pnl_bps_a));
        env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_A);
    }
    assert_eq!(turbo_results[0].0, 100_25000000);
    assert_eq!(turbo_results[0], turbo_results[1]);
    assert_eq!(turbo_results[0], turbo_results[2]);
}

#[test]
fn test_16_second_sealer_immediate_entry_init_and_near_expiry_flip_determinism() {
    let mut results = Vec::new();
    for (idx, delay_sec) in [0i64, 20].into_iter().enumerate() {
        let mut env = TestEnv::new();
        let p = env.create_table(180 + idx as u64, false);
        env.join_table(&p);
        env.set_live_pyth_price(BASE_PRICE_E8, env.current_ts());
        env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SAFE, true).unwrap();
        env.seal_hand(&p, SEAT_B, SIDE_LONG, LEVERAGE_DEGEN, true).unwrap();

        // Second sealer (Seat B) MUST immediately have entry_price_e8 & liq_price_e8 populated!
        let sb0: SeatSecret = env.fetch_anchor(p.seat_b);
        assert_eq!(sb0.entry_price_e8, BASE_PRICE_E8);
        assert_eq!(sb0.liq_price_e8, 99_90500000);

        // Seat B flips at t=29s when SOL is $100.05 (+50% locked on 1000x!), NO subsequent tick_market
        env.advance_clock(29, 290);
        env.set_live_pyth_price(100_05000000, env.current_ts());
        env.flip_sides(&p, SEAT_B, true).unwrap();

        // Advance past expiry while oracle crashes to $98.00 -> showdown locks $100.05 deterministically!
        env.advance_clock(1 + delay_sec, (1 + delay_sec) as u64 * 10);
        env.set_live_pyth_price(98_00000000, env.current_ts());
        env.showdown(&p, true).unwrap();
        let t: Table = env.fetch_anchor(p.table);
        results.push((t.last_price_e8, t.winner_seat, t.payout_a, t.payout_b, t.revealed_pnl_bps_b));
        env.settle_and_verify_conservation(&p, false, OutcomeCode::StandardPnlWin, SEAT_B);
    }
    assert_eq!(results[0].0, 100_05000000);
    assert_eq!(results[0], results[1], "Near-expiry flip showdown MUST be identical across delays");
}

#[test]
fn test_17_flip_sides_atomic_dual_seat_synchronization() {
    // Reproduces Mobile Hand 6 root cause: in LIVE Pyth mode, when Seat B flips at a fresh
    // Pyth price between tick_market calls, table.last_price_e8 advances AND Seat A MUST be
    // atomically marked at that exact same price in the same transaction & slot!
    let mut env = TestEnv::new();
    let p = env.create_table(190, false); // LIVE Pyth mode
    env.join_table(&p);
    env.set_live_pyth_price(BASE_PRICE_E8, env.current_ts());
    env.seal_hand(&p, SEAT_A, SIDE_LONG, LEVERAGE_SPICY, true).unwrap(); // 250x LONG
    env.seal_hand(&p, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap(); // 50x SHORT

    // 1. Live Pyth moves to $100.08 (+8 bps) BEFORE any tick_market -> Seat B flips!
    env.advance_clock(5, 50);
    env.set_live_pyth_price(100_08000000, env.current_ts());
    env.flip_sides(&p, SEAT_B, true).unwrap();

    let t1: Table = env.fetch_anchor(p.table);
    let sa1: SeatSecret = env.fetch_anchor(p.seat_a);
    let sb1: SeatSecret = env.fetch_anchor(p.seat_b);
    assert_eq!(t1.last_price_e8, 100_08000000);
    // Seat B flipped SHORT -> LONG, realizing -400 bps (8 bps * 50x = -4.00%)
    assert_eq!(sb1.side, SIDE_LONG);
    assert_eq!(sb1.entry_price_e8, 100_08000000);
    assert_eq!(sb1.realized_pnl_bps, -400);
    assert_eq!(sb1.marked_pnl_bps, -400);
    // CRITICAL: Seat A (non-flipping!) MUST IMMEDIATELY be marked at $100.08 (+2000 bps = +20.00%)!
    assert_eq!(sa1.entry_price_e8, BASE_PRICE_E8);
    assert_eq!(sa1.marked_pnl_bps, 2_000);
    assert!(!sa1.liquidated);

    // 2. Live Pyth moves to $100.12 (+12 bps from $100, +4 bps from $100.08) -> Seat A flips!
    env.advance_clock(5, 50);
    env.set_live_pyth_price(100_12000000, env.current_ts());
    env.flip_sides(&p, SEAT_A, true).unwrap();

    let t2: Table = env.fetch_anchor(p.table);
    let sa2: SeatSecret = env.fetch_anchor(p.seat_a);
    let sb2: SeatSecret = env.fetch_anchor(p.seat_b);
    assert_eq!(t2.last_price_e8, 100_12000000);
    // Seat A flipped LONG -> SHORT, realizing +3000 bps (+30.00%)
    assert_eq!(sa2.side, SIDE_SHORT);
    assert_eq!(sa2.entry_price_e8, 100_12000000);
    assert_eq!(sa2.realized_pnl_bps, 3_000);
    assert_eq!(sa2.marked_pnl_bps, 3_000);
    // CRITICAL: Seat B (already flipped!) MUST IMMEDIATELY be marked at $100.12 on its new LONG leg!
    // Expected leg PnL: (100_12000000 - 100_08000000) * 10_000 * 50 / 100_08000000 = +199 bps -> -400 + 199 = -201 bps
    let expected_b_leg = ((100_12000000i128 - 100_08000000i128) * 10_000 * 50) / 100_08000000i128;
    assert_eq!(sb2.marked_pnl_bps, -400 + expected_b_leg as i64);

    // 3. Passing duplicate seat_secret as other_seat_secret MUST be rejected!
    let mut env_dup = TestEnv::new();
    let pd = env_dup.create_table(191, false);
    env_dup.join_table(&pd);
    env_dup.set_live_pyth_price(BASE_PRICE_E8, env_dup.current_ts());
    env_dup.seal_hand(&pd, SEAT_A, SIDE_LONG, LEVERAGE_DEGEN, true).unwrap();
    env_dup.seal_hand(&pd, SEAT_B, SIDE_SHORT, LEVERAGE_SAFE, true).unwrap();

    let signer_b = env_dup.signer_b.insecure_clone();
    let bad_metas = bc_accounts::FlipSides {
        signer: to_anchor_pubkey(signer_b.pubkey()),
        table: to_anchor_pubkey(pd.table),
        seat_secret: to_anchor_pubkey(pd.seat_b),
        other_seat_secret: to_anchor_pubkey(pd.seat_b), // Duplicate!
        price_feed: to_anchor_pubkey(pd.price_feed),
        pyth_oracle: Some(SOL_USD_PYTH_LAZER_FEED),
    }
    .to_account_metas(None);
    assert!(
        env_dup.send_ix(bad_metas, bc_ix::FlipSides {}.data(), &signer_b, &[&signer_b]).is_err(),
        "flip_sides MUST reject duplicate seat_secret == other_seat_secret"
    );

    // 4. Non-flipping seat liquidation during opponent's Flip MUST be detected atomically!
    //    Seat A is 1000x LONG (liqs at $99.905); Seat B flips at $99.900 -> Seat A silently liquidates immediately!
    env_dup.advance_clock(4, 40);
    env_dup.set_live_pyth_price(99_90000000, env_dup.current_ts());
    env_dup.flip_sides(&pd, SEAT_B, true).unwrap();

    let t_liq: Table = env_dup.fetch_anchor(pd.table);
    let sa_liq: SeatSecret = env_dup.fetch_anchor(pd.seat_a);
    assert_eq!(t_liq.last_price_e8, 99_90000000);
    assert!(sa_liq.liquidated, "Non-flipping Seat A MUST silently liquidate atomically on opponent Flip breach");
    assert_eq!(sa_liq.marked_pnl_bps, -10_000);
}
