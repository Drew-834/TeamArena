import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
const db=new PGlite()
try{
await db.exec(`create role anon; create role authenticated; create schema auth;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
grant usage on schema auth to authenticated;`)
for (let name of ['schema','access','approved-actions','tracker']) await db.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
const who=(i)=>'00000000-0000-0000-0000-00000000000'+i
for (let i=1;i<5;i++) await db.query('insert into auth.users values ($1)',[who(i)])
for(let [i,role] of ['','owner','admin','advisor','blocked'].entries()){
 if(i) await db.query('insert into teamarena.access_list(user_id,access_level) values ($1,$2)',[who(i),role])
}
const as=async i=>db.exec("set role authenticated; set test.id='"+who(i)+"'")
const rpc=async (action,args={})=>(await db.query("select public.arena($1,$2::jsonb) as payload",[action,JSON.stringify(args)])).rows[0].payload
await as(1)
assert.equal((await rpc('session')).role,'owner')
const member={name:'A',department:'First',totalExperience:0,client:'v2'}
const id=await rpc('create',member)
const other=await rpc('create',{...member,name:'B',department:'Other'})
const peer=await rpc('create',{...member,name:'C'})
const period='2026-03-01'
const draft=async(p=period)=>rpc('tracker_draft',{period:p})
const change=(id,name,department,values)=>({id,name,department,score:100,values})
const a=change(id,'A','First',{RPH:'100',Surveys:'8'})
const b=change(other,'B','Other',{RPH:'90'})
const c=change(peer,'C','First',{RPH:'42'})
const batch=async(changes,p=period)=>({requestId:crypto.randomUUID(),period:p,changes,revision:(await draft(p)).revision})
const commit=payload=>rpc('tracker_commit',payload)
await as(2)
const initial=await batch([a,b,c])
assert.deepEqual(await commit(initial),{members:3,snapshots:2})
await commit(initial)
assert.equal((await rpc('members'))[0].totalExperience,25)
assert.equal((await rpc('snapshots')).length,2)
assert.equal((await rpc('snapshot_page',{podName:'First',offset:0}))[0].memberCount,2)
assert.equal((await rpc('review_picker')).length,3)
assert.equal((await rpc('review_detail',{id,period})).length,3)
const latest=await batch([{...a,values:{RPH:'300'}}],'2026-03-08')
await commit(latest)
const saved=await batch([{...a,values:{RPH:'175'}}])
await commit(saved)
await assert.rejects(commit({...saved,requestId:crypto.randomUUID()}),e=>e.code==='PT409')
await assert.rejects(commit({...saved,changes:[b]}))
const snap=(await rpc('snapshots',{podName:'First'})).find(s=>s.label===period && JSON.parse(s.jsonData)[0].Metrics.RPH==='175')
assert(snap)
assert.equal(JSON.parse(snap.jsonData)[1].Metrics.RPH,'42')
const check=async()=> {
 const state=await draft()
 const val=(i,key='RPH')=>state.records.find(r=>r.teamMemberId===i&&r.metricKey===key).value
 assert.equal(val(id),'175')
 assert.equal(val(id,'Surveys'),'8')
 assert.equal(val(peer),'42')
 assert.equal(val(other),'90')
 assert.equal(state.members[0].totalExperience,50)
 assert.equal(state.members.length,3)
}
await check()
await assert.rejects(rpc('save_metrics',{id,period,records:[]}))
await assert.rejects(commit(await batch([{...a,values:{RPH:''}}])))
await assert.rejects(commit(await batch([a,a])))
await assert.rejects(commit(await batch([a,change(-1,'New','First',{RPH:'50'}),{...b,score:999}])))
await assert.rejects(draft('2026-02-30'))
await assert.rejects(draft('Mid-Foo 2026'))
await draft('Mid-Feb 2026')
await draft('EOM-Feb 2026')
await check()
const denied=await batch([a])
for(const role of [3,4,5]){
 await as(role)
 await assert.rejects(commit(denied))
 await assert.rejects(draft())
 await assert.rejects(db.query('select * from teamarena.tracker_commits'))
}
await as(1)
await db.exec('reset role')
const journal=(await db.query('select * from teamarena.tracker_commits order by saved_at')).rows
assert.equal(journal.length,3)
assert.equal(journal[2].before_state.metrics.find(x=>x.team_member_id===id&&x.metric_key==='RPH').value,'100')
await db.exec("create function public.fail_snapshot() returns trigger language plpgsql as $$begin raise exception 'Snapshot fault'; end$$; create trigger snapshot_fault before insert on teamarena.pod_snapshots for each row execute function public.fail_snapshot()")
await as(1)
await assert.rejects(commit(await batch([a])),/Snapshot fault/)
await check()
console.log('PASS: exact snapshots, private recovery, unchanged peers and fields, score retries, atomic rollback, stale versions, malformed dates, roles and summaries')
} catch(e){console.error(e.message,e.detail,e.where,e.stack?.slice(0,360));process.exitCode=1} finally{await db.close()}
