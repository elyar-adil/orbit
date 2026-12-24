// Independent disposable desktop process; keeps its authenticated SSH channel
// open across a local owner seal and deliberately drops one accepted IPC reply.
const channel=require("../remote-channel.cjs");
process.on("message",async m=>{
  if(m.stop){channel.closeAll();process.exit(0);}
  try{
    const value=await channel.request(m.pin,m.method,m.data||{});
    if(m.drop)process.send({id:m.id,dropped:true,proofs:channel.stats.proofs});
    else process.send({id:m.id,value,proofs:channel.stats.proofs});
  }catch(e){process.send({id:m.id,error:e.message,uncertain:!!e.uncertain,proofs:channel.stats.proofs});}
});
process.on("disconnect",()=>{channel.closeAll();process.exit(0)});
