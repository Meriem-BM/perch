// A local page where the owner signs the setup transactions in MetaMask. Served on 127.0.0.1 only.

import type { Address } from "viem";

import type { OwnerTx } from "@perch/ens";

export function signingPage(name: string, owner: Address, txs: readonly OwnerTx[]): string {
  return `<!doctype html><meta charset="utf-8"><title>${name} owner setup</title>
<style>body{font:15px system-ui;max-width:720px;margin:40px auto;padding:0 16px}button{font:inherit;padding:8px 14px;margin:6px 0}code{font-size:12px;word-break:break-all}.s{color:#555}</style>
<h1>${name} owner setup</h1>
<p class="s">Sepolia only. Each button asks MetaMask to sign one transaction from ${owner}. Nothing else is signed.</p>
<div id="steps"></div><p id="log"></p>
<script>
const OWNER=${JSON.stringify(owner.toLowerCase())}, TXS=${JSON.stringify(txs)};
const log=(m)=>document.getElementById("log").textContent=m;
async function send(i){
  if(!window.ethereum) return log("MetaMask not found");
  const chain=await ethereum.request({method:"eth_chainId"});
  if(chain!=="0xaa36a7"){try{await ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:"0xaa36a7"}]})}catch(e){return log("Switch MetaMask to Sepolia")}}
  const [from]=await ethereum.request({method:"eth_requestAccounts"});
  if(from.toLowerCase()!==OWNER) return log("Connected "+from+"; switch MetaMask to the owner account "+OWNER);
  try{const h=await ethereum.request({method:"eth_sendTransaction",params:[{from,to:TXS[i].to,data:TXS[i].data}]});
    document.getElementById("h"+i).innerHTML='<a target=_blank href="https://sepolia.etherscan.io/tx/'+h+'">'+h+'</a>';log("Sent. Wait for it to confirm before the next step.")}
  catch(e){log(e.message)}
}
document.getElementById("steps").innerHTML=TXS.map((t,i)=>'<h3>Step '+(i+1)+'</h3><p>'+t.title+'</p><p class=s>to <code>'+t.to+'</code></p><button onclick="send('+i+')">Sign step '+(i+1)+' in MetaMask</button><p id="h'+i+'"></p>').join("");
</script>`;
}
