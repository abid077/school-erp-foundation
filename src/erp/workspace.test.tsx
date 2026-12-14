import {act} from "react";
import {createRoot} from "react-dom/client";
import {expect,it,vi} from "vitest";
import {RoleCenter} from "./workspace";
import {call,type Workspace,type Posted} from "./model";

vi.mock("./model",async (original)=>({
 ...(await original<typeof import("./model")>()),call:vi.fn()
}));

const bill:Posted={
 number:"PI-1",kind:"Purchase",branch:"MAIN",memo:"Electricity",posting_date:"2026-01-01",
 posted_at:"2026-01-01T12:00:00Z",due_date:"2026-01-07",applies_to:null,reverses:null,reversed_by:null,
 vendor:"VEN-1",student:null,posting_group:"TRADE-AP",control:"210100",movement:-10000,amount:10000,remaining:10000,
 lines:[{account:"510300",paise:10000},{account:"210100",paise:-10000}]
};
const books:Workspace={
 role:"Owner",branches:[{code:"MAIN",name:"Main"}],documents:[bill],students:[],periods:[],series:[],members:[],fees:[],
 accounts:[{code:"110300",name:"Receivables",category:"Asset",purpose:"Receivable"},
 {code:"210100",name:"Vendor payables",category:"Liability",purpose:"Payable"},
 {code:"510300",name:"Utilities",category:"Expense",purpose:"General"}],
 groups:[{code:"TRADE-AP",account:"210100",name:"Trade payables",party:"Vendor"}],
 vendors:[{number:"VEN-1",name:"Power Supply",terms:6,posting_group:"TRADE-AP"}]
};
it("drills from overdue vendor bills to the vendor card, purchase and payment journal",async()=>{
 vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
 vi.useFakeTimers({toFake:["Date"]});
 vi.setSystemTime(new Date("2026-01-21T12:00:00Z"));
 Object.assign(HTMLDialogElement.prototype,{showModal(){},close(){}});
 vi.mocked(call).mockResolvedValue(books);
 const host=document.createElement("div");
 document.body.append(host);
 const root=createRoot(host);
 async function click(selector:string,name:string){
   const button=Array.from(host.querySelectorAll<HTMLButtonElement>(selector)).find(el=>el.textContent?.includes(name));
   expect(button, name).toBeTruthy();
   await act(async()=>button!.click());
 }
 try{
   await act(async()=>root.render(<RoleCenter company={{id:"school",name:"School"}} userName="Finance" userId="1"/>));
   await click(".activityTile","Overdue Bills");
   expect(host.querySelector(".ledgerScroll")?.textContent).toContain("Power Supply");
   await click("tbody button","VEN-1");
   expect(host.querySelector("dialog")?.textContent).toContain("Trade payables");
   await click("dialog tbody button","PI-1");
   await click("dialog footer button","Pay Vendor");
   expect(host.querySelector<HTMLInputElement>('input[name="amount"]')?.value).toBe("100.00");
 }finally{
   await act(async()=>root.unmount());host.remove();vi.useRealTimers();vi.unstubAllGlobals();
 }
});