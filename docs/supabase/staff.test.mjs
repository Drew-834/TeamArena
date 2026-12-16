// Run with Node 24 and PGlite from the repository root. No production services or data.
import { PGlite } from '@electric-sql/pglite'
import { stripTypeScriptTypes } from 'node:module'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'

const pg = new PGlite()
const uid = crypto.randomUUID(), sid = crypto.randomUUID()
let handler
try {
  await pg.exec(`create role anon; create role authenticated; create schema auth;
    create table auth.users(id uuid primary key,email text unique,last_sign_in_at timestamptz,raw_app_meta_data jsonb);
    create function auth.uid() returns uuid language sql stable as $$select current_setting('test.id')::uuid$$;
    grant usage on schema auth to authenticated;`)
  for(const name of ['schema','access','approved-actions','staff-activation']) await pg.exec(readFileSync('docs/supabase/'+name+'.sql','utf8'))
  await pg.query("insert into auth.users values ($1,'owner@example.invalid',now(),null)",[uid])
  await pg.query("insert into teamarena.access_list(user_id,access_level) values ($1,'owner')",[uid])
  const sql = tx => async (parts,...values) => (await tx.query(parts.reduce((q,x,i)=>q+'$'+i+x),values)).rows
  const db = {begin:fn=>pg.transaction(tx=>fn(sql(tx)))}
  const auth = async (url,req) => {
    if (url.endsWith('/admin/users')) {
      const {email,email_confirm,app_metadata} = JSON.parse(req.body)
      assert(email_confirm)
      assert.equal(email,'sample@staff.teamarena.invalid')
      try {
        await pg.query('insert into auth.users(id,email,raw_app_meta_data) values ($1,$2,$3::jsonb)',
          [sid,email,JSON.stringify(app_metadata)])
      } catch {return Response.json({}, {status:409})}
      return Response.json({id:sid})
    }
    const id = req.headers.authorization.slice(7)
    return Response.json({id,email_confirmed_at:new Date()})
  }
  const runtime={env:{get:()=> 'https://test.invalid'},serve:fn=>{handler=fn}}
  let source=readFileSync('supabase/functions/team-access/index.ts','utf8').replace(/^import postgres .*$/m,'')
  const js=stripTypeScriptTypes(source,{mode:'transform'})
  new Function('Deno','postgres','fetch',js)(runtime,()=>db,auth)
  const send=async (body,id=uid,status=200)=>{
    const response=await handler(new Request('https://test.invalid',{method:'POST',body:JSON.stringify(body),
      headers:{origin:'https://drew-834.github.io',authorization:id?'Bearer '+id:''}}))
    assert.equal(response.status,status,body.action+' status '+response.status)
    return response.json()
  }
  assert.equal((await send({action:'list'}))[0].role,'owner')
  await send({action:'list'},'',401)
  const invite={action:'invite',name:'sample',role:'advisor'}
  const first=await send(invite)
  await send({action:'revoke',name:'sample'})
  const activate={action:'activate',name:'sample',password:crypto.randomUUID(),code:first.code}
  await send(activate,'',400)
  activate.code=(await send(invite)).code
  assert.equal((await send({action:'list'})).length,2)
  // A failed role write must undo the identity and preserve the invite for a retry.
  await pg.exec("create function public.fail_access() returns trigger language plpgsql as $$begin raise exception 'access fault'; end$$; create trigger fault before insert on teamarena.access_list for each row execute function public.fail_access()")
  await send(activate,'',409)
  assert.equal((await pg.query('select * from auth.users where id=$1',[sid])).rows.length,0)
  assert.equal((await pg.query('select * from teamarena.setup_codes')).rows.length,1)
  await pg.exec('drop trigger fault on teamarena.access_list')
  await assert.rejects(pg.query("insert into auth.users(id,email,raw_app_meta_data) values($1,'sample@staff.teamarena.invalid',$2::jsonb)",[sid,JSON.stringify({teamarena_activation:'bad'})]))
  await send(activate,'')
  await send(activate,'',400)
  await send({action:'list'},sid,403)
  await send(invite,sid,403)
  for (const role of ['admin','blocked','advisor']) {
    await send({action:'role',id:sid,role})
    assert.equal((await send({action:'list'})).find(u=>u.id===sid).role,role)
  }
  await send({action:'role',id:uid,role:'blocked'},uid,409)
  await send({action:'role',id:sid,role:'owner'},uid,400)
  console.log('PASS: account list, invite, revoke, activate, no code reuse, owner-only role changes, disable, restore, owner protection')
} finally {await pg.close()}
