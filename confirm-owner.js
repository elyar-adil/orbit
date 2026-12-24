// Tauri's dialog plugin replaces the synchronous browser confirm with
// a Promise. Never treat the Promise, a string, or a rejected IPC as consent.
let pending=false;
export async function confirmOwner(message,ask=text=>window.confirm(text)){
  if(pending)return false;
  pending=true;
  try{return (await ask(message))===true;}
  finally{pending=false;}
}
