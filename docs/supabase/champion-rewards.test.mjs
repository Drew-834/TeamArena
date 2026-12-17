import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db = new PGlite()
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key, raw_app_meta_data jsonb, email text);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for (const name of ['schema','access','approved-actions','tracker','leadership','leadership-sync','current-arena','staff-activation','champion-rewards'])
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
  await db.query("insert into teamarena.setup_codes values ('sample',decode('aabc','hex'),'advisor',$1,now()+interval '1 hour')",[uuid(0)])
  await db.exec('set role anon')
  await assert.rejects(rewards('open'),e=>e.code==='42501')
  await as(2)
  await assert.rejects(rewards('open'),e=>e.code==='42501')
  const card={card:1,date,name:'Example'}
  await as(1)
  await assert.rejects(rewards('assign',{...card,account:uuid(1)}),e=>e.code==='42501')
  await as(0)
  assert.equal((await rewards('open')).card,0)
  await rewards('assign',{...card,username:'sample'})
  await assert.rejects(rewards('assign',{...card,account:uuid(1)}))
  await db.exec('reset role')
  await db.query(`insert into auth.users values($1,'{"teamarena_activation":"aabc"}','sample@staff.teamarena.invalid')`,[uuid(3)])
  await as(3)
  await assert.rejects(rewards('links'),e=>e.code==='42501')
  for(const t of ['champion_links','champion_items','login_awards'])await assert.rejects(db.query('select * from teamarena.'+t),e=>e.code==='42501')
  const first=await rewards('open',{amount:9999,score:125})
  assert.equal(first.card,1)
  assert(first.awarded&&first.amount===20+Math.round(first.score)&&first.balance===first.amount&&first.score<100)
  assert.equal((await rewards('open')).awarded,false)
  const before=await view()
  await assert.rejects(rewards('buy',{item:'anthem',cost:0}))
  await assert.rejects(rewards('buy',{item:'fake'}))
  await assert.rejects(rewards('equip',{item:'bell'}))
  for(let i=0;i<2;i++)assert.equal((await rewards('buy',{item:'ember'})).balance,first.amount-20)
  await rewards('buy',{item:'bell'})
  const visible=await view(before.tag)
  assert.equal(visible.people[0].frame,'ember')
  assert.equal(visible.people[0].sound,'bell')
  assert(!JSON.stringify(visible).includes(uuid(3)))
  assert.deepEqual(await view(visible.tag),{tag:visible.tag})
  await rewards('clear',{item:'ember'})
  assert(!(await view()).people[0].frame)
  await as(0)
  assert.equal((await rewards('links')).links[0].account,uuid(3))
  await rewards('assign',{account:uuid(3),card:0})
  await as(3)
  assert.equal((await rewards('open')).card,0)
  assert(!(await view()).people[0].sound)
  console.log("PASS owner pairing, first activation, role checks, daily grant, repeat purchase, inventory, equip, unlink")
}finally{await db.close()}
