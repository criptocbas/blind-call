// Read-only Devnet verification. The input contains browser observations and public addresses only.
const fs = require("node:fs");
const assert = require("node:assert/strict");
const { PublicKey } = require("@solana/web3.js");
const sdk = require("node:module").createRequire(require.resolve("@blind-call/sdk"));
const { BorshAccountsCoder } = sdk("@anchor-lang/core");
const idl = require("../../../packages/sdk/src/idl/blind_call.json");
const coder = new BorshAccountsCoder(idl);
const program = new PublicKey(idl.address);
const file = process.argv[2];
const input = JSON.parse(fs.readFileSync(file));
const { funding, hands, audit } = input;
const report = { program: idl.address, settlements: [] };
const pda = (name, seed) => PublicKey.findProgramAddressSync([Buffer.from(name), seed], program)[0];
async function rpc(method, params) {
  for (let i = 1; i <= 6; i++) {
    try {
      const r = await fetch("https://api.devnet.solana.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: i, method, params }),
        signal: AbortSignal.timeout(15000),
      });
      if (r.ok) {
        const { result } = await r.json();
        if (result) return result;
      }
    } catch {}
    await new Promise((r) => setTimeout(r, 1000 * i));
  }
  throw Error("No Devnet response for " + method);
}
async function transaction(signature) {
  const tx = await rpc("getTransaction", [
    signature,
    { encoding: "json", commitment: "confirmed", maxSupportedTransactionVersion: 1 },
  ]);
  assert.equal(tx.meta.err, null);
  assert.equal(tx.transaction.signatures[0], signature);
  return tx;
}
async function verify() {
  assert.equal(input.program, idl.address);
  assert.equal(input.sponsorships, 1);
  const sponsor = await transaction(funding.fundSig);
  report.funding = {
    signature: funding.fundSig,
    slot: sponsor.slot,
    payer: sponsor.transaction.message.accountKeys[0],
    lamports: sponsor.meta.preBalances[0] - sponsor.meta.postBalances[0],
    fee: sponsor.meta.fee,
  };
  const addresses = [funding.ataA, funding.ataB];
  function balances(tx, rows, keys) {
    const accounts = [...tx.transaction.message.accountKeys, ...(tx.meta.loadedAddresses?.writable ?? [])];
    return keys.map((key) => {
      const row = rows.find((r) => accounts[r.accountIndex] === key);
      assert(row && row.mint === funding.mint);
      return Number(row.uiTokenAmount.amount);
    });
  }
  let [a, b] = balances(sponsor, sponsor.meta.postTokenBalances, addresses);
  assert.equal(a, 2e9);
  assert.equal(b, 2e9);
  const tables = audit.hands.map((h) => {
    const seed = Buffer.alloc(8);
    seed.writeBigUInt64LE(BigInt(h.table));
    return pda("table", seed);
  });
  const { value } = await rpc("getMultipleAccounts", [
    tables.map((t) => t.toBase58()),
    { encoding: "base64", commitment: "confirmed" },
  ]);
  for (const [i, sample] of audit.hands.entries()) {
    const h = hands[i];
    const table = tables[i],
      vault = pda("vault", table.toBuffer());
    const address = table.toBase58();
    // When the test stopped at showdown, recover the signature independently from the vault.
    const signature = h
      ? new URL(h.href).pathname.split("/").at(-1)
      : (await rpc("getSignaturesForAddress", [vault.toBase58(), { limit: 5 }])).find((r) => !r.err)
          .signature;
    const tx = await transaction(signature);
    assert.equal(value[i].owner, idl.address);
    const t = coder.decode("Table", Buffer.from(value[i].data[0], "base64"));
    assert(t.settled && t.mint.toBase58() === funding.mint);
    assert.equal(t.table_id.toString(), audit.hands[i].table);
    assert.equal(t.is_turbo_replay, sample.mode !== "live");
    if (h) assert.equal(Object.keys(t.outcome_code)[0].toLowerCase(), h.outcome.toLowerCase());
    assert.deepEqual([t.revealed_side_a, t.revealed_side_b], audit.hands[i].revealedSides);
    assert(tx.transaction.message.accountKeys.includes(address));
    assert.equal(tx.meta.logMessages.filter((s) => s.includes("Instruction: SettlePayoutsL1")).length, 1);
    const keys = [...addresses, vault.toBase58()];
    const before = balances(tx, tx.meta.preTokenBalances, keys);
    const after = balances(tx, tx.meta.postTokenBalances, keys);
    const da = Number(t.deposit_a),
      db = Number(t.deposit_b);
    assert.deepEqual(before, [a - da, b - db, da + db]);
    const net = Number(t.payout_a) - da;
    a += net;
    b += Number(t.payout_b) - db;
    assert.equal(net, sample.payoutA - sample.depositA);
    if (h) assert.equal(net, +h.net);
    assert.equal(a + b, 4e9);
    assert.deepEqual(after, [a, b, 0]);
    if (h) assert.deepEqual(after, [+h.balanceA, +h.balanceB, +h.vault]);
    report.settlements.push({
      outcome: Object.keys(t.outcome_code)[0],
      browserReceipt: !!h,
      address,
      signature,
      slot: tx.slot,
      instruction: "SettlePayoutsL1",
      net,
      before,
      after,
      mode: audit.hands[i].mode,
      turbo: t.is_turbo_replay,
      opening: Number(t.start_price_e8),
      closing: Number(t.last_price_e8),
      revealedSides: [t.revealed_side_a, t.revealed_side_b],
    });
    console.log(i, sample.mode, tx.slot, after);
  }
  fs.writeFileSync(file + ".proof.json", JSON.stringify(report, null, 2) + "\n");
}
verify();
