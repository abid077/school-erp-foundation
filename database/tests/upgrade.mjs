import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

// Run just before 017. Confirm that real pre-change requests and their
// immutable results still work after the upgrade, including a reversed receipt.
export async function upgradeFixture({ createBooks, snapshot }) {
  const { call } = await createBooks("Upgrade fixture", "2026-04-01");
  const { number: customer } = await call("customer", { name: "Existing buyer" });
  const invoice = await call("post", {
    kind: "Invoice",
    customer,
    memo: "Legacy invoice",
    date: "2026-04-02",
    request: randomUUID(),
    lines: [{ account: "410100", amount: 15000 }],
  });
  const p = {
    kind: "Receipt",
    reference: invoice.number,
    amount: 6000,
    account: "B-110200",
    memo: "Settlement",
    date: "2026-04-03",
    request: randomUUID(),
  };
  const receipt = await call("post", p);
  const error = await call("post", {
    ...p,
    request: randomUUID(),
    amount: 4000,
    memo: "Other settlement",
  });
  await call("post", {
    kind: "Reversal",
    reference: error.number,
    request: randomUUID(),
    date: "2026-04-04",
    memo: "Void other settlement",
  });
  const before = await snapshot();
  return async function verify() {
    const after = await snapshot();
    for (const table of Object.keys(before).filter((n) => n !== "posting_rules"))
      assert.ok(before[table] === after[table], "Unexpected historical change to " + table);
    assert.deepEqual(await call("post", p), receipt);
    const current = await call("workspace");
    const inv = current.documents.find((d) => d.number === invoice.number);
    assert.equal(inv.remaining, 9000);
    assert.equal(inv.allocations.length, 3);
    assert.equal(current.rules.independent_review, false);
    const request = {
      request: randomUUID(),
      undoes: "posting/" + receipt.number,
      date: "2026-04-05",
      reason: "Unmatch legacy payment",
    };
    await call("application", request);
    assert.equal(
      (await call("workspace")).documents.find((d) => d.number === invoice.number).remaining,
      15000,
    );
    for (const through of ["2026-04-03", "2026-04-04", "2026-04-05"]) {
      const review = await call("book_review", { through });
      assert.equal(review.can_close, true, JSON.stringify(review));
      assert.equal(
        review.controls.find((row) => row.code === "110300").outstanding,
        { "2026-04-03": 5000, "2026-04-04": 9000, "2026-04-05": 15000 }[through],
      );
    }
    const last = await call("book_review", { through: "2027-03-31" });
    await call("lock", { starts: "2026-04-01", closed: true, review: last });
    await assert.rejects(
      call("application", {
        request: randomUUID(),
        date: "2026-04-06",
        amount: 1000,
        invoice: invoice.number,
        source: receipt.number,
        reason: "Locked",
      }),
      /open accounting period/,
    );
    console.log(
      "PASS populated 016 upgrade, legacy replay, historical unapplication and closed-period protection",
    );
  };
}
