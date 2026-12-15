import {matches} from "./filters";
import {expect,it} from "vitest";
import {calculate} from "./reports";
import type {Posted,Account} from "./model";

const accounts:Account[]=["Asset","Liability","Fund","Income","Expense"].map((category,i)=>({
 category,name:category,code:String(i),purpose:i===0?"Bank":"General"
}));
function doc(posting_date:string,dr:string,cr:string,amount:number){
 return {posting_date,lines:[{account:dr,paise:amount},{account:cr,paise:-amount}]} as Posted;
}
const docs=[
 doc("2025-03-31","0","2",50000),
 doc("2025-04-01","0","3",30000),
 doc("2025-04-30","4","1",10000),
 doc("2025-05-01","1","0",10000),
 doc("2025-06-01","3","0",30000),
];
it("carries opening funds into the trial balance and includes both cutoff days",()=>{
 const r=calculate(accounts,docs,"2025-04-01","2025-04-30");
 expect(r.liquid[0]).toMatchObject({opening:50000,dr:30000,cr:0,change:30000,closing:80000});
 expect(r.income).toBe(30000);
 expect(r.expenses).toBe(10000);
 expect(r.assets).toBe(80000);
 expect(r.funding).toBe(r.assets);
 expect(r.all.reduce((s,a)=>s+a.change,0)).toBe(0);
});
it("keeps prior earnings when a later payment clears payables",()=>{
 const r=calculate(accounts,docs,"2025-05-01","2025-05-31");
 expect(r.income-r.expenses).toBe(0);
 expect(r.retained).toBe(20000);
 expect(r.funding).toBe(70000);
 expect(r.assets).toBe(r.funding);
});
it("includes the reversing lines on the reversal date",()=>{
 const r=calculate(accounts,docs,"2025-06-01","2025-06-01");
 expect(r.retained).toBe(-10000);
 expect(r.income).toBe(-30000);
 expect(r.assets).toBe(40000);
 expect(r.assets).toBe(r.funding);
});

it("filters exact amounts, ranges and comparisons in rupees",()=>{
 expect(matches(150031,"1,500..1500.31",true)).toBe(true);
 expect(matches(150031,">1500.31",true)).toBe(false);
 expect(matches(-3001,"<=-30",true)).toBe(true);
 expect(matches(0,"<>0",true)).toBe(false);
});
it("can include several document series or exclude an exact value",()=>{
 expect(matches("INV-000045","inv*|REC*")).toBe(true);
 expect(matches("PI-000045","INV*|REC*")).toBe(false);
 expect(matches("Credit","<>credit")).toBe(false);
});
