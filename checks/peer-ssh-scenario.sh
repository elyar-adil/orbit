# Sourced by the full and targeted SSH fixtures after node/primary setup.
# Explicit source owner/recipient owner pairing. The actual source uses the
# same registered Bot ID as both SSH nodes, but no local actor is mistaken for
# a foreign sender. Only fixture data crosses the real SSH connection.
peer_state="$temp/peer-source-state"
peer_root="$temp/peer-source-repo"
mkdir "$peer_root" "$temp/peer-bin" "$temp/peer-loss-bin"
git -C "$peer_root" init -q --initial-branch=main
git -C "$peer_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm base
cat > "$temp/peer-bin/opencode" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process");
const uwa=(...args)=>JSON.parse(cp.execFileSync("uwa",args,{encoding:"utf8"}));
let prompt="";
process.stdin.setEncoding("utf8").on("data",v=>prompt+=v).on("end",()=>{
  const route=JSON.parse(fs.readFileSync("route.json"));
  if(!prompt.includes("approved peer routes"))throw Error("scoped route guide missing");
  const listed=uwa("peer","routes");
  if(listed.length!==1||listed[0].id!==route.id||listed[0].target||listed[0].privateKey)throw Error("route access wrong");
  if(prompt.includes("CROSS_WAIT_FIRST")){
    const first=JSON.parse(fs.readFileSync("sent-FIRST.json"));
    const receipt=uwa("peer","wait",first.id);
    fs.writeFileSync("wait-FIRST.json",JSON.stringify(receipt));
    console.log(JSON.stringify({type:"text",sessionID:"peer-source",part:{text:receipt.receipt.result}}));
    return;
  }
  const suffix=prompt.match(/CROSS_SEND_([A-Z]+)/)[1],body="PEER_CROSS_"+suffix,key="cross-"+suffix;
  const m=uwa("peer","send",route.id,"--body",body,"--key",key);
  if(uwa("peer","send",route.id,"--body",body,"--key",key).id!==m.id)throw Error("duplicate peer send");
  fs.writeFileSync("sent-"+suffix+".json",JSON.stringify(m));
  console.log(JSON.stringify({type:"text",sessionID:"peer-source",part:{text:"Tracked "+m.id}}));
});
NODE
chmod 700 "$temp/peer-bin/opencode"
cat > "$temp/peer-loss-bin/ssh" <<'NODE'
#!/usr/bin/env node
const fs=require("node:fs"),cp=require("node:child_process"),path=require("node:path");
const input=fs.readFileSync(0);let q={};try{q=JSON.parse(input)}catch{}
const deliver=q.method==="rpc"&&q.argv?.[0]==="peer"&&q.argv?.[1]==="deliver";
const dir=process.env.UWA_PEER_FIXTURE;
let packet;
if(deliver){
  packet=JSON.parse(q.argv.find(x=>x.startsWith("--packet-json=")).slice(14));
  // Capture actual outbound SSH stdin before the account sees it. Only
  // opaque ciphertext, random route/message IDs and ephemeral public data
  // may cross the boundary; names, paths, body and signatures are sealed.
  const keys=Object.keys(packet).sort().join(",");
  if(keys!=="ciphertext,ephemeralPublic,id,iv,routeId,tag,version"||
      input.includes("PEER_CROSS_")||input.includes("PeerSource")||input.includes("peer-source-repo")||input.includes("primary workspace")){
    process.stderr.write("plaintext peer envelope reached SSH transport\n");process.exit(91);
  }
  fs.writeFileSync(path.join(dir,"packet-"+packet.id+".json"),JSON.stringify(packet));
  if(!fs.existsSync(path.join(dir,"peer-online"))){
    fs.writeFileSync(path.join(dir,"peer-offline-attempt"),"offline");
    process.stderr.write("fixture peer SSH unavailable before submission\n");process.exit(255);
  }
}
const result=cp.spawnSync("/usr/bin/ssh",process.argv.slice(2),{input,maxBuffer:4*1024*1024});
if(deliver&&result.status===0&&!fs.existsSync(path.join(dir,"peer-lost-ack"))){
  const response=JSON.parse(result.stdout.toString());
  if(response.value?.result?.state==="accepted"){
    if(!fs.existsSync(path.join(dir,"peer-forged-ack"))){
      fs.writeFileSync(path.join(dir,"peer-forged-ack"),response.value.result.id);
      // The forged result carries the authentic MAC for a different state.
      // It cannot finalize the sender's durable outbox.
      response.value.result.state="completed";response.value.result.result="FORGED ACK";
      process.stdout.write(JSON.stringify(response));process.exit(0);
    }
    fs.writeFileSync(path.join(dir,"peer-lost-ack"),response.value.result.id);
    process.stderr.write("fixture lost peer receipt after actual acceptance\n");process.exit(255);
  }
}
process.stdout.write(result.stdout||"");process.stderr.write(result.stderr||"");process.exit(result.status??1);
NODE
chmod 700 "$temp/peer-loss-bin/ssh"
peercli() { UWA_STATE_DIR="$peer_state" UWA_PEER_FIXTURE="$temp" PATH="$temp/peer-loss-bin:$temp/peer-bin:$PATH" node cli.cjs "$@"; }
UWA_STATE_DIR="$peer_state" node -e 'require("./service.cjs").service("bot.import",{profiles:[{id:process.argv[1],name:"PeerSource",agent:"opencode",inboxRoot:process.argv[2]}]})' "$bot" "$peer_root"
peercli session primary "$bot" --root "$peer_root" > "$temp/peer-source-primary"
python3 - "$temp" "$peer_root" "$primary_root" "$remote_node" "$bot" "$primary_id" <<'PYCODE'
import json,sys,subprocess
from pathlib import Path
p=Path(sys.argv[1]);src=json.loads((p/"peer-source-primary").read_text())
def bound(root,node,bot,primary):
    return dict(nodeId=node,root=root,repoRoot=root,base=subprocess.check_output(["git","-C",root,"rev-parse","HEAD"],text=True).strip(),branch="main",botId=bot,primaryId=primary)
