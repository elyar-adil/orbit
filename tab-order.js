// Order live references without moving a tab into another workspace. Durable
// chat identities are stored separately from disposable editor/SSH/terminal tabs.
export function orderedTabs(previous,live) {
  const available=new Set(live),seen=new Set(),result=[];
  for(const tab of [...previous,...live])if(available.has(tab)&&!seen.has(tab)){seen.add(tab);result.push(tab);}
  return result;
}
export function moveTab(tabs,tab,to) {
  const from=tabs.indexOf(tab);
  if(from<0||!Number.isInteger(to)||to<0||to>=tabs.length||to===from)return false;
  tabs.splice(from,1);tabs.splice(to,0,tab);return true;
}
export function savedChatTabs(raw,groups) {
  const byId=new Map(groups.map(g=>[g.id,g])),seen=new Set(),tabs=[];
  let saved;try{saved=JSON.parse(raw||"null");}catch{return {tabs,active:null};}
  if(!Array.isArray(saved?.tabs))return {tabs,active:null};
  for(const row of saved.tabs.slice(0,100)){
    const group=byId.get(row?.id);if(!group||seen.has(group.id))continue;
    seen.add(group.id);
    const focus=(row.focus==="all"&&group.mode!=="solo"&&group.mode!=="room")||group.bots.some(b=>b.id===row.focus)?row.focus:group.bots[0]?.id;
    if(focus)tabs.push({group,focus});
  }
  return {tabs,active:tabs.some(t=>t.group.id===saved.active)?saved.active:null};
}
