// Run after dotnet publish -c Release -p:PublishTrimmed=false -o obj/lead-site
// node GameScoreboard.Tests/champion.mjs (requires Playwright and Chromium)
import assert from 'node:assert/strict'
import {readFileSync,existsSync} from 'node:fs'
import {resolve, extname, sep} from 'node:path'
const {chromium}=await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const root=resolve('obj/lead-site/wwwroot')
const browser=await chromium.launch()
const host='https://arena.test', prefix='/TeamArena/'
const date='2026-12-13'
const base={name:'Morgan Vale',team:0,direct:true,store:true,rev:12000,h:15,rph:800,w:12,
  bp:2,bpEff:6000,pm:2,pmEff:6000,rating:4.9,n:10,dept:'C',office:38,pc:170}
const people=[{...base,company:12},{...base,company:178,dept:'H',bp:0,pm:0,ht:200,services:10},
  {...base,company:1501,dept:'G',bp:null,bpEff:null,pm:null,pmEff:null,n:0},
  {...base,company:null,dept:'G',rev:0},
  ...[125,126,1500,1501,5000,5001].map(company=>({...base,company}))]
try {
for(const phone of [false,true]){
  const page=await browser.newPage({viewport:{width:phone?390:1366,height:phone?844:1024},
    hasTouch:phone,isMobile:phone,reducedMotion:'no-preference',serviceWorkers:'block'})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,120))})
  await page.addInitScript(()=>{
    sessionStorage.setItem('teamarena.zyegglxcyrhpouvsalxf.refresh.v1','test')
    sessionStorage.setItem('termsAccepted','true')
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{
      if(window.deny)throw new Error('Test copy unavailable')
      window.copied=text
    }}})
  })
  await page.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url()),p=u.pathname
    if(u.origin!==host){assert.equal(u.hostname,"fonts.googleapis.com");return route.fulfill({status:204})}
    const json=data=>route.fulfill({json:data})
    if(p.endsWith('/appsettings.json'))return json({SupabaseUrl:host+'/',SupabasePublishableKey:'test'})
    if(p==='/auth/v1/token')return json({access_token:'test',refresh_token:'test',expires_in:3600})
    if(p==='/rest/v1/rpc/arena')return json({role:'advisor'})
    if(p==='/rest/v1/rpc/champion_rewards')return json({card:0,prices:{ember:20,frost:70,aurora:180,bell:35,harp:90,anthem:160}})
    if(p==='/rest/v1/rpc/arena_standings')return json({date,people,tag:'sample',goals:null})
    if(req.isNavigationRequest())return route.fulfill({contentType:'text/html',
      body:readFileSync(resolve(root,'index.html'),'utf8').replace('<base href="/" />','<base href="/TeamArena/" />')})
    const path=resolve(root,decodeURIComponent(p.slice(prefix.length)))
    if(!p.startsWith(prefix)||!path.startsWith(root+sep)||!existsSync(path))return route.fulfill({status:404})
    return route.fulfill({path,...(extname(path)==='.wasm'?{contentType:'application/wasm'}:{})})
  })
  const open=async id=>{
    await page.goto(host+prefix+'champion/'+date+'/'+id)
    await page.locator('.arena-dossier').waitFor({timeout:8000})
  }
  const dialog=page.locator('.champion-opening')
  const quest=page.locator('.quest-copy')
  const radar=page.locator('.skill-radar .radar-orb')
  const fits=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1 &&
    [...document.querySelectorAll('.quest-row,.quest-top,.ledger-line')].every(el=>el.scrollWidth<=el.clientWidth+2)))
  try {
    await open(1)
    await page.locator('.Prismatic[open]').waitFor()
    await dialog.waitFor({state:'hidden',timeout:4200})
    await page.locator('.skill-radar').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}))
    await page.locator('.radar-awake').waitFor()
    assert.match(await page.locator('.radar-skill').evaluate(el=>getComputedStyle(el).animationName),/radar-prism/)
    await fits()
    await page.locator('.advisor-ledger').scrollIntoViewIfNeeded()
    assert(await page.locator('.advisor-ledger').evaluate(el=>el.getBoundingClientRect().top < innerHeight))
    assert.equal(await radar.count(),7)
    assert.equal(await page.locator('.radar-rim circle').count(),2)
    const values=page.locator('.radar-value').first()
    const expectOpacity=opacity=>page.waitForFunction(expected=>
      getComputedStyle(document.querySelector('.radar-value')).opacity===expected,opacity,{timeout:2000})
    const toggle=page.getByRole('button',{name:'Values',exact:true})
    await expectOpacity('0')
    if(phone)await toggle.tap()
    else {
      await page.locator('.skill-radar svg').hover()
      await expectOpacity('1')
      await page.mouse.move(1,1)
      await expectOpacity('0')
      await toggle.press('Enter')
    }
    await expectOpacity('1')
    assert.equal(await values.textContent(),'12%')
    await toggle.click()
    await expectOpacity('0')
    // BP meets goal, PM is half way. Check each radius from the chart center.
    const radius=i=>radar.nth(i).evaluate(el=>Math.round(Math.hypot(el.cx.baseVal.value-190,el.cy.baseVal.value-156)))
    assert.equal(await radius(2),80)
    assert.equal(await radius(3),40)
    await quest.focus()
    if(phone)await quest.tap()
    else await quest.press('Enter')
    await page.getByText('Copied',{exact:true}).waitFor()
    const text=await page.evaluate(()=>window.copied)
    assert.deepEqual(text.split('\n'),['! RPH Goal: $1,440  Off-track — $800','BP Goal: 2 apps',
      '! PM Goal: 5 PMs  Off-track — $6,000','! Warranty Attach: 18.0%  Off-track — 12%',
      'PC Basket Goal: $140','Office Goal: 25%'])
    await page.evaluate(()=>window.deny=true)
    await quest.click()
    const fallback=page.locator('.daily-quest textarea')
    await fallback.waitFor()
    assert.equal(await fallback.inputValue(),text)
    assert(await fallback.evaluate(el=>el.selectionEnd===el.value.length))
    await open(2)
    await page.locator('.Gold[open]').waitFor()
    await dialog.click()
    await dialog.waitFor({state:'hidden'})
    assert.equal(await radar.nth(2).getAttribute('cy'),'156')
    assert.match(await quest.innerText(),/HT Basket Goal/)
    assert.doesNotMatch(await quest.innerText(),/Office/)
    await open(3)
    await page.locator('.Silver[open]').waitFor()
    await page.keyboard.press('Escape')
    await dialog.waitFor({state:'hidden'})
    assert.equal(await radar.count(),0)
    await page.emulateMedia({reducedMotion:'reduce'})
    await open(4)
    assert.equal(await dialog.isVisible(),false)
    assert.equal(await page.locator('.radar-awake').count(),0)
    assert.equal(await page.locator('.quest-focus').count(),0)
    assert.equal(await page.locator('.quest-row').count(),4)
    if(!phone){
      for(const [index,tier] of ['Prismatic','Gold','Gold','Silver','Silver','Standard'].entries()){
        await open(5+index)
        assert.equal(await page.locator('.champion-opening.'+tier).count(),1)
      }
    }
    await page.setViewportSize({width:320,height:680})
    await page.waitForFunction(()=>innerWidth===320 && document.querySelector('.daily-quest').clientWidth>230)
    await fits()
    assert.deepEqual(errors,[])
    console.log(phone?'phone':'desktop','pass')
  } catch(e){console.log(errors.slice(0,2));throw e}
  await page.close()
}
}finally{await browser.close()}