q=dict(source=bound(sys.argv[2],src["nodeId"],src["botId"],src["id"]),destination=bound(sys.argv[3],sys.argv[4],sys.argv[5],sys.argv[6]),target="uwa-ci")
(p/"peer-offer.json").write_text(json.dumps(q))
PYCODE
peercli peer offer --route-json="$(cat "$temp/peer-offer.json")" > "$peer_root/route.json"
route_id=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$peer_root/route.json")
if node cli.cjs peer authorize --route-json="$(cat "$peer_root/route.json")" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-wrong-authorize"; then
  echo "Wrong node authorized foreign peer route"; exit 1
fi
# A different, genuine SSH endpoint even gets a route with the same
# random route ID but its own primary and X25519 key. It cannot decrypt the
# ciphertext encrypted to the intended recipient.
node cli.cjs bot update "$bot" --inbox-root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-foreign-bot"
python3 - "$peer_root/route.json" "$temp/primary-node2" "$temp/peer-foreign-route.json" <<'PYCODE'
import json,sys
from pathlib import Path
q=json.loads(Path(sys.argv[1]).read_text());p=json.loads(Path(sys.argv[2]).read_text())["result"]
q["destination"]["nodeId"]=p["nodeId"];q["destination"]["primaryId"]=p["id"]
Path(sys.argv[3]).write_text(json.dumps(q))
PYCODE
node cli.cjs peer authorize --route-json="$(cat "$temp/peer-foreign-route.json")" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-foreign-approval"
node cli.cjs peer authorize --route-json="$(cat "$peer_root/route.json")" --ssh uwa-ci --node "$remote_node" > "$temp/peer-authorized"
# Read the receiver's key fingerprint independently through the direct
# disposable fixture owner state, not from the SSH approval response.
recipient_fp=$(HOME="$temp/home" node -e 'const r=require("./service.cjs").service("peer.routes").find(r=>r.id===process.argv[1]);console.log(r.recipientKeyFingerprint)' "$route_id")
if peercli peer activate --route-json="$(cat "$temp/peer-foreign-approval")" --fingerprint "$recipient_fp" > "$temp/peer-wrong-activation"; then
  echo "Source activated encryption key from a different recipient"; exit 1
fi
if peercli peer activate --route-json="$(cat "$temp/peer-authorized")" --fingerprint "$(printf '%064d' 0)" > "$temp/peer-bad-fingerprint"; then
  echo "Source activated encryption key without correct verified fingerprint"; exit 1
