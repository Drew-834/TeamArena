import { PGlite } from '@electric-sql/pglite'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const db = new PGlite()
try {
  await db.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for (const name of ['schema','access','approved-actions','tracker','leadership'])
    await db.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
  await db.exec(`insert into teamarena.leadership_reports(report_date, report)
    values ('2026-12-13','{"date":"2026-12-13","count":1,"store":"0000","table":"example","board":[[],[],[],[]]}');
    insert into teamarena.team_members(name,department,total_experience) values ('Sample','Computers',0);
    insert into teamarena.metric_records values (1,'2026-05-03','RPH','650');`)
  const call = () => db.query('select public.leadership_report() as packet')
  await db.exec('set role anon')
  await assert.rejects(call,/permission denied/)
  for(const [i,role] of ['owner','admin','advisor','blocked',null].entries()){
    const user='00000000-0000-0000-0000-00000000000'+i
    await db.exec('reset role')
    await db.query('insert into auth.users values ($1)',[user])
    if(role)await db.query('insert into teamarena.access_list(user_id,access_level) values ($1,$2)',[user,role])
    await db.exec("set role authenticated; set test.id='"+user+"'")
    const access=i<2
    if(access) {
      const {packet}= (await call()).rows[0]
      assert.equal(packet.current.table,'example')
      assert.equal(packet.history[0].values.RPH,'650')
    }else await assert.rejects(call,e=>e.code==='42501')
    assert.equal((await db.query('select * from teamarena.leadership_reports')).rows.length,access?1:0)
    for(const op of ['update','delete','insert','truncate']){
      const result=await db.query("select has_table_privilege(current_user,'teamarena.leadership_reports',$1) as allowed",[op])
      assert.equal(result.rows[0].allowed,false)
    }
  }
  console.log('PASS leadership report access, history and source write protection')
} finally { await db.close() }
