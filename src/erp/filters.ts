// Text filters support alternatives, wildcards and exclusion. Numeric filters
// are entered in rupees and compared against ledger lines in whole paise.
export function matches(value:string|number,filter:string,cash=false){
 const raw=String(value).toLocaleLowerCase();
 if(!filter.trim())return true;
 return filter.split("|").some(part=>{
  const term=part.trim().toLocaleLowerCase();
  if(!term)return false;
  const op=term.match(/^(<>|>=|<=|>|<|=)/)?.[0]??"";
  const needle=term.slice(op.length).trim();
  if(cash){
   const toPaise=(s:string)=>{
    const n=s.replaceAll(",","").trim();
    return /^-?\d+(\.\d{1,2})?$/.test(n)?Math.round(Number(n)*100):NaN;
   };
   const amount=Number(value);
   if(needle.includes("..")){
    const [lo,hi,...more]=needle.split("..");
    return !more.length&&(!lo||amount>=toPaise(lo))&&(!hi||amount<=toPaise(hi));
   }
   const p=toPaise(needle);
   return Number.isFinite(p)&&(op===">"?amount>p:op===">="?amount>=p:op==="<"?amount<p:op==="<="?amount<=p:op==="<>"?amount!==p:amount===p);
  }
  if(op==="=")return raw===needle;
  if(op==="<>")return raw!==needle;
  if(!needle.includes("*"))return raw.includes(needle);
  const pieces=needle.split("*");
  if(!raw.startsWith(pieces[0]!)||!raw.endsWith(pieces.at(-1)!))return false;
  let idx=0;
  for(const piece of pieces){
   idx=raw.indexOf(piece,idx);
   if(idx===-1)return false;
   idx+=piece.length;
  }
  return true;
 });
}