fi
grep -q 'fingerprint required' "$temp/peer-bad-fingerprint"
peercli peer activate --route-json="$(cat "$temp/peer-authorized")" --fingerprint "$recipient_fp" > "$temp/peer-activated"
node cli.cjs service stop --ssh uwa-ci >/dev/null
peercli bot start "$bot" --root "$peer_root" --prompt CROSS_SEND_FIRST --background --key cross-first-task > "$temp/peer-source-first"
for i in $(seq 1 100); do [[ -s "$peer_root/sent-FIRST.json" && -f "$temp/peer-offline-attempt" ]] && break; sleep .2; done
test -s "$peer_root/sent-FIRST.json"; test -f "$temp/peer-offline-attempt"
first_peer=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$peer_root/sent-FIRST.json")
first_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/peer-source-first")
for i in $(seq 1 80); do peercli task get "$first_task" > "$temp/peer-source-first-final"; grep -q '"state":"completed"' "$temp/peer-source-first-final" && break; sleep .2; done
grep -q '"state":"completed"' "$temp/peer-source-first-final"
peercli peer get "$first_peer" > "$temp/peer-offline"
grep -q '"state":"pending"' "$temp/peer-offline"
peercli service stop >/dev/null
touch "$temp/peer-online"
peercli service start >/dev/null
for i in $(seq 1 150); do [[ -s "$temp/peer-lost-ack" ]] && break; sleep .2; done
test "$(cat "$temp/peer-lost-ack")" = "$first_peer"
test "$(cat "$temp/peer-forged-ack")" = "$first_peer"
# Destination daemon is still offline. A real accepted message is durable,
# and the lost receipt is reconciled by retrying the exact signed packet.
for i in $(seq 1 100); do peercli peer get "$first_peer" > "$temp/peer-accepted"; grep -q '"state":"accepted"' "$temp/peer-accepted" && break; sleep .2; done
grep -q '"state":"accepted"' "$temp/peer-accepted"
test ! -e "$primary_root/peer-order"
node cli.cjs service start --ssh uwa-ci >/dev/null
for i in $(seq 1 100); do peercli peer get "$first_peer" > "$temp/peer-completed"; grep -q '"state":"completed"' "$temp/peer-completed" && break; sleep .2; done
grep -q '"state":"completed"' "$temp/peer-completed"
peercli bot start "$bot" --root "$peer_root" --prompt CROSS_WAIT_FIRST --background --key cross-wait-task > "$temp/peer-wait-task"
wait_task=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$temp/peer-wait-task")
for i in $(seq 1 80); do peercli task get "$wait_task" > "$temp/peer-wait-final"; grep -q '"state":"completed"' "$temp/peer-wait-final" && break; sleep .2; done
grep -q '"state":"completed"' "$temp/peer-wait-final"
test "$(cat "$primary_root/peer-order")" = PEER_CROSS_FIRST
python3 - "$temp" "$first_peer" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);packet=json.loads((p/("packet-"+sys.argv[2]+".json")).read_text())
cipher=packet["ciphertext"];packet["ciphertext"]=("1" if cipher[0]=="0" else "0")+cipher[1:]
(p/"peer-forged.json").write_text(json.dumps(packet))
PYCODE
if node cli.cjs peer deliver --packet-json="$(cat "$temp/peer-forged.json")" --ssh uwa-ci --node "$remote_node" > "$temp/peer-forged-result"; then
  echo "Tampered peer ciphertext accepted"; exit 1
fi
grep -q 'encryption/authentication invalid' "$temp/peer-forged-result"
if node cli.cjs peer deliver --packet-json="$(cat "$temp/packet-$first_peer.json")" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-foreign-delivery"; then
  echo "Foreign node decrypted peer envelope"; exit 1
fi
grep -q 'encryption/authentication invalid' "$temp/peer-foreign-delivery"
node cli.cjs peer deliver --packet-json="$(cat "$temp/packet-$first_peer.json")" --ssh uwa-ci-alias --node "$remote_node" > "$temp/peer-replay"
# Simulate a restored/out-of-sync source DB that re-signs the same route/key
# with a new UUID. Use only the disposable fixture signing key and never log it.
node - "$first_peer" "$peer_state/state.sqlite" <<'NODE' > "$temp/peer-alternate.json"
const {DatabaseSync}=require("node:sqlite"),{randomUUID,sign}=require("node:crypto"),{sealPacket}=require("./peers.cjs");
const db=new DatabaseSync(process.argv[3],{readOnly:true});
const p=JSON.parse(db.prepare("SELECT packet FROM peer_outbox WHERE id=?").get(process.argv[2]).packet);
const keys=db.prepare("SELECT privateKey,recipientPublicKey FROM peer_routes WHERE id=?").get(p.envelope.routeId);
p.envelope.id=randomUUID();
p.signature=sign(null,Buffer.from(JSON.stringify(p.envelope)),keys.privateKey).toString("hex");
db.close();console.log(JSON.stringify(sealPacket(p,keys.recipientPublicKey).sealed));
NODE
if node cli.cjs peer deliver --packet-json="$(cat "$temp/peer-alternate.json")" --ssh uwa-ci --node "$remote_node" > "$temp/peer-alternate-result"; then
  echo "Valid signature with reused key and new UUID was admitted twice"; exit 1
