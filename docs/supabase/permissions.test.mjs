import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const db=new PGlite()
try{
await db.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
grant usage on schema auth to authenticated;`)
for (let name of ['schema','access','approved-actions']) await db.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
const who=(i)=>'00000000-0000-0000-0000-00000000000'+i
for (let i=1;i<5;i++) await db.query('insert into auth.users values ($1)',[who(i)])
for(let [i,role] of ['','owner','admin','advisor','blocked'].entries()){
 if(i) await db.query('insert into teamarena.access_list(user_id,access_level) values ($1,$2)',[who(i),role])
}
const as=async i=>db.exec("set role authenticated; set test.id='"+who(i)+"'")
const rpc=async (action,args={})=>(await db.query("select public.arena($1,$2::jsonb) as payload",[action,JSON.stringify(args)])).rows[0].payload
await as(1)
assert.equal((await rpc('session')).role,'owner')
const member={name:'Test Member',department:'Test',role:'Advisor',totalExperience:100.25}
const id=await rpc('create',member)
await as(2)
assert.equal(await rpc('update',{...member,id,totalExperience:98.7}),id)
let period='2026-10-01'
const save=(records)=>rpc('save_metrics',{id,period,records})
await save([{metricKey:'A',value:'1'}])
await save([{metricKey:'B',value:'2'}])
await assert.rejects(save([{metricKey:'X'},{metricKey:'X'}]))
assert.equal((await rpc('metrics',{id}))[0].value,'2')
await rpc('save_snapshot',{podName:'Test',jsonData:'[]'})
await as(3)
const roster=await rpc('members')
assert.equal(roster[0].metricRecords[0].value,'2')
assert.equal(roster[0].totalExperience,98.7)
assert.equal((await rpc('snapshots')).length,1)
await assert.rejects(save([]))
await assert.rejects(rpc('create',member))
await assert.rejects(rpc('save_snapshot',{podName:'Test',jsonData:'[]'}))
await assert.rejects(db.query('select * from teamarena.api_exports'))
await as(4)
await assert.rejects(rpc('members'))
assert.equal((await db.query('select * from teamarena.team_members')).rows.length,0)
await as(5)
await assert.rejects(rpc('metrics'))
await as(1)
await save([])
assert.equal((await rpc('metrics')).length,0)
await assert.rejects(db.query('delete from teamarena.team_members'))
await db.exec('reset role;set role anon;')
await assert.rejects(rpc('members'))
console.log('PASS: owner, admin, advisor, blocked, pending, anonymous, writes, reads, metric replacement and rollback.')
} catch(e){console.error(e.message,e.detail,e.where);process.exitCode=1} finally{await db.close()}
