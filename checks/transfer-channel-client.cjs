// A separate genuine desktop process drops its application acknowledgement
// after the installed SSH server accepted it. Fixture only; never replay.
const channel=require("../remote-channel.cjs");
process.once("message",async q=>{
  let transport;
  try{transport=channel.openTransfer(q.pin,q.scope);await transport.request(q.method,q.payload);process.send({accepted:true});}
  catch(e){process.send({error:String(e.message||e)});}
  finally{transport?.close();channel.closeAll();process.disconnect();}
});
