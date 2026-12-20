import {describe,expect,it} from "vitest";
import {ageInvoices,reconcile} from "./trade";
import {balances,type Posted} from "./model";

const bill = {
  number:"PI-1",kind:"Purchase",posting_date:"2026-01-01",due_date:"2026-01-10",
  vendor:"VEN-1",amount:10000,remaining:10000,control:"210100",movement:-10000,
  lines:[{account:"510100",paise:10000},{account:"210100",paise:-10000}],
} as Posted;
const payment = {...bill,number:"PAY-1",kind:"Payment",posting_date:"2026-01-15",
  applies_to:bill.number,amount:6000,movement:6000,remaining:null,
  lines:[{account:"210100",paise:6000},{account:"110200",paise:-6000}],
} as Posted;
const undo = {...bill,number:"REV-1",kind:"Reversal",posting_date:"2026-02-04",
  amount:6000,movement:-6000,remaining:null,reverses:payment.number,
  lines:payment.lines.map(l=>({...l,paise:-l.paise})),
} as Posted;
const control={name:"Trade payables",code:"210100",purpose:"Payable",category:"Liability"};

describe("Trade subledgers",()=>{
 it("ages invoices as of the cutoff even after later reversal",()=>{
   expect(ageInvoices([bill,payment,undo],"2026-01-09")[0]).toMatchObject({amount:10000,bucket:0});
   expect(ageInvoices([bill,payment,undo],"2026-01-30")[0]).toMatchObject({amount:4000,bucket:1});
   expect(ageInvoices([bill,payment,undo],"2026-02-15")[0]).toMatchObject({amount:10000,bucket:2});
 });
 it("ties open payables to both movements and the G/L",()=>{
  expect(reconcile([control],[bill,payment,undo])[0]).toMatchObject({gl:10000,subledger:10000,outstanding:10000,exceptions:[]});
  expect(balances([bill,payment],"110300").vendors.get("VEN-1")).toBe(4000);
 });
 it("does not hide offsetting historical control postings",()=>{
  const legacy={ ...bill,control:null,movement:null,vendor:null,lines:[{account:"210100",paise:10000}]};
  const negative={...legacy,lines:[{account:"210100",paise:-10000}]};
  expect(reconcile([control],[legacy,negative])[0]?.exceptions).toHaveLength(2);
 });
});

it("keeps a direct credit separate from a vendor debit on the same account until reversal", () => {
  const entry: Posted = {
    ...bill, kind: "Journal", number: "J1", remaining: null, movement: 10000,
    lines: [
      { account: "210100", paise: -10000, direct_control: true },
      { account: "210100", paise: 10000 },
    ],
  };
  expect(balances([entry], "110300").vendors.get("VEN-1")).toBe(-10000);
  expect(reconcile([control], [entry])[0]).toMatchObject({
    gl: 0, subledger: -10000, adjustments: -10000, exceptions: [entry],
  });
  const reverse: Posted = {
    ...entry, kind: "Reversal", number: "R1", reverses: "J1", movement: -10000,
    lines: entry.lines.map(l => ({ ...l, paise: -l.paise })),
  };
  const pair = [{ ...entry, reversed_by: reverse.number }, reverse];
  expect(reconcile([control], pair)[0]).toMatchObject({
    gl: 0, subledger: 0, adjustments: 0, exceptions: [], cancelled: pair,
  });
  expect(reconcile([control], [entry, { ...reverse, vendor: "VEN-2" }])[0]?.exceptions).toHaveLength(2);
});
