import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db = new PGlite()
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key, raw_app_meta_data jsonb, email text, email_confirmed_at timestamptz default now());
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for (const name of ['schema','access','approved-actions','tracker','leadership','leadership-sync','current-arena','staff-activation','champion-rewards','advisor-signup'])
    await db.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
  await db.exec(`insert into teamarena.leadership_reports(report_date, report)
    values ('2026-12-13','{"date":"2026-12-13","count":1,"store":"0000","table":"header\\n0000\\tExample\\tProduct Flow Specialist\\t20\\t$14,000\\t0\\t700\\t5\\t2\\t2\\t7000\\t1\\t14000\\t12%\\t124","board":[[[2],[]],[[],[]],[[],[]],[[],[]]]}');
    insert into teamarena.team_members(name,department,total_experience) values ('Sample','Computers',0);
    insert into teamarena.metric_records values (1,'2026-05-03','RPH','650');`)
  const date='2026-12-13'
  const rpc=async(action,args={})=>(await db.query('select public.leadership_sync($1,$2::jsonb) as v',[action,JSON.stringify({date,...args})])).rows[0].v

  const uuid=i=>'00000000-0000-0000-0000-00000000000'+i
  const as=async i=>db.exec("set role authenticated; set test.id='"+uuid(i)+"'")
  const view=async(known=null)=>(await db.query('select public.arena_standings($1) as v',[known])).rows[0].v
  const rewards=async (action,args={})=>(await db.query("select public.champion_rewards($1,$2) as v",[action,JSON.stringify(args)])).rows[0].v
  for(const [i,role] of ['owner','admin','blocked'].entries()){
    await db.query('insert into auth.users(id) values($1)',[uuid(i)])
    await db.query('insert into teamarena.access_list(user_id,access_level) values($1,$2)',[uuid(i),role])
  }

  const card=async (action,args={})=>(await db.query("select public.signup_card($1,$2) as v",[action,JSON.stringify(args)])).rows[0].v
  const review=async (action,args={})=>(await db.query("select public.signup_review($1,$2) as v",[action,JSON.stringify(args)])).rows[0].v
  for(const i of [3,4,5,6])await db.query("insert into auth.users(id,raw_app_meta_data,email) select $1,jsonb_build_object('teamarena_join',generation),$2 from teamarena.signup_gate",[uuid(i),'sample'+i+'@staff.teamarena.invalid'])
  await db.query("insert into auth.users(id) values($1)",[uuid(7)])
  await db.exec('set role anon')
  await assert.rejects(card('search',{query:'Ex'}),e=>e.code==='42501')
  for (const i of [1,2,3,7]){
    await as(i)
    await assert.rejects(review('list'),e=>e.code==='42501')
    await assert.rejects(review('rotate'),e=>e.code==='42501')
    await assert.rejects(db.query('select * from teamarena.signup_gate'),e=>e.code==='42501')
    if(i===2||i===7)await assert.rejects(card('status'),e=>e.code==='42501')
  }
  const choice={date,name:'Example',id:1,team:'Drew',department:'Warehouse'}
  for (const i of [3,4,5]){
    await as(i)
    await assert.rejects(view(),e=>e.code==='42501')
    await assert.rejects(rewards('open'),e=>e.code==='42501')
    assert.deepEqual((await card('search',{query:'%%'})).matches,[])
    assert.deepEqual((await card('search',{query:'  AmP '})).matches,[choice])
    assert.equal((await card('request',{...choice,name:'Fake'})).state,'conflict')
    assert.equal((await card('request',{...choice,role:'owner'})).state,'pending')
    assert.equal((await card('status')).name,'Example')
  }
  await as(0)
  const queue=await review('list')
  assert.equal(queue.requests.length,3)
  const r=i=>({request:queue.requests.find(x=>x.username==='sample'+i).request})
  const rotated=await review('rotate')
  assert.notEqual(rotated.key,queue.key)
  await as(6)
  assert.equal((await card('status',{key:queue.key})).state,'expired')
  assert.equal((await card('status',{key:rotated.key})).state,'search')
  await as(3)
  assert.equal((await card('status')).state,'pending')
  await as(0)
  assert.equal((await review('decline',r(5))).outcome,'declined')
  assert.equal((await review('approve',r(3))).outcome,'approved')
  await assert.rejects(review('approve',r(3)))
  await assert.rejects(review('approve',r(4)))
  await as(4)
  assert.equal((await card('status',{key:rotated.key})).state,'conflict')
  await as(5)
  assert.equal((await card('status',{key:rotated.key})).state,'declined')
  await as(6)
  assert.deepEqual((await card('search',{query:'amp'})).matches,[])
  await as(3)
  assert.equal((await db.query("select teamarena.my_access() as role")).rows[0].role,'advisor')
  assert.equal((await rewards('open')).card,1)
  assert.equal((await rewards('open')).awarded,false)
  assert.equal((await view()).people.length,1)
  console.log('PASS private signup, literal search, preview fields, rotation, owner review, conflicts and rewards')
}finally{await db.close()}
