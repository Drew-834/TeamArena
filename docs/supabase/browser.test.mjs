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
const team='Retail Programs-Center Store'
const members=['Alex Example','Bob Example','Cara Example']
for (const [i,name] of members.entries()) await rpc('create',{name,department:i===2?'Other':team,totalExperience:0,client:'v2'})
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const {resolve,extname}=await import('node:path')
const {existsSync}=await import('node:fs')
const root=resolve('obj/integrity-dist/wwwroot')
const browser=await chromium.launch({headless:true})
const page=await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'})
page.setDefaultTimeout(10000)
const errors=[], calls=[]
page.on('pageerror',e=>errors.push(e.message))
page.on('console',msg=>{if(msg.type()==='error'&&/exception|crit:/i.test(msg.text()))errors.push(msg.text().slice(0,300))})
page.on('dialog',async d=>d.accept())
const host='http://localhost:3000'
await page.addInitScript(()=>{
  sessionStorage.setItem('teamarena.zyegglxcyrhpouvsalxf.refresh.v1','mock')
  sessionStorage.setItem('termsAccepted','true')
  window.tones = {contexts:0,starts:0,stops:0}
  window.AudioContext = class extends AudioContext {
    constructor(...args) { super(...args); window.tones.contexts++ }
    createOscillator() {
      const node=super.createOscillator()
      const start=node.start.bind(node),stop=node.stop.bind(node)
      node.start=(...args)=>{window.tones.starts++;start(...args)}
      node.stop=(...args)=>{window.tones.stops++;stop(...args)}
      return node
    }
  }
})
await page.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url())
 if(url.origin!==host)return route.abort()
 try {
   if(url.pathname==='/appsettings.json')return route.fulfill({json:{SupabaseUrl:host+'/',SupabasePublishableKey:'fake'}})
   if(url.pathname==='/auth/v1/token')return route.fulfill({json:{access_token:'fake',refresh_token:'fake',expires_in:3600}})
   if(url.pathname==='/rest/v1/rpc/arena'){
     const {action,args}=req.postDataJSON()
     calls.push({action,args})
     const value=await rpc(action,args)
     return route.fulfill({json:value})
   }
   const path=resolve(root,'.'+decodeURIComponent(url.pathname))
   if(!path.startsWith(root))return route.abort()
   if(req.isNavigationRequest())return route.fulfill({path:resolve(root,'index.html')})
   if(!existsSync(path))return route.fulfill({status:404})
   return route.fulfill({path,...(extname(path)==='.wasm'?{contentType:'application/wasm'}:{})})
 }catch(e){errors.push(e.message);await route.fulfill({status:400})}
})
const commits=()=>calls.filter(c=>c.action==='tracker_commit')
try {
 await page.goto(host+'/weeklytracker')
 const ambient=page.getByRole('checkbox',{name:'Ambient sound'})
 await ambient.waitFor()
 assert.equal(await ambient.isChecked(),false)
 assert.deepEqual(await page.evaluate(()=>window.tones),{contexts:0,starts:0,stops:0})
 await ambient.check()
 await page.waitForFunction(()=>window.tones.starts===3)
 await page.getByTitle('Mute',{exact:true}).click()
 await page.waitForFunction(()=>window.tones.stops===3)
 await page.reload()
 await page.getByTitle('Unmute',{exact:true}).click()
 assert.equal(await ambient.isChecked(),false)
 assert.equal(await page.evaluate(()=>window.tones.contexts),0)
 await page.evaluate(()=>window.eldenAudio.playClick())
 assert.deepEqual(await page.evaluate(()=>window.tones),{contexts:1,starts:2,stops:2})
 console.log('PASS silent startup, ambient opt-in, stored mute, unmute and short effects')
 const dept=page.locator('select').first(),period=page.locator('select').nth(1)
 await dept.selectOption({label:team})
 await period.selectOption({index:1})
 const inputs=page.locator('table input')
 await inputs.first().fill('250')
 await page.getByRole('button',{name:'Save changes'}).click()
 await page.getByText(/Saved 1 members/).first().waitFor()
 assert.deepEqual(commits()[0].args.changes[0].values,{RPH:'250'})
 assert.equal(commits()[0].args.changes.length,1)
 assert.equal(await inputs.first().inputValue(),'250')
 await inputs.nth(1).fill('100')
 await Promise.all([page.waitForResponse(r=>r.url().includes('rpc/arena')&&r.request().postDataJSON().action==='tracker_draft'),
   page.getByRole('button',{name:'Save changes'}).click()])
 assert.deepEqual(commits()[1].args.changes[0].values,{AppEff:'100'})
 console.log('PASS weekly one-person, one-cell edit and reload')
 await page.goto(host+'/podtracker')
 await page.locator('select').first().selectOption({label:team})
 const sheet=['Store\\t\\tEmployee Relative Performance Dashboard Output\\t\\t\\tMarch','1411\\t\\t\\t\\t\\t4/3/2026',
 'Employee|Hours|Total Rev|TPH|Rev Per Hour|||Apps / App Eff||||PMs / PM Eff||||Surveys / 5-Star||||Warranty Attach|||Dept Specific||Rank|KPIs Hit',
 team+'||||Actaul|Goal|Track||Actaul|Goal|Track||Actaul|Goal|Track||Actaul|Goal|Track|Actaul|Goal|Track|PC Basket|Office||',
 'Sam Example|142|$104,832|1.8|$740|$419|On Track|11|$9,530|$7,500|Off Track|7|$11,775|$6,500|Off Track|1|5.0|4.75|On Track|8.8%|10%|Off Track|$68|0.05|2734|2'].join('\n').replaceAll('|','\t').replaceAll('\\t','\t')
 const stage=async()=>{
   await page.locator('textarea').fill(sheet)
   await page.getByRole('button',{name:'Process Pasted Data'}).click()
   await page.getByRole('button',{name:'Clear Results'}).waitFor()
 }
 await stage()
 await page.getByRole('button',{name:'Clear Results'}).click()
 assert.equal((await rpc('members')).length,3)
 assert.equal(commits().length,2)
 await stage()
 await page.getByRole('button',{name:/Save All/}).click()
 await page.getByText(/Saved 1 members/).first().waitFor()
 assert.equal((await rpc('members')).length,4)
 assert.equal(commits().length,3)
 console.log('PASS pod preview, cancel, reparse and single atomic commit')
 await page.goto(host+'/character/1')
 await page.getByText('Alex Example',{exact:true}).first().waitFor()
 await page.goto(host+'/performance-review')
 await page.getByText('Alex Example',{exact:true}).first().waitFor()
 assert.equal(calls.filter(c=>c.action==='review_picker').length,1)
 await page.locator('.review-picker-card').filter({hasText:'Sam Example'}).first().click()
 await page.locator('.review-stage').first().waitFor({timeout:15000})
 assert.equal(calls.filter(c=>c.action==='review_detail').length,1)
 console.log('PASS review picker and detail with one request each')
 await page.goto(host+'/pods/'+encodeURIComponent(team))
 await page.getByRole('button',{name:/Team data actions/i}).click()
 assert.equal(calls.filter(c=>c.action==='snapshot_page').length,0)
 await page.getByRole('button',{name:/View History/i}).click()
 await page.locator('tr.cursor-pointer').first().click()
 await page.locator('tr.cursor-pointer + tr').getByText('Sam Example',{exact:true}).first().waitFor()
 assert.equal(await page.getByText('No snapshots yet.',{exact:true}).count(),0)
 assert.equal(calls.filter(c=>c.action==='snapshots').length,1)
 await page.getByRole('button',{name:/Backup to Database/i}).click()
 await page.getByText(/snapshot for 3 members/i).first().waitFor()
 const manual=calls.find(c=>c.action==='save_snapshot')
 assert.equal(JSON.parse(manual.args.jsonData).length,3)
 console.log('PASS history with one on-demand detail request')
 assert.deepEqual(errors,[])
} catch(e) {
 console.error(e.message.slice(0,300),errors,calls.map(c=>c.action), (await page.locator('body').innerText()).slice(0,900))
 process.exitCode=1
} finally {await browser.close()}
} catch(e){console.error(e.message,e.stack?.slice(0,350));process.exitCode=1} finally{await db.close()}
