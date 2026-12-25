// Test-only direct SQLite fixture writes can contend with the real daemon's
// BEGIN IMMEDIATE polling. Use the same bounded busy wait and a complete
// transaction, never skip, swallow, partially insert, or retry a product op.
const {DatabaseSync}=require("node:sqlite");
function fixtureDbTransaction(file,write,{foreignKeys=true}={}){
  const db=new DatabaseSync(file);
  let began=false;
  try{
    db.exec("PRAGMA busy_timeout=5000");
    if(!foreignKeys)db.exec("PRAGMA foreign_keys=OFF"); // fixture orphan cleanup only
    db.exec("BEGIN IMMEDIATE");began=true;
    const result=write(db);
    db.exec("COMMIT");began=false;
    return result;
  }catch(error){if(began)db.exec("ROLLBACK");throw error;}
  finally{db.close();}
}
module.exports={fixtureDbTransaction};
