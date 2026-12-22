import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
const day = "2026-04-03";
const journal = (memo, amount) => ({
  kind: "Journal",
  memo,
  date: day,
  request: randomUUID(),
  lines: [
    { account: "510200", amount, side: "Debit" },
    { account: "B-110200", amount, side: "Credit" },
  ],
});
const simultaneous = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
async function onlyOne(requests, pattern) {
  const results = await Promise.allSettled(requests);
  const wins = results.filter((r) => r.status === "fulfilled");
  assert.equal(wins.length, 1, JSON.stringify(results));
  for (const r of results.filter((r) => r.status === "rejected"))
    assert.match(r.reason.message, pattern);
  return wins[0].value;
}
export async function raceAndRollback({ db, createBooks, snapshot }) {
  const { call, id } = await createBooks("Concurrency", "2026-04-01");
  const p = journal("Repeated delivery", 10001);
  // Hold the same company row until eight real client backends are waiting.
  let waiting;
  const held = await db.reserve();
  try {
    await held`begin`;
    await held`select id from school.companies where id=${id} for update`;
    waiting = simultaneous(8, () => call("post", p));
    const deadline = Date.now() + 15000;
    let count = 0;
    do {
      await held`select pg_stat_clear_snapshot()`;
      const [stats] =
        await held`select count(*)::int as blocked from pg_stat_activity where application_name='finance_test' and wait_event_type='Lock' and pid<>pg_backend_pid()`;
      count = stats.blocked;
      if (count < 8) await new Promise((r) => setTimeout(r, 20));
    } while (count < 8 && Date.now() < deadline);
    assert.equal(count, 8);
  } finally {
    await held`rollback`;
    held.release();
  }
  const replies = await waiting;
  assert.ok(replies.every((r) => r.number === "GJ-000001"));
  assert.equal((await call("workspace")).documents.length, 1);
  const seq = await simultaneous(12, (i) => call("post", journal("Parallel expense " + i, i + 1)));
  assert.deepEqual(
    seq.map((r) => r.number).sort(),
    Array.from({ length: 12 }, (_, i) => "GJ-" + String(i + 2).padStart(6, "0")),
  );
  const { number: customer } = await call("customer", { name: "Test debtor" });
  const invoice = async (memo, amount) =>
    (
      await call("post", {
        kind: "Invoice",
        memo,
        date: day,
        request: randomUUID(),
        customer,
        lines: [{ account: "410100", amount }],
      })
    ).number;
  const first = await invoice("Customer balance", 10000);
  const receipt = await onlyOne(
    [1, 2].map((i) =>
      call("post", {
        kind: "Receipt",
        date: day,
        request: randomUUID(),
        account: "110100",
        reference: first,
        amount: 7000,
        memo: "Receipt " + i,
      }),
    ),
    /Invoice unavailable/,
  );
  await onlyOne(
    [1, 2].map((i) =>
      call("post", {
        kind: "Reversal",
        date: day,
        request: randomUUID(),
        reference: receipt.number,
        memo: "Return " + i,
      }),
    ),
    /already reversed/,
  );
  const second = await invoice("Other balance", 8000);
  const { number: source } = await call("post", {
    kind: "Journal",
    trade_type: "Advance",
    journal_party: "Customer",
    party_no: customer,
    party_side: "Credit",
    account: "110100",
    amount: 8000,
    memo: "Cash advance",
    date: day,
    request: randomUUID(),
  });
  const applied = await onlyOne(
    [first, second].map((invoice) =>
      call("application", {
        invoice,
        source,
        date: day,
        amount: 8000,
        reason: "Apply deposit",
        request: randomUUID(),
      }),
    ),
    /exceeds available balance/,
  );
  await onlyOne(
    [1, 2].map((i) =>
      call("application", {
        undoes: applied.id,
        date: day,
        reason: "Correct match " + i,
        request: randomUUID(),
      }),
    ),
    /already undone/,
  );
  const batch = {
    id: randomUUID(),
    revision: 0,
    payload: {
      kind: "Journal",
      style: "Vouchers",
      title: "Atomicity",
      memo: "Expense vouchers",
      date: day,
      rows: [
        { type: "G/L Account", account: "510200", bal: "B-110200", side: "Debit", amount: 1200 },
        { type: "G/L Account", account: "510300", bal: "110100", side: "Debit", amount: 1800 },
      ],
    },
  };
  await call("batch_save", batch);
  const params = { id: batch.id, revision: 1 };
  const preview = (await call("batch_preview", params)).items;
  const before = await snapshot();
  // Final comparison is after both documents, bank lines, receipts, links
  // and audit events have been written in the transaction.
  const stale = structuredClone(preview);
  stale[1].amount += 1;
  await assert.rejects(
    call("batch_post", { ...params, preview: stale }),
    /Posting details changed/,
  );
  assert.deepEqual(await snapshot(), before);
  const batches = await simultaneous(4, () => call("batch_post", { ...params, preview }));
  for (const r of batches) assert.deepEqual(r, batches[0]);
  const review = await call("book_review", { through: day });
  assert.equal(review.can_close, true, JSON.stringify(review));
  const [numbers] =
    await db`select count(*)::int n,count(distinct entry_no)::int distinct_n,max(entry_no)::int last from school.entry_registry where company=${id}`;
  assert.equal(numbers.n, numbers.distinct_n);
  assert.equal(numbers.n, numbers.last);
  console.log(
    "PASS 8 blocked retries, 12 concurrent journals, racing settlements, reversals, applications, unapplications, 4 batch retries and full rollback",
  );
  return {
    replay: async () => {
      assert.deepEqual(await call("post", p), replies[0]);
      assert.deepEqual(await call("book_review", { through: day }), review);
      const next = await call("post", journal("After restore", 58));
      assert.equal(next.number, "GJ-000017");
    },
  };
}
