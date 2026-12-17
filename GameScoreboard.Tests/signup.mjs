// Published WASM + local Postgres. Simulates Supabase Auth with synthetic users only.
// Node 24+, Playwright, Chromium, @electric-sql/pglite. Run from repository root.
import {stripTypeScriptTypes} from 'node:module'
import {existsSync} from 'node:fs'
import {resolve, extname, sep} from 'node:path'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root=resolve('obj/lead-site/wwwroot')
const browser=await chromium.launch()
const host='https://arena.test', prefix='/TeamArena/'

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

  const uuid=i=>'00000000-0000-0000-0000-00000000000'+i
  await db.query('insert into auth.users(id) values($1)',[uuid(0)])
  await db.query("insert into teamarena.access_list(user_id,access_level) values($1,'owner')",[uuid(0)])
  let join
  const sql=async (chunks,...args)=>(await db.query(chunks.reduce((s,x,i)=>s+'$'+i+x),args)).rows
  const fakeAuth=async (_,options)=>{
    const body=JSON.parse(options.body)
    assert.equal(body.email,'sample@staff.teamarena.invalid')
    assert.equal(body.email_confirm,true)
    await db.query('insert into auth.users(id,email,raw_app_meta_data) values($1,$2,$3)',[uuid(3),body.email,JSON.stringify(body.app_metadata)])
    return new Response(null,{status:201})
  }
  const edge=readFileSync('supabase/functions/team-join/index.ts','utf8').replace(/^import postgres.*$/m,'')
  new Function('postgres','Deno','fetch',stripTypeScriptTypes(edge))(()=>sql,{serve:f=>join=f,env:{get:()=>host}},fakeAuth)
  const errors=[]
  const phone=async i=>{
    const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',reducedMotion:'no-preference'})
    page.setDefaultTimeout(8500)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,200))})
    await page.addInitScript(i=>{
      if(i===0)sessionStorage.setItem('teamarena.zyegglxcyrhpouvsalxf.refresh.v1','test')
      sessionStorage.setItem('termsAccepted','true')
      Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>window.copied=text}})
    },i)
    await page.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url()),p=u.pathname
      if(u.origin!==host)return route.fulfill({status:204})
      const json=data=>route.fulfill({json:data})
      if(p.endsWith('/appsettings.json'))return json({SupabaseUrl:host+'/',SupabasePublishableKey:'test'})
      if(p==='/auth/v1/token')return json({access_token:'test',refresh_token:'test',expires_in:3600})
      if(p==='/functions/v1/team-access')return json([{id:uuid(0),name:'Owner',role:'owner'}])
      if(p==='/functions/v1/team-join'){
        const res=await join(new Request(req.url(),{method:'POST',body:req.postData()}))
        return route.fulfill({status:res.status,json:await res.json()})
      }
      if(p.startsWith('/rest/v1/rpc/')){
        const fn=p.split('/').pop()
        assert(['arena','signup_card','signup_review','champion_rewards','arena_standings'].includes(fn))
        const {action,args,known}=req.postDataJSON()
        return json(await db.transaction(async tx=>{
          await tx.exec("set local role authenticated; set local test.id='"+uuid(i)+"'")
          return (fn==='arena_standings'
            ?await tx.query('select public.arena_standings($1) as v',[known??null])
            :await tx.query('select public.'+fn+'($1,$2::jsonb) as v',[action,JSON.stringify(args??{})])).rows[0].v
        }))
      }
      if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',
        body:readFileSync(resolve(root,'index.html'),'utf8').replace('<base href="/" />','<base href="/TeamArena/" />')})
      const path=resolve(root,decodeURIComponent(p.slice(prefix.length)))
      if(!p.startsWith(prefix)||!path.startsWith(root+sep)||!existsSync(path))return route.fulfill({status:404})
      return route.fulfill({path,...(extname(path)==='.wasm'?{contentType:'application/wasm'}:{})})
  })
    return page
  }
  const owner=await phone(0), advisor=await phone(3)
  const press=(p,name)=>p.getByRole('button',{name,exact:typeof name==='string'}).click()
  const fits=async p=>assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
  try {
    await owner.goto(host+prefix+'access')
    const queue=owner.locator('.signup-review')
    await press(queue,'Copy signup link')
    const url=await owner.evaluate(()=>window.copied)
    assert(url.startsWith(host+prefix+'#join='))
    await advisor.goto(url)
    await advisor.locator('input[autocomplete=username]').fill('Sample')
    assert.equal(advisor.url(),host+prefix)
    await advisor.locator('input[type=password]').fill('sample-fiction-123')
    await press(advisor,'Find my champion')
    await advisor.locator('input[aria-label="Search champions"]').fill('aMP')
    await advisor.locator('.signup-panel .elden-search-result-item').click()
    assert.match(await advisor.locator('.signup-crest').innerText(),/Example/i)
    assert.doesNotMatch(await advisor.locator('body').innerText(),/rank|score|14000|7000/i)
    await fits(advisor)
    await press(advisor,/Request access/)
    await advisor.locator('.Pledge[open]').waitFor()
    await press(advisor,'Skip champion reveal')
    await press(queue,'Refresh')
    await queue.locator('article').waitFor()
    assert.match(await queue.innerText(),/sample/i)
    await fits(owner)
    await press(queue,'Rotate link')
    await press(queue,'Replace link')
    await queue.getByText(/Link replaced/).waitFor()
    const expired=await join(new Request(host,{method:'POST',body:JSON.stringify({
      name:'another',password:'sample-fiction-456',key:new URL(url).hash.slice(6)
    })}))
    assert.equal(expired.status,403)
    await press(queue,'Approve')
    await press(queue,'Confirm')
    await queue.locator('article').waitFor({state:'detached'})
    await press(advisor,'Check approval')
    await advisor.locator('.arena-home').waitFor()
    await advisor.locator('.rune-open span').waitFor()
    assert.deepEqual(errors,[])
    console.log('Private signup, search, preview, reveal, mobile owner approval and linked rewards passed')
  } catch(e){
    for(const page of [owner,advisor])console.error((await page.locator('body').innerText()).slice(0,400))
    console.error(errors)
    throw e
  }
} finally {await browser.close(); await db.close()}
