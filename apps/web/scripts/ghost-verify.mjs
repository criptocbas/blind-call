// Read-only confirmation of browser settlement links and token accounting.
import fs from "node:fs";
import assert from "node:assert/strict";
for (const file of process.argv.slice(2)) {
  const { hands } = JSON.parse(fs.readFileSync(file));
  const results = [];
  let balance = 2_000_000_000;
  for (const hand of hands) {
    const signature = new URL(hand.href).pathname.split("/").at(-1);
    let result;
    for (let n = 1; n <= 5 && !result; n++) {
      const response = await fetch("https://api.devnet.solana.com", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: n,
          method: "getTransaction",
          params: [signature, { commitment: "confirmed", maxSupportedTransactionVersion: 1 }],
        }),
      });
      if (response.ok) result = (await response.json()).result;
      if (!result) await new Promise((resolve) => setTimeout(resolve, 1500 * n));
    }
    assert(result, signature);
    const { meta, slot } = result;
    assert.equal(meta.err, null);
    assert(meta.logMessages.some((line) => line.includes("Instruction: SettlePayoutsL1")));
    assert.equal(hand.via, "magic_action");
    const amounts = (rows) => rows.map((row) => Number(row.uiTokenAmount.amount)).sort((a, b) => a - b);
    const before = amounts(meta.preTokenBalances);
    const after = amounts(meta.postTokenBalances);
    balance += Number(hand.net);
    assert.equal(balance, Number(hand.balanceA));
    assert.equal(4e9 - balance, Number(hand.balanceB));
    assert.equal(Number(hand.vault), 0);
    assert.deepEqual(
      after,
      [0, balance, 4e9 - balance].sort((a, b) => a - b),
    );
    assert.equal(
      before.reduce((sum, v) => sum + v, 0),
      4e9,
    );
    results.push({ signature, slot, instruction: "SettlePayoutsL1", before, after });
    console.log(hand.mode, slot, after);
  }
  fs.writeFileSync(file + ".l1.json", JSON.stringify(results, null, 2));
}