fi
grep -q 'key already reserved' "$temp/peer-alternate-result"
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci --node "$remote_node" > "$temp/peer-main"
node cli.cjs session primary "$bot" --root "$primary_root" --ssh uwa-ci-2 --node "$remote_node2" > "$temp/peer-other-main"
python3 - "$temp" "$peer_root" "$primary_id" "$first_task" "$remote_node" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);a=json.loads((p/"peer-completed").read_text());main=json.loads((p/"peer-main").read_text())["result"]
r=json.loads((p/"peer-replay").read_text())["result"]
assert a["receipt"]==r and r["primarySessionId"]==sys.argv[3] and r["state"]=="completed"
assert r["result"]=="CROSS_REPLY_PEER_CROSS_FIRST"
assert a["senderTaskId"]==sys.argv[4] and r["source"]["nodeId"]!=r["destination"]["nodeId"]==sys.argv[5]
assert json.loads((Path(sys.argv[2])/"wait-FIRST.json").read_text())["receipt"]==r
messages=[m for m in main["messages"] if m.get("peerSource")]
assert len(messages)==1 and messages[0]["id"]==a["id"] and messages[0]["taskId"]==r["taskId"]
assert messages[0]["peerSource"]["botId"]==main["botId"] and messages[0]["senderId"]!=main["botId"]
assert not json.loads((p/"peer-other-main").read_text())["result"]["messages"]
PYCODE
# Accept a second envelope while the recipient daemon is unavailable;
# changing actual Git HEAD before execution must permanently fail the lane.
node cli.cjs service stop --ssh uwa-ci >/dev/null
peercli bot start "$bot" --root "$peer_root" --prompt CROSS_SEND_STALE --background --key cross-stale-task > "$temp/peer-source-stale"
for i in $(seq 1 100); do [[ -s "$peer_root/sent-STALE.json" ]] && break; sleep .2; done
stale_peer=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$peer_root/sent-STALE.json")
for i in $(seq 1 100); do peercli peer get "$stale_peer" > "$temp/peer-stale-accepted"; grep -q '"state":"accepted"' "$temp/peer-stale-accepted" && break; sleep .2; done
grep -q '"state":"accepted"' "$temp/peer-stale-accepted"
peer_base=$(git -C "$primary_root" rev-parse HEAD)
git -C "$primary_root" -c user.name=Fixture -c user.email=fixture@example.invalid commit --allow-empty -qm peer-stale
node cli.cjs service start --ssh uwa-ci >/dev/null
for i in $(seq 1 100); do peercli peer get "$stale_peer" > "$temp/peer-stale-failed"; grep -q '"state":"failed"' "$temp/peer-stale-failed" && break; sleep .2; done
grep -q '"state":"failed"' "$temp/peer-stale-failed"
# A further request reaching an already stale binding gets a persistent
# rejected receipt rather than a pending executable row.
peercli bot start "$bot" --root "$peer_root" --prompt CROSS_SEND_REJECT --background --key cross-reject-task > "$temp/peer-source-reject"
for i in $(seq 1 100); do [[ -s "$peer_root/sent-REJECT.json" ]] && break; sleep .2; done
reject_peer=$(python3 -c 'import json,sys;print(json.load(open(sys.argv[1]))["id"])' "$peer_root/sent-REJECT.json")
for i in $(seq 1 100); do peercli peer get "$reject_peer" > "$temp/peer-rejected"; grep -q '"state":"rejected"' "$temp/peer-rejected" && break; sleep .2; done
grep -q '"state":"rejected"' "$temp/peer-rejected"
git -C "$primary_root" reset --hard "$peer_base" >/dev/null
node cli.cjs peer deliver --packet-json="$(cat "$temp/packet-$stale_peer.json")" --ssh uwa-ci-alias --node "$remote_node" > "$temp/peer-stale-replay"
node cli.cjs peer deliver --packet-json="$(cat "$temp/packet-$reject_peer.json")" --ssh uwa-ci-alias --node "$remote_node" > "$temp/peer-reject-replay"
python3 - "$temp" <<'PYCODE'
import json,sys
from pathlib import Path
p=Path(sys.argv[1]);load=lambda n:json.loads((p/n).read_text())
for a,b,state in [("peer-stale-failed","peer-stale-replay","failed"),("peer-rejected","peer-reject-replay","rejected")]:
    receipt=load(a)["receipt"]
    assert receipt==load(b)["result"] and receipt["state"]==state and not receipt["taskId"]
PYCODE
test "$(cat "$primary_root/peer-order")" = PEER_CROSS_FIRST
peercli service stop >/dev/null
echo "PASS: encrypted signed cross-node peer delivery, actual SSH ciphertext-only/forged ACK/lost ACK/source restart, destination offline queue, same-ID isolation, wrong-node decryption and tamper rejection, authenticated primary receipt, stale admission and durable negative replay"
