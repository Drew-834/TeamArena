import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db = new PGlite()
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for (const name of ['schema','access','approved-actions','tracker','leadership','leadership-sync','current-arena'])
    await db.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
  await db.exec(`insert into teamarena.leadership_reports(report_date, report)
    values ('2026-12-13','{"date":"2026-12-13","count":1,"store":"0000","table":"header\\n0000\\tExample\\tProduct Flow Specialist\\t20\\t$14,000\\t0\\t700\\t5\\t2\\t2\\t7000\\t1\\t14000\\t12%\\t124","board":[[[2],[]],[[],[]],[[],[]],[[],[]]]}');
    insert into teamarena.team_members(name,department,total_experience) values ('Sample','Computers',0);
    insert into teamarena.metric_records values (1,'2026-05-03','RPH','650');`)
  const date='2026-12-13'
  const rpc=async(action,args={})=>(await db.query('select public.leadership_sync($1,$2::jsonb) as v',[action,JSON.stringify({date,...args})])).rows[0].v
  const fields='number company rev h bp pm w n stars sales basket units audio rph bpEff pmEff rating pc office ht services audioRate marketplace'.split(' ')
  const person={...Object.fromEntries(fields.map(k=>[k,null])),sourceId:2,name:'Sample',report:date,store:'0000',former:'General',dept:'G',team:4,demo:false,direct:true}
  const document={version:1,goals:[15,1000,6000,3000,4.7,140,25,300,25].map(g=>[g,4]),people:[person]}
  const as=async i=>db.exec("set role authenticated; set test.id='00000000-0000-0000-0000-00000000000"+i+"'")
  const view=async(known=null)=>(await db.query('select public.arena_standings($1) as v',[known])).rows[0].v
  const open=async()=>(await db.query('select public.leadership_report() as v')).rows[0].v
  await db.exec('set role anon')
  await assert.rejects(view(),e=>e.code==='42501')
  await assert.rejects(rpc('open'),e=>e.code==='42501')
  await db.exec('reset role')
  for(const [i,level] of ['owner','admin','advisor','blocked'].entries()){
    const id='00000000-0000-0000-0000-00000000000'+i
    await db.query('insert into auth.users values ($1)',[id])
    await db.query('insert into teamarena.access_list(user_id,access_level) values ($1,$2)',[id,level])
  }
  for(const i of [0,1,2,3,4]){
    await as(i)
    await assert.rejects(db.query('select * from teamarena.leadership_versions'),e=>e.code==='42501')
    if(i>=2)await assert.rejects(open(),e=>e.code==='42501')
    if(i>=3)await assert.rejects(view(),e=>e.code==='42501')
    else{
      const data=await view()
      assert.equal(data.people[0].team,0);assert.equal(data.people[0].dept,'W')
      assert.equal(data.people[0].rev,14000);assert.equal(data.people[0].w,12)
      assert.deepEqual(await view(data.tag),{tag:data.tag})
    }
    if(i!==0) for(const op of ['versions','restore'])await assert.rejects(rpc(op),e=>e.code==='42501')
    if(i>=2) for(const op of ['open','save','poll'])await assert.rejects(rpc(op),e=>e.code==='42501')
  }
  await as(1)
  assert.equal((await rpc('open')).revision,0)
  const request='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  person.number=12345;person.dept='F'
  const save={revision:0,request,document}
  for (const people of [[],[{...person,sourceId:44}],[{...person,rating:12}],[{...person,team:-1}],[{...person,rev:'123'}]]) {
    await assert.rejects(rpc('save',{...save,document:{...document,people}}))
  }
  assert.equal((await rpc('save',save)).revision,1)
  assert.equal((await rpc('save',save)).revision,1)
  await as(2)
  const visible=await view()
  assert.equal(visible.people[0].dept,'F')
  assert(!['number','former','report','sourceId'].some(k=>k in visible.people[0]))
  assert(!('history' in visible))
  await as(0)
  assert.deepEqual((await rpc('open')).history,[])
  assert.equal((await rpc('save',{...save,request:request.replaceAll('a','b')})).conflict,true)
  assert.deepEqual((await rpc('poll',{revision:0})).document,document)
  assert.deepEqual(await rpc('poll',{revision:1}),{revision:1})
  await rpc('restore',{revision:1,target:0,request:request.replaceAll('a','c')})
  assert.equal((await rpc('open')).document,null)
  await rpc('restore',{revision:2,target:1,request:request.replaceAll('a','d')})
  assert.deepEqual((await rpc('open')).document,document)
  assert.equal((await rpc('versions')).items.length,3)
  console.log('PASS role boundaries, immutable versions, invalid input, stale writes, retries and non-destructive restores')
}finally{await db.close()}
