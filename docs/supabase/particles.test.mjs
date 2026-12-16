// Run from the repository root with Playwright and Chromium.
import assert from 'node:assert/strict'
const {chromium} = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')
const browser = await chromium.launch({headless:true})
try {
  for (const ratio of [0.5, 0.8, 1, 1.25, 2]) {
    const page = await browser.newPage({
      deviceScaleFactor:ratio,
      viewport:{width:Math.round(1440/ratio),height:Math.round(900/ratio)}
    })
    await page.setContent('<style>canvas{position:fixed;inset:0}</style><canvas id="gold"></canvas>')
    await page.evaluate(()=>{
      let seed=147
      Math.random=()=>((seed=seed*16807%2147483647)/2147483647)
      const callbacks=new Map()
      let id=0, now=0, clears=0, dots=[]
      window.requestAnimationFrame=fn=>{callbacks.set(++id,fn);return id}
      window.cancelAnimationFrame=key=>callbacks.delete(key)
      const ctx=document.querySelector('canvas').getContext('2d')
      const clear=ctx.clearRect.bind(ctx),draw=ctx.drawImage.bind(ctx)
      ctx.clearRect=(...args)=>{
        const m=ctx.getTransform()
        if(m.a*args[2]<ctx.canvas.width || m.d*args[3]<ctx.canvas.height) throw Error('partial clear')
        clears++
        dots=[]
        clear(...args)
      }
      ctx.drawImage=(img,x,y)=>{
        const m=ctx.getTransform()
        dots.push((y+img.height/2)*m.d/ctx.canvas.height)
        draw(img,x,y)
      }
      window.framesForTest=(frames,interval)=>{
        clears=0
        for(let i=0;i<frames;i++){
          now+=interval
          const pending=[...callbacks.values()]
          callbacks.clear()
          for(const fn of pending)fn(now)
        }
        return {loops:callbacks.size,clears,dots:dots.length,
          bands:new Set(dots.filter(y=>y>=0&&y<1).map(y=>Math.floor(y*5))).size,
          pixels:ctx.canvas.width*ctx.canvas.height}
      }
    })
    await page.addScriptTag({path:'wwwroot/js/particles.js'})
    const stats=await page.evaluate(()=>{
      eldenParticles.init('gold')
      eldenParticles.init('gold')
      return framesForTest(121,1000/120)
    })
    assert.equal(stats.loops,1)
    assert.equal(stats.dots,52)
    assert.equal(stats.bands,5)
    assert(stats.clears<=31 && stats.clears>=29)
    assert(stats.pixels<=1440000)
    await page.setViewportSize({width:2337,height:244})
    const resized=await page.evaluate(()=>{
      window.dispatchEvent(new Event('resize'))
      return framesForTest(250,100)
    })
    assert.equal(resized.bands,5)
    assert.equal(resized.dots,52)
    await page.emulateMedia({reducedMotion:'reduce'})
    await page.waitForFunction(()=>framesForTest(0,0).loops===0,undefined,{polling:25,timeout:2500})
    await page.emulateMedia({reducedMotion:'no-preference'})
    await page.waitForFunction(()=>framesForTest(0,0).loops===1,undefined,{polling:25,timeout:2500})
    const stopped=await page.evaluate(()=>{
      eldenParticles.stop()
      window.dispatchEvent(new Event('resize'))
      return framesForTest(5,34)
    })
    assert.equal(stopped.loops,0)
    assert.equal(stopped.clears,0)
    console.log('PASS display scale',ratio,'draws per second',stats.clears,'pixels',stats.pixels,'bands after 25s',resized.bands)
    await page.close()
  }
} finally {await browser.close()}
