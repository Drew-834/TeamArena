// The source packet arrives only from the authenticated leadership RPC.
// Only the active report syncs. Imports and historical comparisons are tab-local.
const instances = new WeakMap();
export function unmount(host) {
  const state = instances.get(host);
  if (state) {
    state.events.abort();
    host.shadowRoot?.replaceChildren();
    instances.delete(host);
  }
}
export function showRoster(host) {
  instances.get(host)?.search?.();
}
export function canLeave(host) {
  return !instances.get(host)?.dirty?.() ||
    window.confirm('Leave Leadership and discard unsaved changes? Save a roster copy first to keep them.');
}

function historyRows(rows) {
  const fields = {rph:'RPH',bpEff:'AppEff',pmEff:'PMEff',rating:'Surveys',w:'WarrantyAttach',
    pc:'PCBasket',ht:'HTBasket',office:'Office',services:'ServAttach'};
  return rows.map(({sourceId,name,former,company,values})=>{
    const team=/^Drew(s Crew)?-/i.test(former)?0:/^Matt( Nelsen)?-/i.test(former)?1:4;
    const dept=/Home Theater|-HT\b/i.test(former)?'H':/Computing|PC\/CA/i.test(former)?'C':/APPL/i.test(former)?'A':'G';
    const item={sourceId,name,former,company:company>0&&company!==99999?company:null,team,dept};
    for(const [key,field] of Object.entries(fields)){
      const value=values?.[field]?.trim();
      item[key]=value&&/^\d+(\.\d+)?$/.test(value)?Number(value):null;
    }
    return item;
  }).sort((a,b)=>a.team-b.team||a.former.localeCompare(b.former)||Number(a.rph==null)-Number(b.rph==null)||a.name.localeCompare(b.name));
}

export async function mount(host,packet,bridge,owner) {
  unmount(host);
  const shadow=host.shadowRoot||host.attachShadow({mode:'open'});
  const state={events:new AbortController(),bridge,owner,sharedKey:'report-'+packet.current.date};
  instances.set(host,state);
  try {
    const css=document.createElement('link');
    css.rel='stylesheet';
    css.href=new URL('../css/leadership.css?v=2',import.meta.url).href;
    await new Promise((resolve,reject)=>{
      css.onload=resolve;
      css.onerror=()=>reject(Error('Dashboard stylesheet unavailable'));
      shadow.append(css);
    });
    if(!host.isConnected||state.events.signal.aborted)return;
    render(shadow,state,packet);
  } catch(error) {
    unmount(host);
    throw error;
  }
}

function render(shadow,state,packet) {
  const shell=document.createElement('div');
  shell.className='leadership-view';
  shell.innerHTML="\n<div id=\"arena-leadership\">\n  <div class=\"review-views\" aria-label=\"Leadership views\">\n    <section data-variant=\"Teams\" aria-label=\"Teams\"><div class=\"ta-stage\" aria-label=\"Teams\"></div></section>\n    <section data-variant=\"Focus Five\" aria-label=\"Focus Five\" hidden><div class=\"ta-stage\" aria-label=\"Focus Five\"></div></section>\n    <section data-variant=\"Scorecard\" aria-label=\"Scorecard\" hidden><div class=\"ta-stage\" aria-label=\"Scorecard\"></div></section>\n    <section data-variant=\"Impact\" aria-label=\"Impact\" hidden><div class=\"ta-stage\" aria-label=\"Impact\"></div></section>\n    <section data-variant=\"Coaching\" aria-label=\"Coaching\" hidden><div class=\"ta-stage\" aria-label=\"Coaching\"></div></section>\n  </div>\n</div>\n\n<input hidden type=\"file\" id=\"load-teamarena\" accept=\".json,.csv,application/json,text/csv\">\n";
  shadow.append(shell);
  const root=shadow.getElementById('arena-leadership');

  const teams=['Drew','Matt','Mike','Prasanna'].map((name,id)=>({id,name,color:['#dbb75e','#83b9bf','#b498cc','#92b48a'][id]}));
  const leaderFocus=teams.map(()=>null);
  const focusState=()=>leaderFocus.some(Boolean)?{focus:leaderFocus.slice()}:{};
  const programField=p=>p.program?{program:true}:{};
  const boardIndex=new Map(),boardReview=[];
  const aliasKey=p=>p?.store==='1411'&&p.report==='2026-12-13'?p.name.trim().normalize('NFC').toLowerCase():'';
  function readBoard(rows,columns,review){
    const src=new Map(rows.map(p=>[p.sourceId,p]));
    const keyAt=id=>{
      const name=aliasKey(src.get(id));
      if(!name||boardIndex.has(name))throw Error('Check whiteboard name and source row.');
      return name;
    };
    columns.forEach((parts,team)=>parts.forEach((ids,group)=>ids.forEach((id,pos)=>{
      if(id==null)return;
      const key=keyAt(id),program=group===1;
      boardIndex.set(key,{team,program,pos,fixed:true});
      const p=src.get(id);p.team=team;if(program)p.program=true;
    })));
    for(const slot of review){
      const keys=slot.options.map(id=>{
        const next=keyAt(id);
        boardIndex.set(next,{team:slot.team,program:slot.program,pos:slot.slot,fixed:false});
        return next;
      });
      boardReview.push({...slot,keys});
    }
  }
  const boardOwner=p=>boardIndex.get(aliasKey(p));
  function boardSuggestions(){
    const index=new Map();
    for(const p of people){const name=aliasKey(p);if(name)index.set(name,index.has(name)?null:p);}
    const fixed=people.filter(p=>p.team===4&&boardOwner(p)?.fixed&&index.get(aliasKey(p))===p);
    const review=boardReview.map(slot=>({...slot,choices:slot.keys.map(key=>index.get(key)).filter(Boolean)}))
      .filter(slot=>slot.choices.length&&!slot.choices.some(p=>p.team===slot.team))
      .map(slot=>({...slot,choices:slot.choices.filter(p=>p.team===4)})).filter(slot=>slot.choices.length);
    return {fixed,review};
  }
  function placeOnBoard(p){
    const slot=boardOwner(p);
    if(slot&&p.team===4){p.team=slot.team;p.program=slot.program;}
  }
  const dept={C:'Computers',H:'Home Theater',M:'Mobile',A:'Appliances',G:'General'};
  const source=historyRows(packet.history);
  const people=source.map((p,id)=>({...p,id,short:p.name.trim().split(/\s+/)[0],number:null,direct:true,demo:false}));
  const hasHistory=()=>people.some(p=>p.direct);
  const hasStore=()=>people.some(p=>p.store);
  const reportedStore=()=>people.find(p=>p.store)?.store;
  const isEstimate=(m,x)=>x!=null&&hasStore()&&(m.id==='p'||m.id==='w');
  const tracked={r:'rph',b:'bpEff',p:'pmEff',s:'rating',w:'w',c:'pc',t:'ht',o:'office',v:'services',a:'audioRate'};
  const directValue=(p,m)=>{
    const x=p[tracked[m.id]];
    if(p.store){
      // Preserve returns, adjustments and no-sales records, but do not score them.
      if(!(p.rev>0))return null;
      if(m.id==='s'&&!(p.n>0)||m.id==='r'&&(!(p.h>0)||!(x>0)))return null;
      if(m.low){
        const units=p[m.id==='b'?'bp':'pm'];
        if(units===0)return Infinity;
        if(units<0||!(x>0))return null;
        return x;
      }
    }
    if(x==null||m.id==='s'&&x===0||m.id==='w'&&x>100)return null;
    // The original tracker uses amounts of $20,000 or more to signal zero signups.
    if(m.low){
      const units=p[m.id==='b'?'bp':'pm'];
      if(units===0||x===0||units==null&&x>=20000)return Infinity;
    }
    return x;
  };
  const perHour=p=>p.direct?p.rph:(p.rev>0&&p.h>0?p.rev/p.h:null);
  let usePace=false;
  const weightOf=p=>p.store&&!(p.rev>0)?0:Math.max(0,(usePace?perHour(p):p.rev)||0);
  const volume=ps=>total(ps,weightOf);
  const weightLabel=()=>usePace?'RPH':'Sales';
  const displaySize=p=>weightOf(p)>0?dollars(weightOf(p)):'—';
  const volumeLabel=ps=>usePace?(rate(ps,byId.r)==null?'—':dollars(rate(ps,byId.r))+' / hr'):amount(volume(ps)||null);
  const salesRanges=[
    {min:60000,name:'$60k+'},{min:40000,name:'$40k – $59,999'},{min:20000,name:'$20k – $39,999'},
    {min:10000,name:'$10k – $19,999'},{min:0,name:'Under $10k'}
  ].map((t,id)=>({...t,id}));
  const rangeFor=p=>p.rev>0?salesRanges.find(t=>p.rev>=t.min)?.id:-1;
  const showSalesRanges=()=>hasStore()&&!usePace;
  const metrics=[
    ['w','Warranty','Warranty',15,4,'%',null,'shield'],
    ['r','Revenue / hour','RPH',1000,7,'$',null,'bolt'],
    ['b','BP efficiency','BP eff.',6000,7,'$',null,'diamond'],
    ['p','PM efficiency','PM eff.',3000,4,'$',null,'moon'],
    ['s','5-star rating','5-star',4.7,3,'★',null,'star'],
    ['c','PC basket','PC basket',140,5,'$','C','box'],
    ['o','Office attach','Office',25,4,'%','C','book'],
    ['t','HT basket','HT basket',300,5,'$','H','box'],
    ['v','Services','Services',25,5,'%','H','spark'],
    ['a','Audio attach','Audio',null,0,'%','H','sound']
  ].map(([id,name,short,goal,weight,unit,role,icon])=>({id,name,short,goal,weight,unit,role,icon,low:id==='p'||id==='b'}));
  const byId=Object.fromEntries(metrics.map(m=>[m.id,m]));
  const core=metrics.slice(0,5);
  const total=(xs,fn)=>xs.reduce((n,x)=>n+fn(x),0);
  const teamRows=t=>people.filter(p=>p.team===t.id);
  const applicable=(p,m)=>!m.role||p.dept===m.role;
  // Blank inputs have no score. Explicit zero signups are different from missing data.
  const sourceField={r:'h',w:'w',p:'pm',b:'bp',s:'stars',c:'basket',t:'basket',o:'units',v:'units',a:'audio'};
  function valid(p,m){
    if(p.direct)return applicable(p,m)&&directValue(p,m)!=null;
    return p.rev>0&&applicable(p,m)&&p[sourceField[m.id]]!=null&&
      (m.id!=='s'||p.n>0)&&(m.id!=='r'||p.h>0)&&(!m.role||p.sales>0);
  }
  const listFor=(xs,m)=>xs.filter(p=>valid(p,m));
  const fmtNum=(n,d=0)=>n.toLocaleString('en-US',{maximumFractionDigits:d});
  const dollars=n=>'$'+fmtNum(n);
  const cash=n=>n>=1000000?'$'+fmtNum(n/1e6,2)+'m':n<1000?dollars(n):'$'+fmtNum(n/1000,1)+'k';
  const pct=(n,d=1)=>n>0&&n<0.05?'&lt;0.1%':fmtNum(n,d)+'%';
  const fmt=(m,x)=>{
    if(x==null)return '—';
    if(!Number.isFinite(x))return m.id==='p'?'0 PM':'0 BP';
    const d=m.unit==='★'?2:m.unit==='$'?0:1;
    const wrapped=v=>m.unit==='$'?dollars(v):m.unit==='★'?v.toFixed(2):pct(v);
    if(m.goal&&Number(x.toFixed(d))===m.goal&&!achieved(m,x))return (m.low?'&gt;':'&lt;')+wrapped(m.goal);
    return wrapped(x);
  };
  const target=m=>m.goal==null?'Tracking':(m.low?'≤':'≥')+(m.id==='s'?fmtNum(m.goal,2):fmt(m,m.goal));
  const rate=(xs,m)=>{
    const ps=listFor(xs,m);
    if(!ps.length)return null;
    const sum=f=>total(ps,f);
    if(ps.some(p=>p.direct)){
      const x=p=>p.direct?directValue(p,m):rate([p],m);
      if(ps.length===1)return x(ps[0]);
      if(!usePace&&m.low){
        const key=m.id==='b'?'bp':'pm';
        // Paid membership efficiency has a different eligible revenue base in store exports.
        // Preserve the reported rate and combine it by sales, never divide total revenue by raw PM units.
        if(!(key==='pm'&&ps.some(p=>p.store))&&ps.every(p=>p[key]!=null))return sum(p=>p.rev)/sum(p=>p[key]);
      }
      if(m.id==='r'&&!usePace&&ps.every(p=>p.h>0)){
        // The reported sales/hour field includes share cart. Use the reported hourly rates with hours.
        return sum(p=>p.store?x(p)*p.h:p.rev)/sum(p=>p.h);
      }
      if(m.id==='s'&&ps.every(p=>p.n>0))return sum(p=>x(p)*p.n)/sum(p=>p.n);
      if(m.low||m.id==='w'){
        const basis=volume(ps);
        if(!basis)return null;
        return m.low?basis/sum(p=>weightOf(p)/x(p)):sum(p=>weightOf(p)*x(p))/basis;
      }
      // Historical rates lack hours, survey counts and transaction counts.
      if(m.id==='r'&&!usePace)return sum(p=>p.rev)/sum(p=>p.rev/x(p));
      return sum(x)/ps.length;
    }
    const rev=sum(p=>p.rev);
    switch(m.id){
      case 'r':return rev/sum(p=>p.h);
      case 'b':return rev/sum(p=>p.bp);
      case 'p':return rev/sum(p=>p.pm);
      case 's':return sum(p=>p.stars)/sum(p=>p.n);
      case 'w':return sum(p=>p.w*p.rev)/rev;
      case 'c':case 't':return sum(p=>p.basket*p.sales)/sum(p=>p.sales);
      case 'a':return 100*sum(p=>p.audio)/sum(p=>p.sales);
      default:return 100*sum(p=>p.units)/sum(p=>p.sales);
    }
  };
  const pace=(m,x)=>m.goal==null||x==null?null:m.low?m.goal/x:x/m.goal;
  const achieved=(m,x)=>pace(m,x)!=null&&pace(m,x)>=1-1e-9;
  const shade=(m,x)=>pace(m,x)==null?'muted':achieved(m,x)?'met':pace(m,x)>=.9?'close':'behind';
  const measure=(p,m)=>rate([p],m);
  const singleScore=p=>{
    const pool=metrics.filter(m=>m.weight&&valid(p,m));
    return total(pool,m=>{
      const n=pace(m,measure(p,m))*100;
      return m.weight*(n>100?100+Math.min(25,15*Math.log1p((n-100)/20)):n);
    })/total(pool,m=>m.weight);
  };
  const unassigned={id:4,name:'Unassigned',key:'none',color:'#c0c3ca'};
  Object.freeze(teams);
  const squads=Object.freeze([...teams,unassigned]);
  const activeTeams=()=>teamRows(unassigned).length?squads:teams;
  const scored=metrics.filter(m=>m.weight);
  const scoreText=ps=>scoreFmt(groupScore(ps));
  const scoreFmt=x=>x==null?'—':x.toFixed(1);
  const selectable=s=>s.screen==='team'?metrics:s.screen==='home'&&s.idx===2?core:scored;
  const opportunities={};
  function recalculate(){
    usePace=people.some(p=>p.direct&&!(p.rev>0)&&scored.some(m=>valid(p,m)));
    people.forEach(p=>{
      p.score=scored.some(m=>valid(p,m))?singleScore(p):null;
      p.rank=p.store&&p.company===999999?null:p.company??null;
      p.tier=null;
    });
    for(const p of people){
      if(p.rank)p.tier=p.rank<=125?'Prismatic':p.rank<=250?'Gold':p.rank<=500?'Silver':null;
    }
    metrics.forEach(m=>opportunities[m.id]=total(people,p=>exposure(p,m)));
  }
  function groupScore(ps){
    const eligible=ps.filter(p=>p.score!=null);
    const base=volume(eligible);
    return base?total(eligible,p=>weightOf(p)*p.score)/base:null;
  }
  // A selected metric's share is calculated over everyone below goal, including those outside the top five.
  function exposure(p,m){
    const at=pace(m,measure(p,m));
    return at==null||at>=1-1e-9?0:weightOf(p)*m.weight*(1-at);
  }
  recalculate();
  const share=(ps,m)=>opportunities[m.id]?100*total(ps,p=>exposure(p,m))/opportunities[m.id]:0;
  const order=(ps,m)=>listFor(ps,m).sort((a,b)=>exposure(b,m)-exposure(a,m)||weightOf(b)-weightOf(a));
  const top=m=>order(people,m).filter(p=>exposure(p,m)>0).slice(0,5);
  function changeNeeded(p,m){
    const distance=m.goal-measure(p,m);
    switch(m.id){
      case 'b':return Math.ceil(p.rev/m.goal)-p.bp;
      case 'p':return Math.ceil(p.rev/m.goal)-p.pm;
      case 's':return Math.ceil((m.goal*p.n-p.stars)/(5-m.goal)-1e-8);
      case 'w':return Math.ceil(p.rev*distance/100-1e-8);
      case 'r':return p.h*m.goal-p.rev;
      case 'c':case 't':return p.sales*distance;
      default:return Math.ceil(p.sales*m.goal/100)-p.units;
    }
  }
  function action(p,m){
    if(p.direct){
      const delta=m.goal-measure(p,m);
      if(m.id==='b'&&p.rev>0&&p.bp!=null){
        const n=Math.max(1,Math.ceil(p.rev/m.goal)-p.bp);
        return '+'+n+' BP'+(n===1?'':'s');
      }
      if(m.low)return '≤'+dollars(m.goal);
      if(m.unit==='%')return '+'+fmtNum(delta,2)+' pp';
      return '+'+(m.id==='s'?fmtNum(delta,2)+' ★':dollars(delta)+(m.id==='r'?' / hr':''));
    }
    const x=changeNeeded(p,m);
    const unit={b:'BP',p:'PM',s:'5★ survey',o:'Office sale',v:'service'}[m.id];
    return unit?'+'+x+' '+unit+(x===1?'':'s'):'+'+dollars(x)+' '+({r:'sales',w:'warranty',c:'add-ons',t:'add-ons'}[m.id]||'');
  }
  function scenario(p,m,ids){
    if(!ids.includes(p.id)||exposure(p,m)===0)return p;
    if(p.direct){
      const next={...p,[tracked[m.id]]:m.goal};
      if(m.id==='b'&&p.rev>0&&p.bp!=null){
        next.bp=Math.max(p.bp+1,Math.ceil(p.rev/m.goal));next.bpEff=p.rev/next.bp;
      }else if(m.low)next[m.id==='b'?'bp':'pm']=null;
      if(m.id==='r'&&next.h>0&&!p.store)next.rev=next.h*m.goal;
      return next;
    }
    const n=changeNeeded(p,m);
    switch(m.id){
      case 'b':return {...p,bp:p.bp+n};
      case 'p':return {...p,pm:p.pm+n};
      case 'w':return {...p,w:m.goal};
      case 's':return {...p,n:p.n+n,stars:p.stars+5*n};
      case 'r':return {...p,rev:p.rev+n};
      case 'c':case 't':return {...p,basket:m.goal};
      default:return {...p,units:p.units+n};
    }
  }


  const map=(a,f)=>a.map(f).join('');
  const repeat=(n,f)=>Array.from({length:n},(_,i)=>f(i)).join('');
  const uid=(()=>{let i=0;return ()=>`ta-art-${++i}`;})();
  const path=d=>`<path d="${d}"/>`;
  function icon(name,size=16){
    const icons={
      shield:'M12 2 3.5 5.5v6C4 17 8 20 12 22q8-4 8.5-10.5v-6ZM12 6v12l5-5V8Z',
      bolt:'M14 2 4 14h7l-1 8 10-13h-7Z',
      diamond:'m3 9 4-5h10l4 5-9 12Zm0 0h18m-13 0 4 12 4-12-4-5Z',
      moon:'M20 16A9 9 0 1 1 9 3a9 9 0 0 0 11 13ZM16 3v6M13 6h6',
      star:'m12 2 3 6.4 7 1-5 5 1.2 7-6.2-3.5-6.2 3.5 1.2-7-5-5 7-1Z',
      box:'M3 7h18l-2 13H5ZM8 9V6a4 4 0 0 1 8 0v3',
      book:'M12 21q-4-3-10-2V4q6-1 10 2 4-3 10-2v15q-6-1-10 2ZM12 6v15',
      spark:'M10 3Q9 12 2 13q7 1 8 9 1-8 8-9-7-1-8-10Zm9-1v6m-3-3h6',
      sound:'M3 9h4l5-5v16l-5-5H3Zm13-2q4 5 0 10m3-13q6 8 0 16',
      crown:'m2 6 5 4 5-7 5 7 5-4-3 11H5ZM6 21h12',
      users:'M16 20v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M9 10a4 4 0 1 0 0-8 4 4 0 1 0 0 8ZM17 3q6 4 0 7m1 4q4 1 4 6',
      rules:'M3 5h11m4 0h3M3 12h4m4 0h10M3 19h11m4 0h3M14 3h4v4h-4ZM7 10h4v4H7ZM14 17h4v4h-4Z',
      back:'M20 12H4m7-7-7 7 7 7',next:'m9 5 7 7-7 7',down:'m5 9 7 7 7-7',
      edit:'m4 15 12-12 5 5L9 20l-6 1Zm10-10 5 5',
      undo:'m3 10 5-5m-5 5 5 5m-4-5h10q7 0 7 9',
      play:'M6 3v18l15-9Z',check:'m4 12 5 5L20 6',close:'m5 5 14 14M19 5 5 19',move:'M3 7h17l-4-4M21 17H4l4 4',
      plus:'M4 12h16M12 4v16',arrow:'M3 12h17m-6-6 6 6-6 6',person:'M4 21q0-7 8-7t8 7M12 11a4 4 0 1 0-.01 0Z',
      minus:'M4 12h16',handle:'M8 5h.25M8 12h.25M8 19h.25M15.75 5H16M15.75 12H16M15.75 19H16',
      out:'M15 5H4v14h11M10 12h12m-5-5 5 5-5 5'
    };
    return `<svg class="ta-icon" width="${size}" height="${size}" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round" stroke-width="${name==='handle'?3:1.65}">${path(icons[name]||icons.spark)}</svg>`;
  }

  const stages=[...root.querySelectorAll('.ta-stage')];
  const titles=stages.map(el=>el.parentElement.dataset.variant);
  const standalone=true;
  const styleOptions=stages.map(()=>({animation:true,bar:6}));
  const fresh=index=>({idx:index,focusPage:0,screen:'home',reveal:false,query:'',scope:'all',compare:'',rosterPart:'all',m:index===3?'p':'w',team:0,player:0,edit:0,stack:[],mode:'rates',selected:[0],goals:false});
  const views=stages.map((_,i)=>fresh(i));
  const esc=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
  const teamOf=p=>squads[p.team];
  const label=p=>esc(p.name);
  const short=p=>{
    if(!p.short)return 'Profile';
    const names=p.name?.trim().split(/\s+/)||[];
    const duplicate=people.some(q=>q.id!==p.id&&q.short.toLowerCase()===p.short.toLowerCase());
    const brief=p.short.length>11?p.short.slice(0,10)+'…':p.short;
    return esc(brief+(duplicate&&names.length>1?' '+names.at(-1)[0]+'.':''));
  };
  const deptTitle=p=>dept[p.dept];

  const tone=(m,x)=>pace(m,x)>=.9?'var(--amber)':`color-mix(in srgb,var(--copper) ${Math.max(15,Math.min(100,(1-pace(m,x))*235))}%,var(--amber))`;
  const val=(m,x)=>`<b class="num ${shade(m,x)}">${fmt(m,x)}</b>`;
  const rawShare=(ps,m)=>opportunities[m.id]&&listFor(ps,m).length?pct(share(ps,m)):'—';
  const gappable=(ps,m)=>listFor(ps,m).filter(p=>exposure(p,m)>0);
  const amount=n=>n==null?'—':cash(n);
  const grade=x=>x==null?'muted':x>=100?'met':x>=90?'close':'behind';
  const button=(a,v,h,cls='',aria='',x='')=>`<button class="cursor-interaction ${cls}" type="button" data-act="${a}" data-val="${v}" ${aria?`aria-label="${esc(aria)}"`:''} ${x}>${h}</button>`;
  const ctl=(a,v,txt,i,cls='')=>button(a,v,(i?icon(i,16):'')+txt,`control ${cls}`);
  const openTeam=(t,h,c,k='')=>button('team',t.id,h,c,'',`data-t="${t.id}" ${c.startsWith('team-panel')?`data-zone="${t.id}"`:''} style="--tc:${t.color}"${k?` data-k="${k}"`:''}`);
  const profile=(p,h,c)=>button('player',p.id,h,c,'',`data-p="${p.id}" ${p.store&&c==='person-grid person'?`draggable="true" data-drag="${p.id}"`:''} style="--tc:${teamOf(p).color}"`);
  const ornament=()=>`<span class="ornament" aria-hidden="true"><i></i></span>`;
  const titleText=name=>`<h2>${name}</h2>`;
  const legend=(simple=false)=>`<span class="legend"><span class="met">At goal</span><span class="close">${simple?'Close':'90–99%'}</span><span class="behind">${simple?'Behind':'Under 90%'}</span></span>`;
  // Up to goal, distance is proportional to attainment. Above goal, taper
  // smoothly into the remaining space so outliers do not flatten the scale.
  function gauge(m,x){
    if(m.id==='s')return {mark:m.goal*20,fill:Math.min(100,Math.max(0,x*20))};
    const mark=58,room=100-mark,ratio=Math.max(0,pace(m,x));
    const fill=ratio<=1?ratio*mark:100-room/(1+(ratio-1)*mark/room);
    return {mark,fill};
  }
  function ruler(m,x){
    if(!m.weight||x==null)return '<span class="no-scale"></span>';
    const pc=pace(m,x)*100,{mark,fill}=gauge(m,x);
    return `<span class="scale ${shade(m,x)}" role="img" style="--goal:${mark.toFixed(3)}%" aria-label="${m.name} ${fmt(m,x)}, ${pct(pc)} of goal, target ${target(m)}"><i style="width:${fill.toFixed(3)}%"></i><em></em></span>`;
  }
  const line=(fraction,color='currentColor')=>`<span class="length" aria-hidden="true"><i style="width:${Math.min(100,fraction).toFixed(3)}%;background:${color}"></i></span>`;
  const noOpportunities=m=>`<div class="empty">${listFor(people,m).length?'Everyone with data meets this goal.':'No results for this metric yet.'}</div>`;
  function metricPicker(s){
    return `<label class="picker"><select class="cursor-interaction" aria-label="Focus metric" data-change="metric">${map(selectable(s),m=>`<option value="${m.id}"${s.m===m.id?' selected':''}>${m.name}</option>`)}</select>${icon('down',13)}</label>`;
  }
  function header(s){
    const zone=s.screen;
    return `<header class="app-top">
      ${button('home','',`<span class="brand-diamond" aria-hidden="true"></span>Team Arena`,'wordmark','Team Arena home')}
      <div class="mast"><span>${hasStore()?'Store '+reportedStore():'Leader dashboard'}</span><small>${sheetName(workspace,true)} <span class="peek"><i>◆</i> ${people.length} ${people.length===1?'advisor':'advisors'}</span></small></div>
      <nav aria-label="Manage teams">${ctl('roster','','Roster','users',zone==='roster'?'active':'')}
        ${hasHistory()||people.some(p=>p.tier)?ctl('gallery','','Champions',null,zone==='player'?'active':''):''}
        ${button('rules','',icon('rules',17)+`<span>Goals</span>`,'control rules-btn'+(zone==='rules'?' active':''),'Goals and weights')}
      </nav>
    </header>${standalone&&zone==='home'?`<nav class="view-tabs" aria-label="Dashboard views">${map(titles,(title,i)=>button('tab',i,title,'tab','',`aria-pressed="${i===s.idx}"`))}</nav>`:''}`;
  }
  const viewNames=['Team performance','Focus Five','KPI scorecard','Store impact','Coaching plan'];
  const rollup=(m,x)=>`<b class="num ${shade(m,x)}">${isEstimate(m,x)&&Number.isFinite(x)?'<span class="est" aria-label="Estimated">≈</span>':''}${fmt(m,x)}</b>`;
  function storeStrip(s){
    if(!hasStore())return '';
    return `<div class="store-strip" role="group" aria-label="Store KPI results">${map(core,m=>{
      const x=rate(people,m);
      return button('metric',m.id,`<span class="store-caption">${m.short}</span>${rollup(m,x)}${ruler(m,x)}<small>${target(m)}</small>`,
        'store-result','Focus on '+m.name+', '+(isEstimate(m,x)?'estimated ':'')+fmt(m,x)+', goal '+target(m),`aria-pressed="${s.m===m.id}"`);
    })}</div>`;
  }
  function heading(s){
    if(s.idx===1)return focusHeading(s);
    const m=byId[s.m],x=rate(people,m);
    const quiet=s.idx===0;
    return `<div class="view-heading"><div class="heading-left"><h1>${viewNames[s.idx]}</h1>${[0,2].includes(s.idx)?legend(quiet):''}</div>
      <div class="selector">${quiet?button('showValues','',s.reveal?'Hide values':'Show values','control toggle-values','',`aria-pressed="${s.reveal}"`):''}${metricPicker(s)}
      <span class="headline-actual${quiet&&hasStore()&&core.includes(m)?' repeat-value':''}" aria-live="polite">Store ${rollup(m,x)}<small>Goal ${target(m)}</small></span></div></div>${coverage(quiet)}`;
  }
  function coverage(quiet=false){
    if(!hasHistory())return '';
    const count=people.filter(p=>p.score!=null).length;
    if(hasStore()){
      const flagged=people.filter(p=>p.store&&p.w>100).length;
      const sale=total(people,p=>p.rev||0);
      if(quiet)return `<div class="coverage store-coverage"><span>Store performance <span class="peek coverage-values">${count}/${people.length} scored · ${dollars(sale)} net direct sales</span></span><span>${flagged?ctl('flags','','Review warranty',null,'link flags-link'):''}${ctl('rules','','How it works',null,'link')}</span></div>`;
      return `<div class="coverage store-coverage"><span>${count} of ${people.length} scored <i>·</i> ${dollars(sale)} net direct sales</span><span>${flagged?ctl('flags','',flagged+' warranty flag'+(flagged===1?'':'s'),null,'link flags-link'):''} ≈ estimate ${ctl('rules','','How it works',null,'link')}</span></div>`;
    }
    return `<div class="coverage"><span class="peek">${count} of ${people.length} with results</span><span>${usePace?'Estimated impact · RPH assumes equal hours':'Sales-weighted impact'} ${ctl('rules','','How it works',null,'link')}</span></div>`;
  }
  function sub(s,name,actions=''){
    const prev=s.stack.at(-1);
    const label={breakdown:'By leader',team:squads[prev?.team]?.name,player:short(people[prev?.player]||{short:'Profile'}),edit:'Edit',roster:'Roster',add:'Add people',rules:'Goals',tracker:'Tracker'}[prev?.screen]||titles[s.idx];
    return `<div class="page-heading"><div class="crumb">${ctl('back','',label,'back','link')}<h1>${name}</h1></div><div class="actions">${actions}</div></div>`;
  }
  function focusTitle(m,useTitle=true){
    const a=top(m);
    if(!a.length)return useTitle?titleText('Focus Five'):'';
    return `<div class="focus-title">${useTitle?titleText('Focus Five'):''}<span class="peek"><strong>${pct(share(a,m))}</strong> of the ${m.short} opportunity</span></div>`;
  }
  function unassignedLine(m){
    const ps=teamRows(unassigned);
    if(!ps.length)return '';
    if(hasStore()&&ps.length===people.length)return button('roster','',`<span>Unassigned <span class="peek">· ${ps.length}</span></span><span>Manage roster ${icon('next',13)}</span>`,'loose first-assign');
    return openTeam(unassigned,`<span>Unassigned <span class="peek">· ${ps.length}</span></span><span><span class="peek">${rawShare(ps,m)} of opportunity</span> ${icon('next',13)}</span>`,'loose');
  }
  function overview(s){
    const m=byId[s.m],metricsShown=m.role?[m,...core]:core;
    const ranked=[...teams].filter(t=>groupScore(teamRows(t))!=null).sort((a,b)=>groupScore(teamRows(b))-groupScore(teamRows(a)));
    const cards=map(teams,t=>{
      const ps=teamRows(t),n=groupScore(ps),rank=ranked.indexOf(t)+1;
      const active=ps.filter(p=>p.score!=null).length;
      const pinned=byId[leaderFocus[t.id]];
      if(!ps.length)return openTeam(t,`<span class="leader-head"><span>${t.name}</span>${icon('next',15)}</span>
        <span class="assign-target">${icon('plus',21)}<strong>Assign people</strong><small>${hasStore()?'Drop advisors here':'Drop a group here'}</small></span>`,'team-panel vacant');
      return openTeam(t,`<span class="leader"><span class="leader-head"><span>${t.name}</span>${icon('next',16)}</span>
        <span class="score-line peek"><b class="num ${grade(n)}">${scoreText(ps)}</b><span>${rank?'#'+rank+' · ':''}${ps.length} ${ps.length===1?'advisor':'advisors'}</span></span></span>
        ${leaderFocus.some(Boolean)?`<span class="leader-priority${pinned?'':' secondary-focus'}">${pinned?icon('star',12)+' '+pinned.short:'Store · '+m.short}</span>`:''}
        <span class="kpi-rows">${map(metricsShown,k=>{
          const x=rate(ps,k);
          return `<span class="kpi-row ${m===k?'chosen':''}"><span><span>${k.short}</span>${rollup(k,x)}</span>${ruler(k,x)}</span>`;
        })}</span><span class="team-impact"><span>${m.short} opportunity</span><b class="num peek">${rawShare(ps,m)}</b></span>
        <span class="team-share">${line(share(ps,m),'var(--brass)')}</span>
        ${hasStore()?`<small class="incomplete scored-total peek">${active}/${ps.length} scored · ${ps.filter(p=>p.program).length} RP</small>`:active<ps.length?`<small class="incomplete peek">${active} with results</small>`:''}`,'team-panel');
    });
    const vacancies=teams.filter(t=>!teamRows(t).length).length;
    return `${storeStrip(s)}<div class="four team-board ${vacancies===2?'pair':''} ${hasStore()&&vacancies===4?'first-team':''}">${cards}</div>${unassignedLine(m)}${!hasStore()&&vacancies&&formerList().length?'<div class="quick-drop">'+origins()+'</div>':''}${fiveRows(m,true)}`;
  }
  function fiveRows(m,compact=false){
    const a=top(m),max=a.length?share([a[0]],m):1,largest=Math.max(1,...a.map(weightOf));
    return `<section class="focus-section"><div class="section-title">${compact?focusTitle(m):`<div class="focus-title">${titleText(m.name)}${focusTitle(m,false)}</div>`}<small>${m.role?dept[m.role]:'All departments'} <span class="peek">· ${m.weight}×</span></small></div>
    ${a.length?`<div class="person-grid labels"><span>Advisor</span><span>Leader</span><span>${weightLabel()}</span><span>${m.short}</span><span><span class="long-caption">Share of store opportunity</span><span class="short-caption">Opportunity</span></span><span></span></div>`:''}
    ${map(a,(p,i)=>{
      const x=measure(p,m),piece=share([p],m);
      return profile(p,`<span class="person-id"><i class="peek">${i+1}</i><span>${label(p)}<small>${teamOf(p).name}</small></span></span><span class="leader-id">${teamOf(p).name}</span><span class="focus-volume"><span class="num peek">${displaySize(p)}</span>${line(100*weightOf(p)/largest,'#afa798')}</span><span class="focus-kpi">${val(m,x)}${ruler(m,x)}</span>
        <span class="gap-col ${shade(m,x)}">${line(100*piece/max,tone(m,x))}<b class="num peek">${pct(piece)}</b></span>${icon('next',14)}`,'person-grid person');
    })||noOpportunities(m)}</section>`;
  }
  const fourSummary=(m,ids)=>`<div class="four brief">${map(teams,t=>{
    const ps=teamRows(t),x=rate(ps,m),next=ids?rate(ps.map(p=>scenario(p,m,ids)),m):null;
    return openTeam(t,`<span class="leader-head">${t.name}${icon('next',14)}</span><span class="compare-numbers">${rollup(m,x)}${ids?icon('arrow')+rollup(m,next):`<small>${rawShare(ps,m)} opportunity</small>`}</span>${ruler(m,ids?next:x)}`,'small-team');
  })}</div>${unassignedLine(m)}`;
  const focusPages=[['w','r','b','p'],['s','c','t','o','v','a']];
  const focusNames=['Core KPIs','Rating & departments'];
  function focusHeading(s){
    const controls=map(focusNames,(name,i)=>button('focusPage',i,`<span>${i+1}</span>${name}`,'seg','',`aria-pressed="${s.focusPage===i}"`));
    return `<div class="view-heading"><h1>Focus Five</h1><nav class="segments focus-pages" aria-label="Focus Five pages">${controls}</nav></div>${coverage()}`;
  }
  function focusPanel(m){
    const x=rate(people,m),a=m.weight?top(m):[],max=a.length?share([a[0]],m):1;
    const meta=`<span class="rank-title">${icon(m.icon,19)}<span>${m.name}</span></span>
      <span class="rank-target">${x==null?'':`<span>${m.role?dept[m.role]:'Store'} ${rollup(m,x)}</span>`}
      <span>${m.weight?'Goal '+target(m):'Tracking only'}</span></span>`;
    const header=m.weight?button('focusMetric',m.id,meta+icon('next',15),'rank-heading','', 'title="View by leader"'):`<div class="rank-heading">${meta}</div>`;
    let body;
    if(a.length){
      body=`<div class="rank-line rank-labels"><span>Advisor</span><span>${weightLabel()}</span><span>Result</span><span title="Share of store opportunity">Opportunity</span></div>
        ${map(a,(p,i)=>{
          const result=measure(p,m),portion=share([p],m);
          return profile(p,`<span class="rank-name"><i>${i+1}</i><span>${label(p)}<small>${teamOf(p).name}</small></span></span>
            <span class="rank-sales num">${displaySize(p)}</span>
            <span class="rank-result">${val(m,result)}${ruler(m,result)}</span>
            <span class="rank-share">${line(100*portion/max,tone(m,result))}<b class="num">${pct(portion)}</b></span>`,'rank-line rank-advisor');
        })}`;
    }else{
      const message=x==null?'No results reported':m.weight?'All reported results meet goal':'No goal set';
      body=`<div class="rank-empty">${m.role?dept[m.role]+' · ':''}${message}</div>`;
    }
    return `<section data-kpi="${m.id}" class="rank-panel${a.length?'':' no-ranks'}" aria-label="${m.name}">${header}${body}</section>`;
  }
  function focus(s){
    const next=1-s.focusPage;
    const flip=next?focusNames[next]+icon('arrow',16):icon('back',16)+focusNames[next];
    return `<div class="rank-panels" aria-label="${focusNames[s.focusPage]}" role="group" data-page="${s.focusPage}">${map(focusPages[s.focusPage],id=>focusPanel(byId[id]))}</div>
      <div class="rank-footer"><span>Page ${s.focusPage+1} of 2</span>${button('focusFlip',next,flip,'control link')}</div>`;
  }
  function breakdown(s){
    const m=byId[s.m];
    return sub(s,'By leader',metricPicker(s))+fiveRows(m)+'<div class="section-title">'+titleText('Team results')+legend()+'</div>'+fourSummary(m);
  }
  function scorecard(s){
    const m=byId[s.m],gap=s.mode==='gap';
    return `<div class="segments">${map(['rates','gap'],(type,i)=>button('mode',type,i?'Opportunity share':'Results','seg','',`aria-pressed="${s.mode===type}"`))}</div>
      <table class="matrix"><thead><tr><th scope="col">KPI <small>Goal</small></th>
      ${map(teams,t=>`<th scope="col">${openTeam(t,`${t.name} ${icon('next',12)}`,'mat-head')}</th>`)}<th scope="col">${gap?'Below goal':'Store'}</th></tr></thead>
      <tbody>${map(core,k=>{
        const x=rate(people,k);
        const title=`<span>${k.short}</span><small>${target(k)}</small>`;
        return `<tr class="${k===m?'selected-kpi':''} ">
          <th scope="row">${k.weight?button('metric',k.id,title,'metric-name','Focus on '+k.name):`<span class="metric-name">${title}</span>`}</th>
          ${map(teams,t=>{
            const ps=teamRows(t),result=rate(ps,k),pc=share(ps,k);
            return `<td>${openTeam(t,gap?`<span class="cell-gap">${result!=null&&k.weight&&opportunities[k.id]?line(pc,'var(--copper)'):''}<b class="num">${rawShare(ps,k)}</b></span>`:`${ruler(k,result)}${rollup(k,result)}`,'matrix-cell '+(gap?'':shade(k,result)),k.id)}</td>`;
          })}<td>${gap?k.weight?gappable(people,k).length:'—':rollup(k,x)}</td></tr>`;
      })}</tbody></table>${unassignedLine(m)}
      <div class="section-title">${focusTitle(m)}<small>${m.short}</small></div>
      <div class="focus-chips">${map(top(m),(p,i)=>profile(p,`<span>${short(p)}</span><strong class="num ${shade(m,measure(p,m))}">${pct(share([p],m))}</strong>`,'chip'))||noOpportunities(m)}</div>`;
  }
  function impact(s){
    const m=byId[s.m],a=top(m);
    if(!a.length)return noOpportunities(m)+fourSummary(m);
    const available=showSalesRanges();
    const bands=available&&(s.compare==='sales'||!s.compare&&!teams.some(t=>teamRows(t).length));
    const totalSales=volume(available?people:listFor(people,m));
    const groups=(bands?salesRanges:activeTeams()).map(t=>{
      const ps=bands?people.filter(p=>rangeFor(p)===t.id):teamRows(t);
      const sales=volume(available?ps:listFor(ps,m));
      return {...t,ps,sales:100*sales/totalSales,gap:share(ps,m),x:rate(ps,m)};
    });
    if(!bands)groups.sort((a,b)=>b.gap-a.gap);
    const first=groups.reduce((a,b)=>b.gap>a.gap?b:a);
    const modes=available?`<div class="segments compare-by">${map([['sales','By sales'],['leaders','By leader']],([id,label])=>
      button('compare',id,label,'seg','',`aria-pressed="${(bands?'sales':'leaders')===id}"`))}</div>`:'';
    return `<div class="impact-intro">${focusTitle(m)}${modes||`<span>${a.filter(p=>first.ps.includes(p)).length} of ${a.length} · ${first.name}</span>`}</div>
    <div class="impact-layout"><div class="team-comparison">
      <div class="section-title"><h2>${bands?'Direct sales':'By leader'}</h2><div class="key"><span>${weightLabel()}</span><span>Opportunity</span></div></div>
      ${map(groups,t=>{
        const {ps,sales:r,gap:g,x}=t;
        const value=`<span class="impact-name">${esc(t.name)}${icon('next',14)}<span>${bands?`<small>${ps.length} ${ps.length===1?'advisor':'advisors'} · </small>`:''}${rollup(m,x)}</span></span>
          <span class="two-bars"><span>${line(r,'#928c7f')}<b class="num">${pct(r)}</b></span>
          <span class="${g>r+1?'behind':'met'}">${line(g)}<b class="num">${rawShare(ps,m)}</b></span></span>`;
        return bands?button('band',t.id,value,'team-weight sales-band','View '+t.name+' in roster, '+ps.length+(ps.length===1?' advisor, ':' advisors, ')+pct(r)+' of sales, '+pct(g)+' of opportunity',ps.length?'':'disabled'):openTeam(t,value,'team-weight');
      })}
    </div>
    <div class="contributors"><div class="section-title">${titleText(m.short+' contributors')}<small>Opportunity share</small></div>
      ${map(a,p=>profile(p,`<span class="bar-person"><span>${label(p)}<small> · ${teamOf(p).name}</small></span><b class="num">${pct(share([p],m))}</b></span>
        <span class="bar-detail"><span class="${shade(m,measure(p,m))}">${line(share([p],m))}</span>${val(m,measure(p,m))}</span>`,'who-impact'))}
    </div></div>
    <div class="insight"><span><strong>${esc(first.name)}</strong> · ${pct(first.sales)} of ${available?'positive direct sales':usePace?'eligible RPH':'eligible sales'}</span><span><strong>${pct(first.gap)}</strong> of the ${m.short} opportunity</span></div>`;
  }
  function plan(s){
    const m=byId[s.m],a=top(m),ids=s.selected.filter(id=>a.some(p=>p.id===id));
    if(!a.length)return noOpportunities(m)+fourSummary(m);
    const now=rate(people,m),next=rate(people.map(p=>scenario(p,m,ids)),m);
    const change=share(people.filter(p=>ids.includes(p.id)),m);
    return `<div class="plan-view"><div class="choices">
      <div class="section-title"><h2>Focus Five</h2>${ctl('plan','',ids.length===a.length?'Clear':'Select all',null,'link')}</div>
      ${map(a,p=>`<div class="choice ${ids.includes(p.id)?'included':''}">
        ${button('toggle',p.id,`<span class="checkbox">${ids.includes(p.id)?icon('check',16):''}</span>
          <span class="identity">${label(p)}<small>${teamOf(p).name} · ${fmt(m,measure(p,m))}</small></span><strong>${action(p,m)}</strong>`,'option',`Include ${p.name}, ${action(p,m)}`,`aria-pressed="${ids.includes(p.id)}"`)}
        ${button('player',p.id,icon('next',15),'edit-icon','Open '+p.name)}</div>`)}
      </div>
      <div class="projection" aria-live="polite"><div class="forecast-title">${hasHistory()?'Estimated':'Projected'} store ${m.short}</div>
        <div class="estimate">${rollup(m,next)}</div>${ornament()}
        <div class="forecast-lines">
          <span>Current ${rollup(m,now)}</span>${ruler(m,now)}
          <span>Projected ${rollup(m,next)}</span>${ruler(m,next)}
        </div>
        <div class="forecast-note"><strong>${pct(change)}</strong> of the opportunity captured</div>
      </div></div>
    <div class="section-title"><h2>Team forecast</h2><small>Current ${icon('arrow',14)} projected</small></div>${fourSummary(m,ids)}`;
  }
  const dashboards=[overview,focus,scorecard,impact,plan];
  function fillTeam(s,t){
    const loose=teamRows(unassigned);
    const selected=loose.filter(p=>picks.has(p.id));
    return sub(s,t.name,ctl('roster','','Roster','users')+ctl('add',t.id,'Add people','plus','primary'))+
      (!loose.length?`<div class="blank-roster"><h2>No unassigned advisors</h2>${ctl('roster','','Move from another team','move')}</div>`:
      `<div class="assign-staff">
        <div class="roster-hint"><strong>${selected.length} of ${loose.length} selected</strong>
          <div class="destinations">${selected.length?ctl('clear','','Clear',null,'link'):''}${button('send',t.id,'Move to '+t.name,'control primary','',selected.length?'':'disabled')}</div></div>
        ${searchControls(s)}${groupBar()}
        <div class="assign-grid">${map(sortedRoster(loose),p=>button('pick',p.id,`<span class="checkbox">${picks.has(p.id)?icon('check',14):''}</span>
          <span class="identity">${label(p)}<small>${esc(p.former||deptTitle(p))}</small></span>`,'loose-person','Select '+p.name,`data-filter-person="${p.id}" aria-pressed="${picks.has(p.id)}"`))}</div>
      </div>`);
  }
  function teamView(s){
    const m=byId[s.m],t=squads[s.team],whole=teamRows(t);
    if(!whole.length&&t.id!==4)return fillTeam(s,t);
    const count=whole.filter(p=>p.program).length;
    const split=count>0&&count<whole.length;
    const part=split?s.rosterPart:'all';
    const ps=part==='all'?whole:whole.filter(p=>part==='program'?p.program:!p.program);
    const pin=leaderFocus[t.id]===s.m;
    const parts=split?`<div class="segments team-parts">${map([['all','All',whole.length],['main','Main',whole.length-count],['program','Retail Programs',count]],([key,name,n])=>button('part',key,name+' '+n,'seg','',`aria-pressed="${part===key}"`))}</div>`:'';
    const priority=t.id!==4?button('pin','',icon('star',14)+(pin?'Unpin ':'Pin ')+m.short,'control pin-focus',(pin?'Unpin ':'Pin ')+m.name+' for '+t.name,`aria-pressed="${pin}"`):'';
    const members=ps.filter(p=>applicable(p,m)).sort((a,b)=>exposure(b,m)-exposure(a,m)||weightOf(b)-weightOf(a));
    const other=metrics.filter(k=>k.role&&ps.some(p=>p.dept===k.role));
    const fields=core.concat(other);
    const canFocus=fields.includes(m);
    const readable=ps.filter(p=>p.score!=null);
    const widget=k=>{
      const x=rate(ps,k);
      return button('metric',k.id,`<span class="mini-head">${k.short}<small>${target(k)}</small></span>${rollup(k,x)}${ruler(k,x)}`,'team-kpi','Inspect '+k.name,`aria-pressed="${k===m}"`);
    };
    return sub(s,t.name,ctl('roster','','Roster','users')+metricPicker(s))+
      (hasStore()||parts?`<div class="team-filters">${parts}${priority}</div>`:coverage())+`<div class="team-summary">
        <span>Team score <b class="num ${grade(groupScore(ps))}">${scoreText(ps)}</b></span>
        <span>With results <b class="num">${readable.length} / ${ps.length}</b></span>
        <span>${usePace?'Avg. RPH':'Sales'} <b class="num">${volumeLabel(ps)}</b></span>
        <span>${m.weight?m.short+' opportunity':'Audio sales'} <b class="num">${m.weight?rawShare(ps,m):listFor(ps,m).some(p=>p.audio!=null)?total(listFor(ps,m),p=>p.audio||0):'—'}</b></span>
      </div>
      <div class="team-kpis">${map(fields,widget)}</div>
      <div class="section-title">${titleText('People')}<small>${m.role?dept[m.role]:'All departments'} · ${members.length}</small></div>
      ${members.length&&canFocus?`<div class="member-grid labels"><span>Name</span><span>Score</span><span>${weightLabel()}</span><span>${m.short}</span><span>${m.weight?'Opportunity':'Audio units'}</span><span></span></div>
      ${map(members,p=>{
        const x=measure(p,m);
        return `<div class="member-grid">
          ${profile(p,`<span class="identity">${label(p)}<small>${deptTitle(p)}${p.program?' · Retail Programs':''}</small></span><b class="num ${grade(p.score)}">${scoreFmt(p.score)}</b>
            <span class="num">${displaySize(p)}</span><span class="member-value">${val(m,x)}${ruler(m,x)}</span>
            <span class="num">${m.weight?rawShare([p],m):p.audio??'—'}</span>`,'member')}
          ${button('edit',p.id,icon('edit',16),'edit-icon','Edit '+p.name)}
        </div>`;
      })}`:`<div class="empty">No ${m.role?dept[m.role]+' ':''}advisors assigned. ${ctl('roster','','Manage roster','users','link')}</div>`}
      <div class="team-key">${legend()}<small>${m.weight?'Opportunity share is storewide.':'Audio attach is tracked only.'}</small></div>`;
  }
  function champion(s,play){
    const p=people[s.player];
    if(!p)return roster(s);
    const t=teamOf(p),pool=scored.filter(k=>valid(p,k)),hits=pool.filter(k=>achieved(k,measure(p,k)));
    const best=[...pool].sort((a,b)=>pace(b,measure(p,b))-pace(a,measure(p,a)))[0];
    const m=byId[s.m];
    const main=exposure(p,m)>0?m:[...pool].sort((a,b)=>exposure(p,b)-exposure(p,a))[0];
    const tip=main&&exposure(p,main)>0;
    const lifted=tip?rate(people.map(q=>scenario(q,main,[p.id])),main):null;
    const tier=p.tier||'base';
    const examples=['Prismatic','Gold','Silver'].filter(name=>people.some(q=>q.tier===name));
    return sub(s,'Champion',ctl('edit',p.id,'Edit','edit')+(p.tier?ctl('replay','','Replay','play'):''))
      +`<div class="profile ${tier} ${play?'show-tier':''}">
      <div class="score-block">
        <div class="rank-type">${p.tier?`<span>${tier}</span> · `:''}${p.rank?'Company #'+p.rank:t.name}</div>
        <h2>${label(p)}</h2>
        <span class="person-team">${t.name} · ${deptTitle(p)}${p.program?' · Retail Programs':''}${p.store&&p.former?' · '+esc(p.former):''}${p.number!=null?' · #'+p.number:''}</span>
        ${ornament()}
        <div class="gradebox">
          <span class="score-caption">Weighted score</span>
          <b class="num">${scoreFmt(p.score)}</b>
          <small>${p.score!=null?'of 125':p.store&&!(p.rev>0)?'No positive direct sales':'Awaiting results'}</small>
          <span class="tier-stroke"></span>
        </div>
        ${best?`<div class="best">${icon('star')} ${best.short} · ${pct(100*pace(best,measure(p,best)),0)} of goal</div>`:''}
        <div class="summary-line">${p.direct?`<span>RPH <b class="num">${fmt(byId.r,perHour(p))}</b></span><span>Sales <b class="num">${p.store&&p.rev!=null?dollars(p.rev):p.rev>0?amount(p.rev):'—'}</b></span>`:`<span>Sales <b class="num">${amount(p.rev)}</b></span><span>Hours <b class="num">${p.h??'—'}</b></span>`}<span>Goals met <b class="num">${hits.length}/${pool.length||'—'}</b></span></div>
      </div>
      <div class="results"><div class="section-title"><h2>Performance</h2><small>Actual / goal</small></div>
      ${map(metrics.filter(k=>applicable(p,k)),k=>{
        const x=measure(p,k);
        return `<div class="result-row"><span>${k.short}</span>${ruler(k,x)}${val(k,x)}<small>${k.id==='s'&&x==null?'No surveys':p.direct&&k.id==='w'&&p.w>100?'Check '+fmtNum(p.w,1)+'%':target(k)}</small></div>`;
      })}
      ${tip?`<div class="coaching"><span>Focus · ${main.short}<b>${action(p,main)}</b></span>
        <span>${hasHistory()?'Estimated store':'Store if met'}<b>${fmt(main,rate(people,main))} ${icon('arrow',14)} ${fmt(main,lifted)}</b></span></div>`:''}
      </div></div>
      ${examples.length&&(workspace==='demo'||hasStore())?`<div class="examples"><small>Tier previews</small>${map(examples,name=>button('preview',name,name,'control '+name,'Preview '+name,`aria-pressed="${name===tier}"`))}</div>`:''}`;
  }
  const bounds=m=>m.id==='s'?[1,4.99,.01]:m.unit==='%'?[.1,100,.1]:[1,99999,1];
  const ranged=(x,min,max,step)=>Number.isFinite(x)&&x>=min&&x<=max&&Math.abs(x-Math.round(x/step)*step)<=Math.max(step*1e-7,4*Number.EPSILON*Math.max(1,Math.abs(x)));
  function numeric(key,x,limits,caption){
    const [min,max,step]=limits;
    return `<input type="number" name="${key}" min="${min}" max="${max}" step="${step}" value="${x??''}" placeholder="—" inputmode="${step===1?'numeric':'decimal'}" aria-label="${esc(caption)}">`;
  }
  function rules(s){
    return sub(s,'Goals & weights',ctl('changeGoals','',s.goals?'Cancel':'Edit goals',s.goals?'close':'edit'))+
      `<div class="goals-view"><form data-form="rules" novalidate><table class="goal-grid"><thead><tr><th>Metric</th><th>Target</th><th>Weight</th><th>Role</th></tr></thead><tbody>
        ${map(metrics,m=>`<tr><th>${m.name}</th><td>${s.goals&&m.weight?`<span class="goal-field">${m.low?'≤':'≥'}${m.unit==='$'?'$':''}${numeric('goal'+m.id,m.goal,bounds(m),m.name+' goal')}${m.unit==='%'?'%':''}</span>`:target(m)}</td>
          <td>${s.goals&&m.weight?numeric('weight'+m.id,m.weight,[1,10,1],m.name+' weight'):m.weight?m.weight+'×':'—'}</td><td>${dept[m.role]||'All'}</td></tr>`)}
      </tbody></table><div class="error" role="alert"></div>
      ${s.goals?ctl('save','','Apply changes','check','primary'):''}</form>
      <div class="guide"><h2>Reading the scores</h2>
        ${legend()}
        <dl><dt>Goal marker</dt><dd>The diamond marks the goal. Bars grow proportionally up to goal and more gradually above it. Ratings use the full 0–5 scale. Lower BP and PM efficiency amounts are better.</dd>
        <dt>Focus Five</dt><dd>${usePace?'RPH':'Sales'} × percentage below goal × weight. Each advisor’s share is measured against the whole store, including unassigned advisors.</dd>
        <dt>Results</dt><dd>${hasStore()?'RPH uses reported hourly rates weighted by hours. BP uses direct sales per application. Ratings use survey counts.':hasHistory()?'When totals are available, team rates use sales, hours, signups and survey counts. Otherwise warranty and efficiency use '+(usePace?'RPH, assuming equal hours':'sales')+'. Other historical rates use the mean of reported results.':'Team rates use pooled sales, hours, signups, surveys or eligible transactions.'} Missing data and unrelated departments are excluded.</dd>
        <dt>Score</dt><dd>100 at goal, up to 125 with bonuses. Roles determine eligible KPIs. Team scores weight each person by ${usePace?'RPH. Add sales totals for everyone with results to use sales instead':'sales'}.</dd>
        <dt>Company rank</dt><dd>Prismatic 1–125 · Gold 126–250 · Silver 251–500.</dd>
        ${hasStore()?`<dt>Estimates</dt><dd>Warranty uses direct sales as weights. PM uses a sales-weighted harmonic mean of the reported efficiencies. The export omits eligible sales for both metrics. Zero signups count as zero progress.</dd>
          <dt>Store ${reportedStore()}</dt><dd>Net direct sales include returns. Only positive direct sales count toward scores and opportunities. Surveys with no responses, warranty above 100%, negative PM units and missing efficiencies are excluded.</dd>
          <dt>Departments</dt><dd>Computers and Home Theater follow explicit job titles. Unreported department KPIs stay blank. Edit a person to change their department.</dd>`:hasHistory()?'<dt>Tracker data</dt><dd>Without counts, efficiency values of $20,000 or more indicate zero signups. Zero survey ratings and warranty rates over 100% are excluded. Set Computers or Home Theater to use department results.</dd>':''}</dl>
      </div></div>`;
  }
  const fields=[
    ['number','Advisor number',0,99999999,1],['company','Company rank',1,999999,1],
    ['rev','Sales ($)',0,9999999,.01],['h','Hours',0,744,.01],
    ['bp','BP signups',0,99999,1],['pm','PM signups',0,99999,1],['w','Warranty (%)',0,100,.01],
    ['n','Survey count',0,9999,1],['stars','Total stars',0,49995,1],
    ['sales','Qualifying sales',0,99999,1,'CH'],['basket','Basket ($)',0,999999,.01,'CH'],
    ['units','Office sales',0,99999,1,'C'],['units','Service sales',0,99999,1,'H'],['audio','Audio sales',0,99999,1,'H']
  ];
  const directFields=[
    ['number','Advisor number',0,99999999,1],['company','Company rank',1,999999,1],
    ['rev','Sales ($)',0,9999999,.01],['rph','Revenue / hour ($)',.01,9999999,.01],
    ['bpEff','BP efficiency ($)',0,9999999,.01],['pmEff','PM efficiency ($)',0,9999999,.01],
    ['rating','5-star rating',0,5,.01],['w','Warranty (%)',0,100,.01],
    ['pc','PC basket ($)',0,999999,.01,'C'],['office','Office (%)',0,100,.001,'C'],
    ['ht','HT basket ($)',0,999999,.01,'H'],['services','Services (%)',0,100,.01,'H'],['audioRate','Audio (%)',0,100,.01,'H']
  ];
  const reportedTotals=fields.filter(field=>['h','bp','pm','n'].includes(field[0]));
  const fullFields=[...directFields.slice(0,8),...reportedTotals,...directFields.slice(8)];
  const storeFields=fullFields.map(([k,t,min,max,step,role])=>[
    k,k==='rev'?'Direct sales ($)':k==='pm'?'PM units (net)':t,['rev','rph','pm'].includes(k)?-max:min,max,step,role
  ]);
  storeFields.splice(3,0,['marketplace','Marketplace ($)',-9999999,9999999,.01]);
  const profileFields=p=>p.direct?p.store?storeFields:p.report?fullFields:directFields:fields;
  const fieldsFor=p=>profileFields(p).filter(f=>!f[5]||f[5].includes(p.dept));
  const editsFor=p=>fieldsFor(p).map(f=>f[0]);
  const rawKeys=[...new Set([...fields,...storeFields].map(f=>f[0]))];
  const historicalKeys=directFields.map(f=>f[0]);
  const recordsFor=p=>p.direct?profileFields(p).map(f=>f[0]):editsFor(p);
  const originalFields=p=>p.direct?{direct:true,former:p.former,sourceId:p.sourceId,...(p.store?{store:p.store}:{}),...(p.report?{report:p.report}:{})}:{};
  const bare=(id,name,team=4,dept='G')=>({id,name,short:name.trim().split(/\s+/)[0],team,dept,demo:false,...Object.fromEntries(rawKeys.map(k=>[k,null]))});
  function check(p){
    if(!p.name.trim()||p.name.length>60||/[\x00-\x1f]/.test(p.name))return 'Enter a name of 1–60 characters.';
    if(!Number.isInteger(p.team)||!squads[p.team])return 'Choose a leader or Unassigned.';
    if(!Object.hasOwn(dept,p.dept))return 'Choose a valid department.';
    if(p.report&&!validDate(p.report))return 'Check the report date.';
    if(p.store&&(typeof p.store!=='string'||!/^\d{1,6}$/.test(p.store)))return 'Check the store ID.';
    if(p.direct&&(typeof p.former!=='string'||p.former.length>80||/[\x00-\x1f]/.test(p.former)||!Number.isSafeInteger(p.sourceId)||p.sourceId<1))return 'Check the original team and member ID.';
    for(const [key,caption,min,max,step] of p.direct?profileFields(p):fieldsFor(p)){
      if(p.store&&key==='w'&&p.w>100&&Number.isFinite(p.w)&&p.w<=99999)continue;
      if(p.direct&&!p.report&&key==='w'&&source.some(x=>x.sourceId===p.sourceId&&x.w===p.w&&x.w>100))continue;
      if(p[key]!=null&&!ranged(p[key],min,max,p.report&&step!==1 ? .000001 : step))return `${caption} must be between ${min} and ${max}${step===1?' in whole numbers':''}.`;
    }
    if(p.direct&&p.n===0&&p.rating>0)return 'Enter a positive survey count or leave the rating blank.';
    if(p.store){
      if(p.rph>0&&!(p.h>0))return 'Add hours for this hourly rate.';
      if(p.pmEff>0&&p.pm!=null&&p.pm<=0||p.bpEff>0&&p.bp!=null&&p.bp<=0)return 'Clear efficiency for zero or negative units.';
      if(p.company===999999)p.company=null;
    }
    if(p.direct)return '';
    if(p.stars!=null&&(p.n==null||p.stars>p.n*5||p.stars<p.n))return 'Stars must total between 1 and 5 per survey.';
    if((p.units!=null||p.audio!=null)&&(p.sales==null||p.units>p.sales||p.audio>p.sales))return 'Enter qualifying sales at least as high as each attach count.';
    if(p.basket!=null&&p.sales==null)return 'Add qualifying sales to calculate the basket average.';
    return '';
  }
  const teamSelect=(k,selected)=>`<select class="cursor-interaction" name="${k}" aria-label="Leader">${map(squads,t=>`<option value="${t.id}" ${t.id===selected?'selected':''}>${t.name}</option>`)}</select>`;
  const deptSelect=(k,selected)=>`<select class="cursor-interaction" name="${k}" aria-label="Department">${map(Object.entries(dept),([code,name])=>`<option value="${code}"${selected===code?' selected':''}>${name}</option>`)}</select>`;
  const specialist=p=>map(fieldsFor(p).filter(f=>f[5]),([key,caption,...limits])=>`<label>${caption}${numeric(key,p[key],limits,caption)}</label>`);
  const rowPreview=p=>(p.direct&&p.w>100?'<strong class="behind">Warranty over 100% · excluded</strong>':'')+map(metrics.filter(m=>valid(p,m)),m=>`<span>${m.short} ${val(m,measure(p,m))}</span>`)||(p.store&&!(p.rev>0)?'No positive direct sales · outside scoring':p.direct?'No tracker results. Enter rates to start.':'Add sales and the applicable numbers to see results.');
  function edit(s){
    const p=people[s.edit];
    return sub(s,'Edit person')+`<form class="data-edit" data-form="edit" data-id="${p.id}" novalidate>
      ${p.direct?`<div class="former-caption">${esc(p.former)} · ${p.report?'Row ':'Arena #'}${p.sourceId} · ${showDate(p.report||'2026-05-03',true)}</div>`:'' }<div class="person-fields"><label>Name<input type="text" maxlength="60" name="staffName" value="${label(p)}" autocomplete="off"></label>
        <label>Leader${teamSelect('team',p.team)}</label><label>Department${deptSelect('dept',p.dept)}</label>
      </div>
      ${hasStore()||p.program||people.some(a=>a.program)?`<label class="roster-section-field">Roster section<select name="section" aria-label="Roster section"><option value="main"${p.program?'':' selected'}>Main</option><option value="program"${p.program?' selected':''}>Retail Programs</option></select></label>`:''}
      <div class="number-fields">${map(profileFields(p).filter(f=>!f[5]),([k,caption,...limits])=>`<label>${caption}${numeric(k,p[k],limits,caption)}</label>`)}
        <div class="special">${specialist(p)}</div></div>
      <div class="preview" aria-live="polite">${rowPreview(p)}</div>
      <small>${p.store?'Editing sales or hours recalculates RPH using direct and marketplace sales. BP uses direct sales per application. Enter PM efficiency separately.':p.direct?'Enter the reported rates. A zero survey rating means no surveys.':'Blank fields are excluded. Zero signups count as zero.'}</small>
      <div class="error" role="alert"></div>
      <div class="actions">${p.team!==4?ctl('off','','Unassign','out','link'):''}
        ${ctl('back','','Cancel')}${ctl('save','','Save changes','check','primary')}</div>
    </form>`;
  }
  function syncStoreFields(form,changed){
    const p=people[Number(form.dataset.id)];
    if(!p?.store)return;
    const fields=form.elements;
    const get=k=>Number.isFinite(fields.namedItem(k).valueAsNumber)?fields.namedItem(k).valueAsNumber:null;
    const put=(k,v)=>{fields.namedItem(k).value=v==null?'':String(v);};
    const same=(...keys)=>keys.every(k=>get(k)===(p[k]??null));
    const rev=get('rev'),h=get('h'),bp=get('bp'),pm=get('pm'),market=get('marketplace')||0;
    // Touch only the dependent fields. Restoring the original inputs restores the source precision.
    if(['rev','h','marketplace'].includes(changed)){
      put('rph',same('rev','h','marketplace')?p.rph:h>0&&rev!=null?Number(((rev+market)/h).toFixed(2)):null);
    }
    if(['rev','bp'].includes(changed)){
      put('bpEff',same('rev','bp')?p.bpEff:rev>0&&bp>0?Number((rev/bp).toFixed(2)):null);
    }
    if(changed==='pm'){
      if(same('pm'))put('pmEff',p.pmEff);
      else if(pm!=null&&pm<=0)put('pmEff',null);
    }
    if(changed==='n'){
      if(same('n'))put('rating',p.rating);
      else if(get('n')===0)put('rating',null);
    }
  }
  function readPerson(form){
    const data=form.elements,p=people[Number(form.dataset.id)];
    const q=bare(p.id,data.staffName.value.trim(),Number(data.team.value),data.dept.value);
    q.demo=p.demo;
    if(data.namedItem('section')?.value==='program')q.program=true;
    if(p.direct){
      Object.assign(q,originalFields(p));
      recordsFor(p).forEach(k=>q[k]=p[k]??null);
    }
    for(const k of editsFor(q)){
      const input=data.namedItem(k);
      q[k]=input.validity.badInput?NaN:input.value===''?null:input.valueAsNumber;
    }
    return q;
  }
  function addForm(s){
    return sub(s,'Add people')+
    `<form class="data-edit add" data-form="add" novalidate>
       <div class="person-fields"><label>Leader${teamSelect('team',s.dest??4)}</label><label>Department${deptSelect('dept','G')}</label></div>
       <label>Names · one per line<textarea name="names" rows="7" maxlength="16000" placeholder="Paste a column of names from Excel" autocomplete="off"></textarea></label>
       <small>New advisors start without results. You can change their leader and department later.</small>
       <div class="error" role="alert"></div><div class="actions">${ctl('back','','Cancel')}${ctl('save','','Add people','plus','primary')}</div>
     </form>`;
  }
  const picks=new Set();
  const groupAll=t=>teamRows(t).length&&teamRows(t).every(p=>picks.has(p.id));
  const choice=(a,k,on,title)=>button(a,k,`<span class="checkbox">${on?icon('check',14):''}</span>`,'select-person',title,`aria-pressed="${!!on}"`);
  const formerList=()=>[...new Set(people.filter(p=>p.team===4&&p.former).map(p=>p.former))].sort();
  const formerIds=idx=>{const n=formerList()[idx];return people.filter(p=>p.team===4&&p.former===n).map(p=>p.id);};
  function origins(){
    const list=formerList();
    return list.length?`<div class="old-teams"><span>${hasStore()?'Unassigned by job':'Unassigned groups'}</span>${map(list,(group,i)=>{
      const ids=formerIds(i);
      return button('origin',i,icon('handle',14)+esc(group)+' <b>'+ids.length+'</b>','former-team','Select '+group,`draggable="true" data-origin="${i}" aria-pressed="${ids.every(id=>picks.has(id))}"`);
    })}</div>`:'';
  }
  function sortedRoster(ps){
    if(ps[0]?.team!==4&&(hasStore()||ps.some(p=>p.program))){
      return [...ps].sort((a,b)=>Number(!!a.program)-Number(!!b.program)||(boardOwner(a)?.pos??99)-(boardOwner(b)?.pos??99)||a.name.localeCompare(b.name));
    }
    if(!hasStore())return ps;
    return [...ps].sort((a,b)=>(a.score==null)-(b.score==null)||a.name.localeCompare(b.name));
  }
  function searchControls(s){
    if(!hasStore()&&people.length<=40)return '';
    return `<div class="staff-finder">
      <input type="search" value="${esc(s.query||'')}" autocomplete="off" aria-label="Find a person or job" placeholder="Find a person or job" data-filter="name">
      <select class="cursor-interaction${s.scope?.startsWith('band-')?' in-band':''}" aria-label="Show people" data-filter="scope">
        ${map([['all','All advisors'],['scored','Scored'],['unassigned','Unassigned'],['assigned','Assigned'],...(s.screen==='roster'?teams.map(t=>['leader-'+t.id,t.name]):[]),...(people.some(p=>p.program)?[['program','Retail Programs']]:[]),['flag','Warranty flags'],['unscored','Unscored'],...(showSalesRanges()?salesRanges.map(t=>['band-'+t.id,t.name]):[])],([value,title])=>`<option value="${value}"${(s.scope||'all')===value?' selected':''}>${title}</option>`)}
      </select>
      <span aria-live="polite" class="match-count"></span>
      ${button('matches','','Select matches','control link match-action')}
      ${button('resetSearch','','Reset','control link reset-filter')}
    </div>`;
  }
  const matchesPerson=(p,s)=>{
    if(!p)return false;
    const q=canon(s.query);
    if(q&&!canon(p.name+' '+(p.former||'')+' '+deptTitle(p)+' '+teamOf(p).name).includes(q))return false;
    if(s.scope?.startsWith('leader-'))return 'leader-'+p.team===s.scope;
    if(s.scope?.startsWith('band-'))return 'band-'+rangeFor(p)===s.scope;
    switch(s.scope){
      case 'unassigned':return p.team===4;
      case 'assigned':return p.team!==4;
      case 'program':return !!p.program;
      case 'scored':return p.score!=null;
      case 'unscored':return p.score==null;
      case 'flag':return p.w>100;
      default:return true;
    }
  };
  function filterPeople(s){
    const el=stages[s.idx],bar=el.querySelector('.staff-finder');
    if(!bar)return;
    bar.querySelector('[data-filter=scope]').classList.toggle('in-band',s.scope?.startsWith('band-')===true);
    const active=!!s.query||s.scope&&s.scope!=='all';
    let count=0,all=true;
    for(const row of el.querySelectorAll('[data-filter-person]')){
      const id=+row.dataset.filterPerson;
      row.hidden=!matchesPerson(people[id],s);
      if(!row.hidden){count++;if(!picks.has(id))all=false;}
    }
    bar.querySelector('.match-count').textContent=count+(count===1?' match':' matches');
    bar.querySelector('.match-action').hidden=!active||!count;
    bar.querySelector('.match-action').textContent=all?'Deselect matches':'Select matches';
    bar.querySelector('.reset-filter').hidden=!active;
    for(const group of el.querySelectorAll('.job-groups,.old-teams,.roster-head [data-act="all"]'))group.hidden=!!active;
    for(const header of el.querySelectorAll('.roster-head[data-group]'))header.draggable=!active;
    el.querySelector('.roster-grid')?.classList.toggle('one-lead',s.scope?.startsWith('leader-')===true);
    for(const zone of el.querySelectorAll('.dropzone')){
      const size=zone.querySelector('.zone-name i'),n=zone.querySelectorAll('.staff:not([hidden])').length;
      for(const section of zone.querySelectorAll('.list-heading')){
        const matches=zone.querySelectorAll('.staff[data-section="'+section.dataset.section+'"]:not([hidden])').length;
        section.hidden=!matches;section.querySelector('b').textContent=matches;
      }
      const whole=teamRows(squads[+zone.dataset.zone]).length;
      zone.classList.toggle('empty-match',!!active&&n===0);
      if(size)size.textContent=active&&whole?n+'/'+whole:whole;
    }
  }
  function groupBar(){
    if(!hasStore())return origins();
    const all=formerList().length;
    return all?`<details class="job-groups"><summary class="cursor-interaction">Group by job · ${all}</summary>${origins()}</details>`:'';
  }
  function boardTools(s){
    if(workspace===state.sharedKey||!hasStore()||!boardIndex.size)return '';
    const {review,fixed}=boardSuggestions();
    const more=fixed.length?`<div class="board-reuse"><span>Whiteboard · ${fixed.length} unassigned matches</span>${ctl('placeBoard','','Place matches',null,'link')}</div>`:'';
    if(!review.length)return more;
    return `<details class="match-board"${s.reviewOpen?' open':''}>
      <summary class="cursor-interaction">Review ${review.length} whiteboard ${review.length===1?'name':'names'}</summary>
      ${map(review,slot=>`<div class="board-choice"><span>${teams[slot.team].name} · ${esc(slot.name)}${slot.program?' · Retail Programs':''}</span>
        <div>${map(slot.choices,p=>button('confirmMatch',p.id,`${label(p)}<small>${esc(p.former)}</small>`,'control','Assign '+p.name+' to '+teams[slot.team].name))}</div></div>`)}
    </details>`+more;
  }
  function sectionStart(ps,p,free){
    if(free||!ps.some(r=>r.program))return '';
    const first=ps.find(r=>!!r.program===!!p.program);
    if(first!==p)return '';
    const n=ps.filter(r=>!!r.program===!!p.program).length;
    return `<div class="list-heading" data-section="${p.program?'program':'main'}">${p.program?'Retail Programs':'Main'} <b>${n}</b></div>`;
  }
  function roster(s){
    const local=workspace==='work';
    return sub(s,'Roster',`${standalone?workspaceMenu():''}
      ${ctl('add',4,'Add people','plus','primary')}`)+
      `${standalone?`<div class="file-bar"><span>${fileNotice(local)}</span><div class="actions">${!local&&!bags.work.people.length?ctl('copyNames','','Copy names & teams',null,'link'):''}${ctl('tracker','','Import tracker',null,'link')}${ctl('import','','Open copy',null,'link')}${ctl('download','','Save copy',null,currentDirty()?'primary':'')}${ctl('csv','','Export CSV',null,'link')}</div></div>`:''}
      <div class="roster-hint">
        ${picks.size?`<strong>${picks.size} selected</strong><div class="destinations"><span>Move to</span>${map(squads,t=>ctl('send',t.id,t.name,null,'link'))}${ctl('clear','','Cancel','close','link')}</div>`:
          `<span>${icon('move')} Drag people or a whole team. Tap a name to edit.</span>
          <small>${people.length} people · ${people.filter(p=>p.score!=null).length} with results</small>`}
      </div>
      ${!people.length?`<div class="blank-roster"><h2>Build your roster</h2><p>Paste names, then drag each person to a leader.</p>${ctl('add',4,'Paste names','plus','primary')}</div>`:''}
      ${boardTools(s)}${searchControls(s)}${groupBar()}<div class="roster-grid">
      ${map(squads,t=>{
        const ps=sortedRoster(teamRows(t)),free=t.id===4;
        return `<section class="dropzone ${free?'unassigned':''}" data-zone="${t.id}" aria-label="${t.name}">
          <div class="roster-head" ${ps.length?`draggable="true" data-group="${t.id}"`:''}>
            ${ps.length?choice('all',t.id,groupAll(t),'Select everyone under '+t.name):''}
            ${openTeam(t,`${t.name} <i>${ps.length}</i>`,'zone-name')}
            ${button('add',t.id,icon('plus'),'edit-icon','Add people to '+t.name)}
          </div>
          ${!free&&ps.length?`<div class="roster-summary"><span>Score <b class="num ${grade(groupScore(ps))}">${scoreText(ps)}</b></span><span>${volumeLabel(ps)}</span></div>`:''}
          <div class="roster-members">${map(ps,p=>`${sectionStart(ps,p,free)}<div class="staff ${picks.has(p.id)?'picked':''}" data-section="${p.program?'program':'main'}" draggable="true" data-drag="${p.id}" data-filter-person="${p.id}">
            ${choice('pick',p.id,picks.has(p.id),'Select '+p.name)}
            ${button('edit',p.id,`<span class="identity">${label(p)}<small>${p.number==null?'':'#'+p.number+' · '}${deptTitle(p)}${p.store?p.score==null?' · Unscored':' · '+amount(p.rev):p.direct&&p.score==null?' · No results':''}${p.w>100?'<span class="behind"> · Check warranty</span>':''}</small>${free&&p.former?`<small class="former-name">${esc(p.former)}</small>`:''}</span>${icon('handle',14)}`,'staff-name','Edit or move '+p.name)}
            ${!free?button('remove',p.id,icon('out',15),'unassign','Unassign '+p.name):''}
          </div>`)}
          ${!ps.length?`<div class="drop-target">${free?'Drop here to unassign. Store results stay intact.':'Drop people here'}</div>`:''}</div>
        </section>`;
      })}</div>`;
  }
  const goals=()=>scored.map(m=>[m.goal,m.weight]);
  const pack=()=>({version:1,goals:goals(),...focusState(),people:people.map(p=>{
    const q={name:p.name,dept:p.dept,team:p.team,demo:p.demo,...programField(p),...originalFields(p)};for(const k of rawKeys)q[k]=p[k]??null;return q;
  })});
  let workspace='demo',note='';
  const sample=pack(),bags={demo:sample,work:{version:1,goals:goals(),people:[]}};
  const changes={demo:[],work:[]};
  const trail=()=>changes[workspace];
  function checkGoals(arr){
    if(!Array.isArray(arr)||arr.length!==scored.length)return 'This copy is missing scoring settings.';
    for(const [i,m] of scored.entries()){
      const g=arr[i];
      if(!Array.isArray(g)||!ranged(g[0],...bounds(m)))return 'Check the '+m.name+' goal.';
      if(!ranged(g[1],1,10,1))return m.name+' weight must be a whole number from 1 to 10.';
    }
    return '';
  }
  function restore(data){
    if(data?.version!==1||!Array.isArray(data.people)||data.people.length>300)throw Error('Choose a TeamArena roster copy with up to 300 people.');
    const badGoal=checkGoals(data.goals);if(badGoal)throw Error(badGoal);
    const focus=data.focus??teams.map(()=>null);
    if(!Array.isArray(focus)||focus.length!==teams.length||focus.some(k=>k!==null&&(typeof k!=='string'||!Object.hasOwn(byId,k))))throw Error('Check each leader’s focus metric.');
    const next=data.people.map((row,id)=>{
      if(typeof row?.name!=='string'||typeof row.dept!=='string')throw Error('Invalid row '+(id+1));
      const p=bare(id,row.name.trim(),row.team,row.dept);
      if(row.direct===true)Object.assign(p,originalFields(row));
      for(const k of recordsFor(p))p[k]=row[k]??null;
      p.demo=row.demo===true;
      if(row.program!=null&&typeof row.program!=='boolean')throw Error('Check the Retail Programs field.');
      if(row.program)p.program=true;
      const issue=check(p);
      if(issue)throw Error(`Row ${id+1} · ${issue}`);
      return p;
    });
    const periods=new Set(next.filter(p=>p.direct).map(p=>p.report||'2026-05-03'));
    if(periods.size>1)throw Error('Use one reporting period per copy.');
    const locations=new Set(next.filter(p=>p.store).map(p=>p.store));
    if(locations.size>1||next.some(p=>p.store&&!p.report))throw Error('Keep each store export in a separate dated copy.');
    people.splice(0,people.length,...next);
    leaderFocus.splice(0,leaderFocus.length,...focus);
    scored.forEach((m,i)=>{[m.goal,m.weight]=data.goals[i];});
    recalculate();picks.clear();
  }
  function refreshViews(){
    views.forEach((s,i)=>{
      if((s.screen==='player'&&!people[s.player])||(s.screen==='edit'&&!people[s.edit]))Object.assign(s,fresh(i),{screen:'roster'});
      const relevant=new Set(top(byId[s.m]).map(p=>p.id));
      s.selected=s.selected.filter(id=>relevant.has(id));
      if(s.screen!=='roster')s.stack=s.stack.filter(u=>u.screen!=='edit'||people[u.edit]);
      if(!standalone||!stages[i].parentElement.hidden)paint(s);
    });
  }
  function changeWorkspace(s,key){
    if(workspace===key||!Object.hasOwn(bags,key))return;
    bags[workspace]=pack();workspace=key;
    restore(bags[workspace]);note=trail().length?'Last change in '+sheetName(workspace):'';
    views.forEach((v,i)=>Object.assign(v,fresh(i)));
    go(s,'roster');refreshViews();
  }
  function commit(s,message,apply){
    const prev=pack();
    apply();recalculate();
    const h=trail();if(h.length>39)h.shift();h.push(prev);
    picks.clear();note=message;state.mark?.();
    refreshViews();remember(s);
  }
  function move(s,ids,dest){
    const ps=ids.map(id=>people[id]).filter(p=>p&&p.team!==dest);
    if(!squads[dest]||!ps.length){picks.clear();paint(s);return;}
    commit(s,(ps.length===1?ps[0].name:ps.length+' people')+' → '+squads[dest].name,()=>ps.forEach(p=>p.team=dest));
  }
  function rememberView(s){
    const {screen,m,team,player,edit}=s;return {screen,m,team,player,edit};
  }
  function go(s,screen){
    if(s.screen!==screen){
      if(s.stack.length>=7)s.stack.shift();
      s.stack.push(rememberView(s));
    }
    s.screen=screen;s.goals=false;
    if(screen!=='roster')picks.clear();
  }
  function back(s){
    const prev=s.stack.pop();
    if(prev)Object.assign(s,prev);else s.screen='home';
    s.goals=false;
  }
  function setKpi(s,id){
    if(!selectable(s).some(m=>m.id===id)||s.m===id)return;
    s.m=id;s.selected=top(byId[id]).slice(0,1).map(p=>p.id);
  }
  const detail={breakdown,team:teamView,player:champion,roster,edit,add:addForm,rules,tracker:trackerPage};
  function paint(s,play=false){
    if(s.screen==='home'&&!selectable(s).includes(byId[s.m]))setKpi(s,'w');
    if(s.screen==='edit'&&!people[s.edit])s.screen='roster';
    const stage=stages[s.idx];stage.dataset.screen=s.screen;
    stage.classList.toggle('glance',s.idx===0&&s.screen==='home');
    stage.classList.toggle('show-values',!!s.reveal);
    stage.classList.toggle('focus-list',s.screen==='breakdown');
    const body=s.screen==='home'?heading(s)+dashboards[s.idx](s):detail[s.screen](s,play&&styleOptions[s.idx].animation);
    const feedback=note&&(s.screen!=='edit'&&s.screen!=='add'&&s.screen!=='tracker'&&!s.goals)?`<div class="feedback" role="status"><span>${esc(note)}</span>${trail().length?ctl('undo','','Undo','undo','link'):''}</div>`:'';
    stage.innerHTML=header(s)+`<div class="inner">${feedback}${body}</div>`;
    if(s.screen==='roster'||s.screen==='team')filterPeople(s);
    state.show?.();
  }
  function tierPreview(s,tier){
    const preferred=people[{Prismatic:18,Gold:15,Silver:1}[tier]];
    const p=preferred?.tier===tier?preferred:people.find(q=>q.tier===tier)||people.find(q=>q.tier)||people.find(q=>q.score!=null)||people[0];
    if(p){go(s,'player');s.player=p.id;}
  }
  const viewFor=el=>views[stages.indexOf(el.closest('.ta-stage'))];
  function save(form){
    const s=viewFor(form),f=form.elements,error=form.querySelector('.error');
    switch(form.dataset.form){
      case 'tracker':previewTracker(form);return;
      case 'edit':{
        const p=readPerson(form),issue=check(p);
        if(issue){error.textContent=issue;return;}
        const prev=people[p.id];
        if(p.store&&p.rev>0&&p.bp>0&&p.bpEff!=null&&p.bpEff!==prev.bpEff&&Math.abs(p.bpEff*p.bp-p.rev)>.51+.005*p.bp){
          error.textContent='BP efficiency should match sales divided by applications. Update the count, or clear it to use a reported rate.';return;
        }
        if(p.store&&p.w>100&&p.w!==prev.w){error.textContent='Warranty cannot exceed 100%.';return;}
        back(s);
        commit(s,p.team===prev.team?p.name+' updated':p.name+' → '+teamOf(p).name,()=>people[p.id]=p);return;
      }
      case 'add':{
        const names=f.names.value.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
        if(!names.length){error.textContent='Enter a name.';return;}
        if(names.some(n=>n.includes('\t'))){error.textContent='Paste the names column only.';return;}
        if(people.length+names.length>300){error.textContent='Use up to 300 people per roster.';return;}
        const ps=names.map((name,i)=>bare(people.length+i,name,+f.team.value,f.dept.value));
        const issue=ps.map(check).find(Boolean);if(issue){error.textContent=issue;return;}
        back(s);commit(s,`${ps.length} added to ${teamOf(ps[0]).name}`,()=>people.push(...ps));return;
      }
      case 'rules':{
        const next=scored.map(m=>[f.namedItem('goal'+m.id).valueAsNumber,f.namedItem('weight'+m.id).valueAsNumber]);
        const issue=checkGoals(next);if(issue){error.textContent=issue;return;}
        s.goals=false;commit(s,'Goals and weights updated',()=>scored.forEach((m,i)=>{[m.goal,m.weight]=next[i];}));return;
      }
    }
  }
  function handle(el,s){
    const {act,val,k}=el.dataset,id=Number(val);
    switch(act){
      case 'home':{
        const origin=s.stack.find(v=>v.screen==='home');
        s.screen='home';s.stack=[];s.goals=false;picks.clear();
        if(origin?.m)setKpi(s,origin.m);break;
      }
      case 'tab':if(standalone)selectView(id);return;
      case 'back':picks.clear();back(s);break;
      case 'rules':go(s,'rules');break;
      case 'changeGoals':s.goals=!s.goals;break;
      case 'roster':if(s.screen!=='edit'){s.query='';s.scope='all';}go(s,'roster');break;
      case 'team':s.query='';s.scope='all';s.rosterPart='all';go(s,'team');s.team=id;if(k||leaderFocus[id])setKpi(s,k||leaderFocus[id]);break;
      case 'part':s.rosterPart=val;break;
      case 'pin':{
        const t=teams[s.team];if(!t||!byId[s.m])return;
        const next=leaderFocus[t.id]===s.m?null:s.m;
        commit(s,t.name+(next?' · '+byId[next].short+' focus':' · Follow store selection'),()=>{leaderFocus[t.id]=next;});return;
      }
      case 'placeBoard':{
        const {fixed}=boardSuggestions();if(!fixed.length)return;
        commit(s,fixed.length+' assigned from the whiteboard',()=>fixed.forEach(placeOnBoard));return;
      }
      case 'confirmMatch':{
        s.reviewOpen=true;
        const p=people[id];if(!p||!boardSuggestions().review.some(r=>r.choices.includes(p)))return;
        commit(s,p.name+' → '+teams[boardOwner(p).team].name,()=>placeOnBoard(p));return;
      }
      case 'player':{
        const metric=el.closest('.rank-panel')?.dataset.kpi;
        go(s,'player');s.player=id;if(metric)setKpi(s,metric);break;
      }
      case 'gallery':tierPreview(s,'Prismatic');break;
      case 'preview':tierPreview(s,val);break;
      case 'replay':break;
      case 'edit':go(s,'edit');s.edit=id;break;
      case 'add':go(s,'add');s.dest=id;break;
      case 'tracker':go(s,'tracker');break;
      case 'acceptReport':acceptReport(el.closest('form'),s);return;
      case 'workspace':changeWorkspace(s,val);return;
      case 'copyNames':{
        if(workspace==='work'||bags.work.people.length)return;
        const roster=people.map(p=>({...bare(p.id,p.name,p.team,p.dept),...programField(p),number:p.number??null}));
        const settings=goals(),chosen=leaderFocus.slice();
        changeWorkspace(s,'work');
        commit(s,`${roster.length} names copied · Results start blank`,()=>{
          people.push(...roster);leaderFocus.splice(0,4,...chosen);scored.forEach((m,i)=>{[m.goal,m.weight]=settings[i];});
        });return;
      }
      case 'compare':s.compare=val;break;
      case 'band':go(s,'roster');s.query='';s.scope='band-'+id;break;
      case 'flags':go(s,'roster');s.query='';s.scope='flag';break;
      case 'resetSearch':s.query='';s.scope='all';break;
      case 'matches':{
        const ids=[...stages[s.idx].querySelectorAll('[data-filter-person]:not([hidden])')].map(row=>+row.dataset.filterPerson);
        const all=ids.every(id=>picks.has(id));
        ids.forEach(id=>all?picks.delete(id):picks.add(id));break;
      }
      case 'origin':{
        if(s.screen==='home')go(s,'roster');
        const ids=formerIds(id),all=ids.every(i=>picks.has(i));
        ids.forEach(i=>all?picks.delete(i):picks.add(i));break;
      }
      case 'undo':if(trail().length){restore(trail().pop());note='Change undone';state.mark?.();refreshViews();remember(s);}return;
      case 'remove':move(s,[id],4);return;
      case 'off':el.closest('form').elements.team.value='4';save(el.closest('form'));return;
      case 'pick':if(picks.has(id))picks.delete(id);else picks.add(id);break;
      case 'all':{
        const isAll=groupAll(squads[id]);teamRows(squads[id]).forEach(p=>isAll?picks.delete(p.id):picks.add(p.id));break;
      }
      case 'send':move(s,[...picks],id);return;
      case 'clear':picks.clear();break;
      case 'metric':setKpi(s,val);break;
      case 'focusPage':case 'focusFlip':
        if(s.idx!==1||s.screen!=='home'||!focusPages[id])return;
        s.focusPage=id;break;
      case 'focusMetric':
        if(s.idx!==1||!focusPages[s.focusPage].includes(val)||!byId[val].weight)return;
        go(s,'breakdown');setKpi(s,val);break;
      case 'mode':s.mode=val;break;
      case 'showValues':{
        s.reveal=!s.reveal;stages[s.idx].classList.toggle('show-values',s.reveal);
        el.setAttribute('aria-pressed',String(s.reveal));
        el.textContent=s.reveal?'Hide values':'Show values';return;
      }
      case 'toggle':s.selected=s.selected.includes(id)?s.selected.filter(i=>i!==id):[...s.selected,id];break;
      case 'plan':{
        const ids=top(byId[s.m]).map(p=>p.id);
        s.selected=ids.every(i=>s.selected.includes(i))?[]:ids;break;
      }
      case 'save':save(el.closest('form'));return;
      case 'csv':case 'download':case 'import':if(standalone)files(act,s);return;
      default:return;
    }
    paint(s,s.screen==='player'&&act!=='back');remember(s);
  }
  root.addEventListener('click',e=>{
    const b=e.target.closest('button[data-act]');if(!b)return;
    const s=viewFor(b);if(!s)return;
    const before=s.screen;
    if(standalone&&s.idx===1&&before==='home')s.listY=window.scrollY;
    handle(b,s);
    const stage=stages[s.idx];
    if(standalone&&(before!==s.screen||b.dataset.act==='focusFlip'))window.scrollTo({top:s.idx===1&&s.screen==='home'&&b.dataset.act==='back'?s.listY||0:0,behavior:'instant'});
    if(e.detail===0&&!stage.parentElement.hidden){
      const same=before===s.screen?[...stage.querySelectorAll('button[data-act]')].find(a=>a.dataset.act===(b.dataset.act==='focusFlip'?'focusPage':b.dataset.act)&&a.dataset.val===b.dataset.val):null;
      (same||stage.querySelector('.crumb .control')||stage.querySelector('.wordmark'))?.focus({preventScroll:true});
    }
  });
  let swipeStart=null;
  root.addEventListener('touchstart',e=>{
    const t=e.touches[0],panel=e.target.closest('.rank-panels');
    swipeStart=panel&&e.touches.length===1?{x:t.clientX,y:t.clientY,panel}:null;
  },{passive:true});
  root.addEventListener('touchcancel',()=>{swipeStart=null;},{passive:true});
  root.addEventListener('touchend',e=>{
    const start=swipeStart;swipeStart=null;
    if(!start||!start.panel.isConnected||e.touches.length||!e.changedTouches.length)return;
    const touch=e.changedTouches[0],dx=touch.clientX-start.x,dy=touch.clientY-start.y;
    if(Math.abs(dx)<64||Math.abs(dx)<2*Math.abs(dy))return;
    const s=viewFor(start.panel),next=dx<0?1:0;
    if(s.focusPage!==next)start.panel.parentElement.querySelector('[data-act="focusFlip"]').click();
  },{passive:true});
  root.addEventListener('toggle',e=>{
    if(!e.target.matches?.('details.match-board'))return;
    const s=viewFor(e.target);if(s)s.reviewOpen=e.target.open;
  },true);
  root.addEventListener('change',e=>{
    const el=e.target,s=viewFor(el);if(!s)return;
    if(el.dataset.filter==='scope'){s.scope=el.value;filterPeople(s);return;}
    if(el.dataset.change==='localSheet'){openLocalSheet(el);return;}
    if(el.dataset.change==='workspace'){changeWorkspace(s,el.value);return;}
    if(el.dataset.change==='metric'){
      setKpi(s,el.value);paint(s);remember(s);stages[s.idx].querySelector('.picker select')?.focus({preventScroll:true});
    }
    if(el.name==='dept'&&el.closest('[data-form="edit"]')){
      const form=el.closest('form'),p=people[+form.dataset.id];
      const q=p.direct?{...p,dept:el.value}:p.dept===el.value?p:bare(p.id,p.name,p.team,el.value);
      form.querySelector('.special').innerHTML=specialist(q);
      form.querySelector('.preview').innerHTML=rowPreview(readPerson(form));
    }
  });
  root.addEventListener('input',e=>{
    if(e.target.dataset.filter==='name'){
      const s=viewFor(e.target);s.query=e.target.value;filterPeople(s);return;
    }
    const form=e.target.closest('form');if(!form)return;
    if(form.dataset.form==='tracker'){clearReview(form);return;}
    form.querySelector('.error').textContent='';
    if(form.dataset.form==='edit'&&e.target.name!=='dept'){
      syncStoreFields(form,e.target.name);
      const p=readPerson(form);
      form.querySelector('.preview').innerHTML=check(p)?'Check the numbers to preview results.':rowPreview(p);
    }
  });
  root.addEventListener('submit',e=>{e.preventDefault();save(e.target);});
  root.addEventListener('keydown',e=>{
    if(e.key==='Enter'&&!e.isComposing&&e.target.tagName==='INPUT'&&e.target.closest('form')){
      e.preventDefault();save(e.target.closest('form'));
    }
  });
  // Keep the intended source even if native drag autoscroll starts before dragstart.
  const movable='[data-drag],[data-group][draggable=true],[data-origin]';
  let drag=null,pressed=null;
  root.addEventListener('mousedown',e=>{pressed=e.button===0?e.target.closest(movable):null;});
  window.addEventListener('mouseup',()=>{pressed=null;},{signal:state.events.signal});
  function release(){
    drag=null;pressed=null;
    root.querySelectorAll('.dragging,.drop-over').forEach(el=>el.classList.remove('dragging','drop-over'));
  }
  root.addEventListener('dragstart',e=>{
    const row=pressed?.isConnected?pressed:e.target.closest(movable);pressed=null;
    if(!row||viewFor(row)!==viewFor(e.target)){e.preventDefault();return;}
    const ids=row.dataset.origin!=null?formerIds(+row.dataset.origin):row.dataset.group!=null?teamRows(squads[+row.dataset.group]).map(p=>p.id):picks.has(+row.dataset.drag)?[...picks]:[+row.dataset.drag];
    drag={s:viewFor(row),ids};
    e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',ids.length+' selected');
    row.classList.add('dragging');
  });
  root.addEventListener('dragover',e=>{
    if(!drag)return;const place=e.target.closest('[data-zone]');
    root.querySelectorAll('.drop-over').forEach(el=>{if(el!==place)el.classList.remove('drop-over');});
    if(place&&viewFor(place)===drag.s){e.preventDefault();e.dataTransfer.dropEffect='move';place.classList.add('drop-over');}
  });
  root.addEventListener('dragend',release);
  root.addEventListener('drop',e=>{
    if(!drag)return;const dest=e.target.closest('[data-zone]');
    if(dest&&drag.s===viewFor(dest)){e.preventDefault();move(drag.s,drag.ids,+dest.dataset.zone);}
    release();
  });
  root.addEventListener('animationend',e=>{
    if(e.animationName==='leader-band')e.target.closest('.profile')?.classList.remove('show-tier');
  });
  function look(i){
    stages[i].style.setProperty('--bar',styleOptions[i].bar+'px');
    stages[i].classList.toggle('no-motion',!styleOptions[i].animation);
  }
  const validDate=v=>{
    if(typeof v!=='string'||!/^20\d\d-\d\d-\d\d$/.test(v))return false;
    const when=new Date(v+'T12:00:00Z');
    return Number.isFinite(+when)&&when.toISOString().slice(0,10)===v;
  };
  function dateOf(v){
    const t=(v||'').trim();
    if(validDate(t))return t;
    const m=/^(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})$/.exec(t);
    if(!m)return '';
    const out=m[3].padStart(4,'20')+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0');
    return validDate(out)?out:'';
  }
  const showDate=(v,year=false)=>validDate(v)?new Date(v+'T12:00:00Z').toLocaleDateString('en-US',{year:year?'numeric':undefined,month:'short',day:'numeric',timeZone:'UTC'}):'';
  const canon=t=>String(t??'').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').replace(/[^a-z0-9]/g,'');
  const findTeam=g=>{
    const prefix=(g||'').trim().replace(/^(?:team|pod|leader)\s*[:#-]?\s*/i,'').split(/[^A-Za-z]+/)[0].toLowerCase();
    return ({__proto__:null,drew:0,drews:0,andrew:0,matt:1,matts:1,matthew:1,mike:2,mikes:2,michael:2,prasanna:3,prasannas:3})[prefix]??4;
  };
  function departmentFor(value,group){
    const t=(value||group||'').trim();
    if(/pc\s*\/\s*appl/i.test(t))return value?'A':'G';
    if(/\b(home[\s-]*theat(?:er|re)|ht)\b/i.test(t))return 'H';
    if(/\b(comput(?:ing|ers?)|pc)\b/i.test(t))return 'C';
    if(/\b(mobile|phones)\b/i.test(t))return 'M';
    if(/\b(appl(?:iances?)?)\b/i.test(t))return 'A';
    return 'G';
  }
  function readTracker(raw,period,decimalMode){
    if(!raw.trim())throw Error('Paste the table with its column headers.');
    if(raw.length>600000)throw Error('Use a table under 600,000 characters.');
    const lines=raw.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n').split('\n');
    const blank=x=>!x||/^(?:[–—-]|n\/?a|none|null|#n\/a|#div\/0!|#value!|\*+)$/i.test(x.trim());
    function split(line,mode){
      if(mode===',')return csvRow(line);
      if(mode==='|')return line.trim().replace(/^\||\|$/g,'').split('|').map(f=>f.trim().replace(/\*\*/g,''));
      return line.split('\t').map(f=>f.trim().replace(/^"([^"]*)"$/,'$1'));
    }
    const names=['employee','employeename','staff','staffname','advisorname','name','associate','advisor','teammember'];
    const header=(h,keys)=>h.findIndex(u=>keys.includes(u));
    let head=[],line=-1,mode='',detected='';
    const adopt=v=>{
      if(!v)return;
      if(detected&&detected!==v)throw Error('This table contains more than one date. Use one reporting period at a time.');
      detected=v;
    };
    for(let i=0;i<Math.min(40,lines.length);i++){
      const t=lines[i].trim();
      if(!t||/^(\x60\x60\x60|~~~)/.test(t))continue;
      const delim=lines[i].includes('\t')?'\t':t.includes('|')?'|':',';
      const cells=split(lines[i],delim),labels=cells.map(x=>canon(x.replace(/\(\s*\d+\s*x\s*\)\s*$/i,'')));
      if(header(labels,names)>=0&&cells.length>=2){head=labels;mode=delim;line=i;break;}
      if(cells.length>1)cells.forEach(x=>adopt(dateOf(x)));
    }
    if(!head.length)throw Error('Keep the Employee or Name header. Paste cells from Excel, a CSV or a Markdown table.');
    const pos=(...keys)=>header(head,keys);
    // A store export is recognized by its structure, never its filename.
    const storeFormat=pos('storeid')>=0&&pos('employeename')>=0&&pos('retaildirectsales')>=0;
    const loc={
      name:header(head,names),group:pos('leader','team','pod','manager','teamleader','leadername','supervisor'),
      dept:pos('department','dept','area','jobarea'),number:pos('advisornumber','staffnumber','employeenumber','staffno','number'),
      period:pos('date','period','reportdate','asof'),rev:pos('totalrev','rev','revenue','totalrevenue','sales','salesusd','totalsales'),
      h:pos('hours','hoursworked','hrs'),rph:pos('revperhour','revenueperhour','rph','revhr','revhour','salesperhour'),
      bp:pos('apps','bp','bps','bpsignups','applications','bpcount','appcount'),bpEff:pos('appeff','appefficiency','bpeff','bpefficiency'),
      pm:pos('pms','pm','pmsignups','memberships','pmcount'),pmEff:pos('pmeff','pmefficiency'),
      n:pos('surveycount','surveys','ratingscount'),rating:pos('5star','5starrating','5starrate','rating','stars','surveyaverage'),
      w:pos('warranty','warrantyattach','warrantyattachrate','warrantypercent','gsp'),
      company:pos('rank','companyrank','nationalrank'),pc:pos('pcbasket','pcbasketusd'),ht:pos('htbasket','htbasketusd'),
      office:pos('office','officeattach','officepercent','m365'),services:pos('services','servatt','servattach','servicesattach','serviceattach','servicespercent'),
      audioRate:pos('audio','audioattach','audiopercent')
    };
    if(storeFormat){
      const col=pattern=>head.findIndex(v=>pattern.test(v));
      Object.assign(loc,{
        store:pos('storeid'),job:pos('jobtitle'),number:-1,rev:pos('retaildirectsales'),marketplace:pos('marketplaceemployeegenerated'),
        rph:col(/^totaldirectsalessharecartperhour\d*$/),w:col(/^standalonewarrantyattach\d*$/),
        pm:pos('paidmembershipunits'),pmEff:col(/^paidmembershipefficiencyemployee\d*$/),
        bp:pos('appunits'),bpEff:col(/^appefficiencyamount\d*$/),
        n:pos('5starsurveycount'),company:pos('overallrank')
      });
      for(const k of ['job','h','rph','bp','bpEff','pm','pmEff','w','n','rating','company']){
        if(loc[k]<0)throw Error('Check the store export. Missing '+(storeFields.find(f=>f[0]===k)?.[1]||'job title')+' column.');
      }
    }
    const bands=[['bp','bpEff',pos('appsappeff','appsappefficiency','bpsbpeff')],['pm','pmEff',pos('pmspmeff','pmspmefficiency')],['n','rating',pos('surveys5star','surveys5starrating')]];
    const grouped=bands.some(a=>a[2]>=0);
    for(const [count,rate,k] of bands)if(k>=0){
      if(k+1>=head.length||head[k+1]&&!['actual','actaul','value','efficiency','appeff','pmeff','5star'].includes(head[k+1]))throw Error('Keep the blank columns between the dashboard headers. Paste the original spreadsheet range.');
      loc[count]=k;loc[rate]=k+1;
    }
    if(loc.rev<0&&loc.rph<0)throw Error('Include Total Rev or Rev Per Hour so impact can be calculated.');
    const oldStyle=grouped&&pos('accessoryattach')>=0&&pos('deptspecific')<0;
    let currentGroup='',columns={...loc},skipped=0,fractions=0;
    const result=[],known=new Map(),warnings=[];
    let storeId='';
    for(let i=line+1;i<lines.length;i++){
      const row=lines[i],num=i+1;
      if(!row.trim()&&oldStyle){currentGroup='Unassigned';continue;}
      if(!row.trim()||/^(\x60\x60\x60|~~~)/.test(row.trim())||mode==='|'&&/^[\s|:-]+$/.test(row))continue;
      const cells=split(row,mode);
      if(cells.every(f=>!f))continue;
      const get=k=>columns[k]>=0?(cells[columns[k]]||'').trim():'';
      const name=get('name'),normalized=cells.map(canon);
      if(oldStyle&&loc.group<0&&[loc.h,loc.rev,loc.rph,loc.bpEff,loc.pmEff,loc.w].every(k=>k<0||!cells[k])){
        currentGroup=name||'Unassigned';columns={...loc};continue;
      }
      if(names.includes(canon(name))&&normalized.includes('revperhour'))continue;
      if(normalized.filter(x=>['actual','actaul','goal','track'].includes(x)).length>=3){
        if(!name)throw Error('Row '+num+' needs a group name.');
        currentGroup=name;columns={...loc};
        for(const [key,set] of Object.entries({pc:['pcbasket'],ht:['htbasket'],office:['office','officeattach','m365'],services:['servattach','servatt','services','serviceattach','servicesattach'],audioRate:['audio','audioattach']})){
          const at=header(normalized,set);if(at>=0)columns[key]=at;
        }
        continue;
      }
      if(/^(?:grand total|store|store total|total|overall|store average|subtotal|team total|pod total|average)$/i.test(name)||/\s+(?:subtotal|total)$/i.test(name)){skipped++;continue;}
      if(!name&&cells.slice(0,Math.max(loc.w+1,loc.company+1,loc.pmEff+1,loc.rph+1)).filter(v=>!blank(v)).length===0){skipped++;continue;}
      if(!name||blank(name))throw Error('Check the employee name on row '+num+'.');
      if(grouped&&!currentGroup&&loc.group<0)throw Error('Keep each team’s Actual / Goal / Track header before its people.');
      if(mode===','&&cells.length>head.length)throw Error('Row '+num+' has extra columns. Quote values containing commas or paste tab-separated cells.');
      if(name.length>60||/[\u0000-\u001f]/.test(name)||/^[+@=\-]/.test(name))throw Error('Check the name on row '+num+'.');
      const idName=canon(name);
      if(!idName||known.has(idName))throw Error('Row '+num+' has a missing or repeated name.'+(known.has(idName)?' First seen on row '+known.get(idName)+'.':'')+' Use a unique full name per row.');
      known.set(idName,num);
      if(storeFormat){
        if(!/^\d{1,6}$/.test(get('store')))throw Error('Check Store ID in row '+num+'.');
        if(storeId&&storeId!==get('store'))throw Error('Use one store per report.');
        storeId=get('store');
      }
      if(!blank(get('period'))){const d=dateOf(get('period'));if(!d)throw Error('Check the date on row '+num+'.');adopt(d);}
      const group=get('group')||currentGroup;
      const former=(storeFormat?get('job'):group)||'Unassigned';
      const team=findTeam(group),role=departmentFor(get('dept'),former);
      if(former.length>80||/^[+@=\-]/.test(former)||/[\u0000-\u001f]/.test(former))throw Error('Check the group on row '+num+'.');
      const p={...bare(result.length,name,team,role),direct:true,sourceId:num,former,report:period||detected||null,...(storeFormat?{store:storeId}:{})};
      const readNumber=(k,percent)=>{
        const orig=get(k);if(blank(orig))return null;
        const signed=storeFormat&&['rev','h','rph','pm','marketplace'].includes(k)&&(/^-/.test(orig)||/^\(.*\)$/.test(orig));
        const clean=signed?orig.replace(/^[(-]|\)$/g,''):orig;
        const val=clean.replace(/^\$\s*/,'').replace(/%\s*$/,'').trim();
        if(!/^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$|^\.\d+$/.test(val)||(!percent&&orig.includes('%')))throw Error('Check '+(storeFields.find(f=>f[0]===k)?.[1]||k)+' in row '+num+'.');
        let x=Number(val.replaceAll(',',''))*(signed?-1:1);
        if(percent&&x>0&&x<1&&!orig.includes('%')){fractions++;if(decimalMode==='fraction')x=Number((x*100).toFixed(6));}
        return x;
      };
      for(const key of ['number','company','rev','marketplace','h','bp','pm','n','rph','bpEff','pmEff','w','rating','pc','ht','office','services','audioRate']){
        p[key]=readNumber(key,['w','office','services','audioRate'].includes(key));
      }
      if(p.company===0||p.company===(storeFormat?999999:99999))p.company=null;
      if(storeFormat){
        if(p.rev==null||p.h==null)throw Error('Check sales and hours in row '+num+'.');
        if(p.rev>0&&p.bp>0&&p.bpEff==null)p.bpEff=Number((p.rev/p.bp).toFixed(2));
        const issue=check(p);if(issue)throw Error('Row '+num+' · '+issue);
        result.push(p);
        if(result.length>300)throw Error('Use up to 300 people in one period.');
        continue;
      }
      if(p.rph==null&&p.rev>0&&p.h>0)p.rph=Number((p.rev/p.h).toFixed(2));
      if(p.bpEff==null&&p.bp!=null&&p.rev>0)p.bpEff=p.bp?Number((p.rev/p.bp).toFixed(2)):0;
      if(p.pmEff==null&&p.pm!=null&&p.rev>0)p.pmEff=p.pm?Number((p.rev/p.pm).toFixed(2)):0;
      if(p.rating>0&&p.n===0)throw Error('Row '+num+' has a rating but zero surveys.');
      if((p.bp===0&&p.bpEff>0&&p.bpEff<20000)||(p.pm===0&&p.pmEff>0&&p.pmEff<20000))throw Error('Check signup counts and efficiency in row '+num+'.');
      if(p.rev===0&&p.rph>0)throw Error('Check sales and revenue per hour on row '+num+'.');
      if(p.rph===0)p.rph=null;
      if(p.w>100)throw Error('Check the warranty percentage on row '+num+'. It exceeds 100%.');
      const issue=check(p);
      if(issue)throw Error('Row '+num+' · '+issue);
      if(!p.rph&&!p.rev&&metrics.some(k=>applicable(p,k)&&directValue(p,k)!=null))throw Error('Row '+num+' needs sales or revenue per hour to weight its results.');
      result.push(p);
      if(result.length>300)throw Error('Use up to 300 people in one period.');
    }
    if(!result.length)throw Error('No employee rows found.');
    if(period&&detected&&detected!==period)throw Error('The report shows '+showDate(detected,true)+'. Use that date or check the pasted rows.');
    const date=detected||period;
    if(storeFormat){
      const inactive=result.filter(p=>!(p.rev>0)).length;
      const invalid=result.filter(p=>p.w>100).length;
      if(inactive)warnings.push(inactive+' without positive direct sales, kept outside scoring');
      if(invalid)warnings.push(invalid+' warranty rates over 100% excluded');
      warnings.push('Employee numbers omitted');
    }
    const measured=result.filter(p=>p.rph>0||p.rev>0);
    if(!measured.length)throw Error('No sales or revenue per hour found. Use Add people for names only.');
    const estimate=!storeFormat&&measured.some(p=>!(p.rev>0));
    if(estimate&&measured.some(p=>!(p.rph>0)))throw Error('Supply sales for all measured rows or revenue per hour for each one. They cannot be mixed.');
    result.forEach(p=>{p.report=date||null});
    if(skipped)warnings.push(skipped+' summary or empty rows excluded');
    if(estimate)warnings.push('RPH weighting assumes equal hours');
    if(fractions&&!decimalMode)warnings.push('Choose how to read decimal rates');
    return {date,rows:result,estimate,fractions,warnings};
  }
  const savedReports=new Map();
  const reportKeys=()=>Object.keys(bags).filter(k=>k.startsWith('report-'));
  function sheetName(key,full=false){
    if(key==='demo')return full?'Archive · May 3, 2026':'May archive';
    if(key==='work')return 'Your roster';
    if(!Object.hasOwn(bags,key))return 'Tracker';
    const at=key.split('/')[0].slice(7),j=key.split('/')[1];
    return showDate(at,full)+(j?' · '+j:'');
  }
  function workspaceMenu(){
    const list=[...reportKeys(),'demo','work'];
    if(list.length>3)return `<label class="sheet-select">Roster<select name="roster" data-change="workspace" aria-label="Roster date">${map(list,k=>`<option value="${k}" ${k===workspace?'selected':''}>${sheetName(k,true)}</option>`)}</select></label>`;
    return `<div class="segments sheets">${map(list,k=>button('workspace',k,sheetName(k),'seg','',`aria-pressed="${workspace===k}"`))}</div>`;
  }
  function newReport(s,data,period,opened=false){
    if(!validDate(period))throw Error('Use the date printed on the tracker.');
    const base='report-'+period;
    let key=base,i=1;
    while(Object.hasOwn(bags,key))key=base+'/'+(++i);
    const prior=pack();
    restore(data);
    bags[workspace]=prior;
    workspace=key;
    changes[key]=[];
    bags[key]=pack();if(opened)savedReports.set(key,JSON.stringify(bags[key]));
    views.forEach((v,j)=>Object.assign(v,fresh(j)));
    note='Opened '+sheetName(key,true)+' · '+people.length+' people';
    refreshViews();
    window.scrollTo({top:0,behavior:'instant'});
  }
  const previews=new WeakMap();
  function trackerPage(s){
    return sub(s,'Import tracker')+`<form class="data-edit tracker-form" data-form="tracker" novalidate>
      <label class="sheet-picker">Excel, CSV or text file<input type="file" name="localFile" accept=".xlsx,.csv,.txt,.tsv,.md" data-change="localSheet"></label>
      <label>Or paste a table with headers<textarea name="tracker" maxlength="600000" rows="7" autocomplete="off" spellcheck="false" placeholder="Paste the Employee dashboard or a table with Name, Leader, Sales, RPH and KPIs"></textarea></label>
      <div class="tracker-setup"><label>Report date<input type="date" name="reportDate" min="2000-01-01" max="2099-12-31"></label>
        <label class="decimals" hidden>Decimal rates without %<select name="decimalMode">
          <option value="">Choose the unit</option><option value="fraction">0.25 means 25%</option><option value="percent">0.25 means 0.25%</option>
        </select></label>
        ${ctl('save','','Preview',null,'primary')}
      </div>
      <small>Each report opens separately. Excel imports use the saved cell values.</small>
      <div class="error" role="alert"></div><div class="table-check" aria-live="polite"></div>
      <div class="actions">${ctl('back','','Cancel')}</div>
    </form>`;
  }
  function clearReview(form){
    previews.delete(form);
    form.querySelector('.table-check').replaceChildren();
    form.querySelector('.error').textContent='';
  }
  function previewTracker(form){
    clearReview(form);
    const f=form.elements,err=form.querySelector('.error'),panel=form.querySelector('.table-check');
    try{
      const d=readTracker(f.tracker.value,f.reportDate.value,f.decimalMode.value);
      if(!f.reportDate.value&&d.date)f.reportDate.value=d.date;
      form.querySelector('.decimals').hidden=!d.fractions;
      if(!validDate(d.date))err.textContent='Choose the reporting date. The chat date may be different.';
      if(d.fractions&&!f.decimalMode.value)err.textContent='Choose how to read values between 0 and 1 without a percent sign. Then preview again.';
      const counts=squads.map(t=>[t.name,d.rows.filter(p=>p.team===t.id).length]);
      const basis=d.estimate?'RPH estimate':dollars(total(d.rows,p=>p.rev||0))+(d.rows[0]?.store?' net direct sales':' sales');
      const ready=!err.textContent;
      panel.innerHTML=`<div class="tracker-summary"><h2>${showDate(d.date,true)||'Report'} · ${d.rows.length} people</h2><span>${basis}</span></div>
        <div class="counts-row">${map(counts,([name,n])=>`<span>${name} <b>${n}</b></span>`)}</div>
        ${d.warnings.length?`<small>${esc(d.warnings.join(' · '))}</small>`:''}
        ${ready?`<div class="actions open-report">${ctl('acceptReport','','Open '+showDate(d.date)+' report','check','primary')}</div>`:''}
        <div class="review-lines"><div class="review-line review-labels"><span>Person</span><span>Leader</span><span>Sales</span><span>RPH</span><span>Warranty</span></div>
        ${map(d.rows,p=>`<div class="review-line"><span>${label(p)}<small>${deptTitle(p)}</small></span>
          <span>${teamOf(p).name}</span><span>${p.rev==null?'—':amount(p.rev)}</span><span>${p.rph==null?'—':dollars(p.rph)}</span><span>${p.w>100?'Check '+fmt(byId.w,p.w):fmt(byId.w,p.w)}</span></div>`)}
        </div>`;
      if(ready)previews.set(form,{date:d.date,data:{version:1,people:d.rows,goals:goals()}});
    }catch(e){err.textContent=e.message;}
  }
  function acceptReport(form,s){
    const draft=previews.get(form);if(!draft)return;
    try{newReport(s,draft.data,draft.date);}
    catch(e){form.querySelector('.error').textContent=e.message;}
  }
  // Read cached cell values and types locally. Do not evaluate formulas or load linked workbooks.
  async function openTrackerData(file){
    if(file.size>12*1024*1024)throw Error('Use a tracker under 12 MB.');
    if(!/\.xlsx$/i.test(file.name)){
      if(!/\.(tsv|txt|csv|md)$/i.test(file.name))throw Error('Choose an Excel .xlsx file or a text table.');
      const text=await file.text();
      if(/[\x00\ufffd]/.test(text))throw Error('Save the table in UTF-8 or paste the cells from Excel.');
      return text;
    }
    if(!globalThis.DecompressionStream)throw Error('This browser needs a pasted table. Copy the Employee RPD cells from Excel.');
    const bytes=new Uint8Array(await file.arrayBuffer());
    const bin=new DataView(bytes.buffer);
    const u16=i=>bin.getUint16(i,true),u32=i=>bin.getUint32(i,true);
    const decode=new TextDecoder('utf-8',{fatal:true});
    const invalid=()=>Error('Cannot read the workbook. Save a fresh .xlsx file or paste the table.');
    let end=bytes.length-22;
    for(;end>=Math.max(0,bytes.length-65557);end--)if(u32(end)===0x06054b50&&end+22+u16(end+20)===bytes.length)break;
    if(end<0||end<bytes.length-65557||u16(end+4)||u16(end+6)||u16(end+10)>3500)throw invalid();
    let at=u32(end+16);
    const parts=new Map();
    for(let n=0;n<u16(end+10);n++){
      if(at+46>bytes.length||u32(at)!==0x02014b50)throw invalid();
      const len=u16(at+28),name=decode.decode(bytes.subarray(at+46,at+46+len));
      if(parts.has(name))throw invalid();
      parts.set(name,{offset:u32(at+42),size:u32(at+24),packed:u32(at+20),method:u16(at+10),flags:u16(at+8),crc:u32(at+16)});
      at+=46+len+u16(at+30)+u16(at+32);
    }
    if(parts.has('xl/vbaProject.bin'))throw Error('Use a macro-free copy or paste the table.');
    const crcTable=Array.from({length:256},(_,i)=>{for(let b=0;b<8;b++)i=i&1?0xedb88320^(i>>>1):i>>>1;return i>>>0;});
    let totalSize=0;
    async function xml(name){
      const p=parts.get(name);
      if(!p||p.flags&1||![0,8].includes(p.method)||p.size>14000000||(totalSize+=p.size)>26500000)throw invalid();
      const start=p.offset;
      if(start+30>bytes.length||u32(start)!==0x04034b50)throw invalid();
      const from=start+30+u16(start+26)+u16(start+28);
      if(from+p.packed>bytes.length)throw invalid();
      const packed=bytes.subarray(from,from+p.packed);
      let data=packed;
      if(p.method===8){
        const reader=new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        data=new Uint8Array(p.size);let w=0;
        while(true){
          const {done,value}=await reader.read();if(done)break;
          if(w+value.length>p.size){await reader.cancel();throw invalid();}
          data.set(value,w);w+=value.length;
        }
        if(w!==p.size)throw invalid();
      }
      if(data.length!==p.size)throw invalid();
      let crc=-1;
      for(const byte of data)crc=(crc>>>8)^crcTable[(crc^byte)&255];
      if(((crc^-1)>>>0)!==p.crc)throw invalid();
      const text=decode.decode(data);
      if(/<!DOCTYPE|<!ENTITY/i.test(text))throw invalid();
      const doc=new DOMParser().parseFromString(text,'application/xml');
      if(doc.getElementsByTagName('parsererror').length)throw invalid();
      return doc;
    }
    const find=(el,t)=>el?[...el.getElementsByTagNameNS('*',t)]:[];
    const first=(el,t)=>el?.getElementsByTagNameNS('*',t)[0];
    const book=await xml('xl/workbook.xml');
    const sheets=find(book,'sheet').filter(s=>!['hidden','veryHidden'].includes(s.getAttribute('state')));
    const selected=sheets.find(s=>canon(s.getAttribute('name'))==='employeerpd')||sheets.find(s=>/^(employeeperformance|podtracker|teamarena|roster|tracker)$/.test(canon(s.getAttribute('name'))))||(sheets.length===1?sheets[0]:null);
    if(!selected)throw Error('Choose the Employee RPD tab in Excel and paste its cells.');
    const rels=await xml('xl/_rels/workbook.xml.rels');
    const rel=find(rels,'Relationship').find(r=>r.getAttribute('Id')===selected.getAttribute('r:id'));
    if(!rel||rel.getAttribute('TargetMode')==='External')throw invalid();
    const path=(rel.getAttribute('Target')||'').replace(/^\/?xl\//,'').replace(/^\.\//,'');
    if(!/^worksheets\/[\w.-]+\.xml$/i.test(path))throw invalid();
    const textIn=n=>find(n,'t').map(t=>t.textContent||'').join('');
    const strings=parts.has('xl/sharedStrings.xml')?find(await xml('xl/sharedStrings.xml'),'si').map(textIn):[];
    const styles=parts.has('xl/styles.xml')?await xml('xl/styles.xml'):null;
    const formats=new Map(find(styles,'numFmt').map(f=>[+f.getAttribute('numFmtId'),f.getAttribute('formatCode')||'']));
    const types=find(first(styles,'cellXfs'),'xf').map(x=>{
      const id=+x.getAttribute('numFmtId'),fmt=(formats.get(id)||'').replace(/"[^"]*"|\\.|\[[^\]]*\]/g,'');
      if([9,10].includes(id)||fmt.includes('%'))return 'percent';
      if([14,15,16,17,22].includes(id)||/[dy]/i.test(fmt)&&/m/i.test(fmt))return 'date';
      return 'number';
    });
    const epoch=/^(1|true)$/i.test(first(book,'workbookPr')?.getAttribute('date1904')||'')?Date.UTC(1904,0,1):Date.UTC(1899,11,30);
    const doc=await xml('xl/'+path),data=first(doc,'sheetData');
    if(!data)throw invalid();
    const rows=[];
    let noResult=0;
    for(const row of find(data,'row')){
      const arr=[];let any=false;
      for(const cell of find(row,'c')){
        const ref=cell.getAttribute('r')?.match(/^([A-Z]+)\d+$/);
        if(!ref)continue;
        const idx=[...ref[1]].reduce((num,x)=>num*26+x.charCodeAt(0)-64,0)-1;
        if(idx>120)continue;
        const v=first(cell,'v');
        const t=cell.getAttribute('t')||'n';
        let x=v?.textContent??'';
        if(t==='s'&&x!=='')x=strings[+x]??'';
        if(t==='inlineStr')x=textIn(cell);
        if(t==='d')x=x.slice(0,10);
        if(t==='e'){
          if(x!=='#N/A')throw Error('Review the spreadsheet error in '+cell.getAttribute('r')+' before importing.');
          x='#N/A';
        }
        if(t==='n'&&x!==''){
          const n=Number(x),kind=types[+cell.getAttribute('s')];
          if(!Number.isFinite(n))throw invalid();
          if(kind==='date')x=new Date(epoch+Math.floor(n)*86400000).toISOString().slice(0,10);
          else if(kind==='percent')x=String(Number((100*n).toFixed(6)))+'%';
          else x=String(Number(n.toFixed(6)));
        }
        if(!v&&first(cell,'f'))noResult++;
        arr[idx]=String(x).replace(/[\t\r\n]+/g,' ').trim();
        if(arr[idx])any=true;
      }
      if(any){
        const at=Number(row.getAttribute('r')||rows.length+1);
        if(!Number.isSafeInteger(at)||at<=rows.length||at>900)throw Error('Check row numbers or paste a smaller report.');
        while(rows.length<at-1)rows.push('');
        rows.push(arr.join('\t'));
      }
      if(rows.length>900)throw Error('Paste one store and reporting period at a time.');
    }
    if(noResult&&!rows.length)throw Error('Open the report in Excel, recalculate it and save a copy. No cached results were found.');
    if(!rows.length)throw Error('The tracker tab is empty.');
    return rows.join('\n');
  }
  async function openLocalSheet(input){
    const file=input.files[0],form=input.closest('form');if(!file||!form)return;
    const note=form.querySelector('.error'),f=form.elements;
    clearReview(form);input.disabled=true;
    const before=f.tracker.value;
    try{
      const result=await openTrackerData(file);
      if(!form.isConnected||before!==f.tracker.value)return;
      if(result.length>600000)throw Error('Use a smaller report.');
      f.tracker.value=result;f.reportDate.value='';f.decimalMode.value='';
      form.dataset.modified='true';
      previewTracker(form);
    }catch(e){note.textContent=e.message||'Open a different copy.';}
    finally{input.disabled=false;input.value='';}
  }
  function remember(){}
  // Protect unsaved local work separately from the shared revision.
  let savedWork=JSON.stringify(bags.work),savedSample=JSON.stringify(sample);
  const sheet=key=>key===workspace?pack():bags[key];
  const workPending=()=>JSON.stringify(sheet('work'))!==savedWork;
  function personalSample(){
    const a=sheet('demo');
    return JSON.stringify(a)!==savedSample;
  }
  const reportPending=key=>JSON.stringify(sheet(key))!==savedReports.get(key);
  const currentDirty=()=>workspace==='demo'?personalSample():workspace==='work'?workPending():reportPending(workspace);
  function fileNotice(local){
    if(workspace===state.sharedKey)return sheetName(workspace,true)+' · Shared roster';
    if(workspace.startsWith('report-'))return sheetName(workspace,true)+(currentDirty()?' · <strong>Unsaved report</strong>':' · This tab');
    if(local)return workPending()?'<strong>Unsaved changes</strong> · Save a copy before closing.':'Your roster · Stored in this tab';
    return personalSample()?'<strong>Unsaved May 3 changes</strong>':workPending()?'Your roster has unsaved changes.':'May 3, 2026 · Original roster';
  }
  root.addEventListener('input',e=>{const form=e.target.closest('form');if(form)form.dataset.modified='true';});
  state.dirty=()=>Boolean(state.hasPending?.()||workPending()||personalSample()||reportKeys().some(key=>key!==state.sharedKey&&reportPending(key))||
    root.querySelector('section[data-variant]:not([hidden]) form[data-modified]'));
  window.addEventListener('beforeunload',event=>{
    if(state.dirty()){event.preventDefault();event.returnValue=true;}
  },{signal:state.events.signal});
  function selectView(index){
    if(!stages[index])return;
    const last=stages.findIndex(st=>!st.parentElement.hidden);
    const s=views[index];s.screen='home';s.stack=[];s.goals=false;
    if(last>=0)setKpi(s,views[last].m);
    stages.forEach((el,j)=>{
      el.parentElement.hidden=index!==j;
      if(index!==j)el.querySelector('.show-tier')?.classList.remove('show-tier');
    });
    picks.clear();paint(s);
    window.scrollTo({top:0,behavior:'instant'});
  }
  function exportRoster(){
    const header=['Leader','Advisor number','Name','Department','Sales USD','Hours','Warranty percent','BP signups','PM signups','Survey count','Survey star sum','Qualifying sales','Basket USD','Office sales','Service sales','Audio sales','Score','Company rank','Tier'];
    const includeRates=hasHistory(),dated=people.some(p=>p.report);
    if(includeRates)header.push('Arena ID','Original group','Period','Revenue per hour','BP efficiency','PM efficiency','5-star rating','PC basket USD','HT basket USD','Office percent','Services percent','Audio percent');
    if(dated){header[19]='Source row';header.push('Data source');}
    const store=hasStore();
    if(store)header.push('Store ID','Marketplace USD');
    const sections=store||people.some(p=>p.program)||leaderFocus.some(Boolean);
    if(sections)header.push('Roster section','Leader focus');
    const clean=str=>{
      let v=String(str??'');
      if(typeof str!=='number'&&/^[=+@-]/.test(v))v="'"+v;
      return /[",\r\n]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;
    };
    const data=people.map(p=>[teamOf(p).name,p.number,p.name,dept[p.dept],p.rev,p.h,p.w,p.bp,p.pm,p.n,p.stars,p.sales,p.basket,p.dept==='C'?p.units:'',p.dept==='H'?p.units:'',p.audio,p.score?.toFixed(1),p.rank,p.tier,
      ...(includeRates?p.direct?[p.sourceId,p.former,p.report||'2026-05-03',p.rph,p.bpEff,p.pmEff,p.rating,p.pc,p.ht,p.office,p.services,p.audioRate]:Array(12).fill(null):[]),...(dated?[p.report?'Tracker':'Manual']:[]),...(store?[p.store,p.marketplace]:[]),...(sections?[p.program?'Retail Programs':'Main',byId[leaderFocus[p.team]]?.name||'']:[]) ]);
    return [header,...data].map(row=>row.map(clean).join(',')).join('\r\n')+'\r\n';
  }
  const csvRow=s=>{
    const row=[];let part='',quoted=false;
    for(let i=0;i<s.length;i++){
      const ch=s[i];
      if(ch==='"'){if(quoted&&s[i+1]==='"'){part+='"';i++;}else quoted=!quoted;}
      else if(ch===','&&!quoted){row.push(part.trim());part='';}else part+=ch;
    }
    if(quoted)throw Error('Check the quotation marks in this CSV.');
    row.push(part.trim());return row;
  };
  function fromCsv(txt){
    const rows=txt.replace(/^\ufeff/,'').trim().split(/\r?\n/).filter(Boolean).map(csvRow);
    const h=rows.shift();
    if(!h||!['Leader','Team'].includes(h[0])||h[4]!=='Sales USD')throw Error('Choose a CSV exported from Team Arena.');
    const sections=h.at(-2)==='Roster section'&&h.at(-1)==='Leader focus';
    const focus=teams.map(()=>null);
    const data=rows.map((record,index)=>{
      if(sections&&record.length!==h.length)throw Error('Check the section and focus columns.');
      const cells=sections?record.slice(0,-2):record;
      const num=i=>!cells[i]?null:Number(cells[i]);
      const leader=String(cells[0]||'').toLowerCase(),dep=s=>s.toLowerCase();
      const team=squads.find(t=>dep(t.name)===leader)?.id??['wolves','stags','falcons','drakes','unassigned'].indexOf(leader);
      const code=Object.keys(dept).find(x=>dep(dept[x])===dep(cells[3]||''));
      if(team<0||!code||cells.length<16)throw Error(`Check leader, department and fields in CSV row ${index+2}.`);
      const program=sections&&record.at(-2)==='Retail Programs';
      if(sections&&!['Main','Retail Programs'].includes(record.at(-2)))throw Error('Choose Main or Retail Programs in the roster section column.');
      if(sections&&record.at(-1)){
        const metric=metrics.find(m=>m.name===record.at(-1));
        if(!teams[team]||!metric||focus[team]&&focus[team]!==metric.id)throw Error('Check matching leader focus values in this CSV.');
        focus[team]=metric.id;
      }
      const name=String(cells[2]||'').replace(/^'(?=[=@+-])/,'');
      const report=h[19]==='Source row'&&h[31]==='Data source'&&cells[31]==='Tracker';
      const store=h[32]==='Store ID'&&h[33]==='Marketplace USD';
      const rates=(h[19]==='Arena ID'||report)&&cells[19]?{
        ...(store&&cells[32]?{store:cells[32],marketplace:num(33)}:{}),
        ...(report?{report:cells[21]}:{}),
        direct:true,sourceId:num(19),former:String(cells[20]||''),rph:num(22),bpEff:num(23),pmEff:num(24),
        rating:num(25),pc:num(26),ht:num(27),office:num(28),services:num(29),audioRate:num(30)
      }:{};
      if(rates.direct&&(report?(!validDate(cells[21])||cells.length!==(store?34:32)):(cells[21]!=='2026-05-03'||cells.length!==31)))throw Error(`Check tracker fields in row ${index+2}.`);
      return {...bare(index,name,team,code),...programField({program}),...rates,number:num(1),rev:num(4),h:num(5),w:num(6),bp:num(7),pm:num(8),n:num(9),stars:num(10),sales:num(11),basket:num(12),units:num(code==='H'?14:13),audio:num(15),company:num(17)};
    });
    return {version:1,people:data,goals:goals(),focus};
  }
  function saveFile(text,name,contentType){
    const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:contentType}));
    a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const loadFile=shadow.querySelector('#load-teamarena');
  let returnTo=null;
  function files(act,s){
    const tag=workspace==='demo'?'May-03':workspace==='work'?'roster':workspace.slice(7).replace('/','-');
    if(act==='csv')saveFile('\ufeff'+exportRoster(),'TeamArena-'+tag+'.csv','text/csv;charset=utf-8');
    if(act==='download'){
      const snapshot=pack();
      saveFile(JSON.stringify(snapshot,null,2),'TeamArena-'+tag+'.json','application/json');
      if(workspace==='work')savedWork=JSON.stringify(snapshot);else if(workspace==='demo')savedSample=JSON.stringify(snapshot);else savedReports.set(workspace,JSON.stringify(snapshot));
      paint(s);
    }
    if(act==='import'){
      returnTo=s;loadFile.value='';loadFile.click();
    }
  }
  loadFile.addEventListener('change',async()=>{
    const file=loadFile.files[0],s=returnTo;if(!file||!s)return;
    try{
      if(file.size>2e6)throw Error('Open a roster file under 2 MB.');
      const txt=await file.text(),draft=file.name.toLowerCase().endsWith('.csv')?fromCsv(txt):JSON.parse(txt);
      const date=Array.isArray(draft?.people)&&draft.people.find(p=>p?.report)?.report;
      if(date){newReport(s,draft,date,true);return;}
      const prev=workspace!=='work'?bags.work:pack();
      const before=pack();restore(draft);
      if(workspace!=='work'){bags[workspace]=before;workspace='work';}
      if(trail().length>=40)trail().shift();
      trail().push(prev);savedWork=JSON.stringify(pack());
      views.forEach((v,i)=>Object.assign(v,fresh(i)));go(s,'roster');
      note=`Opened ${people.length} people in Your roster`;refreshViews();
    }catch(e){
      note=e instanceof SyntaxError?'Could not read this copy. Check the saved file.':e.message;paint(s);
    }
  });
  stages.forEach((_,i)=>look(i));
  const preferred=packet.current;
  if(preferred){
    const seed=readTracker(preferred.table,preferred.date,'');
    if(seed.rows.length!==preferred.count||seed.fractions||!seed.date||!seed.rows.every(p=>p.store===preferred.store)){
      throw Error('Store report integrity check failed.');
    }
    readBoard(seed.rows,preferred.board,[]);
    newReport(views[0],{version:1,goals:goals(),people:seed.rows},seed.date,true);
    note='';
  }else refreshViews();
  selectView(0);
  // The active report is shared. History and explicitly imported files stay local.
  const shared=state.sharedKey, original=pack(), signal=state.events.signal;
  let revision=packet.revision, queued=false, writing=false, polling=false;
  let pending=null, conflict=false, timer, failures=0, failed=false, restoring=false;
  const bar=document.createElement('div');
  bar.className='sync-strip';
  bar.innerHTML=`<span role="status" aria-live="polite"></span>
    <button type="button" class="retry" hidden>Retry</button>
    <button type="button" class="export-pending" hidden>Save my copy</button>
    <button type="button" class="reload" hidden>Load shared version</button>
    <button type="button" class="versions" hidden>Backups</button>`;
  shell.prepend(bar);
  const status=bar.querySelector('span'), retry=bar.querySelector('.retry');
  const backups=bar.querySelector('.versions'), reload=bar.querySelector('.reload');
  const download=bar.querySelector('.export-pending');
  const dialog=document.createElement('dialog');
  dialog.className='backup-list';
  dialog.setAttribute('aria-label','Restore a backup');
  shell.append(dialog);
  const rpc=(action,extra={})=>state.bridge.invokeMethodAsync('SyncLeadership',action,{date:preferred.date,revision,...extra});
  const localEdits=()=>queued||Boolean(pending)||writing||conflict;
  const isEditing=()=>Boolean(picks.size||drag||pressed||root.querySelector('section:not([hidden])[data-variant] form')||
    shadow.activeElement?.matches('input,textarea,select'));
  function show(){
    const current=workspace===shared;
    bar.classList.toggle('sync-warning',conflict||failed);
    status.textContent=conflict?'Another leader saved changes. Your edits are still here.':
      failed?(localEdits()?'Not saved · Check connection and retry':'Cannot check for updates'):
      restoring?'Restoring…':localEdits()?'Saving…':!current?'Local copy · Edits stay in this tab':
      'Shared · '+(revision?'Saved · v'+revision:'Autosave on');
    retry.hidden=!failed||conflict;
    download.hidden=!(conflict||failed&&localEdits());
    reload.hidden=!conflict;
    backups.hidden=!state.owner||!current;
    backups.disabled=restoring||localEdits()||isEditing();
  }
  function applyShared(next,clearUndo=true){
    const incoming=next.document??original;
    if(workspace===shared){
      restore(incoming);
      bags[shared]=pack();
      if(clearUndo){picks.clear();changes[shared]=[];note='';}
      for(const view of views){
        if(!people[view.player]){view.screen='home';view.stack=[];view.player=0;}
        view.selected=view.selected.filter(id=>people[id]);
      }
      refreshViews();
    }else{
      bags[shared]=incoming;
      changes[shared]=[];
    }
    revision=next.revision;
    savedReports.set(shared,JSON.stringify(bags[shared]));
  }
  async function flush(){
    clearTimeout(timer);
    if(signal.aborted||writing||conflict||restoring||(!queued&&!pending))return;
    writing=true;failed=false;
    if(!pending){
      pending={revision,request:crypto.randomUUID(),document:sheet(shared)};
      queued=false;
    }
    show();
    try{
      const result=await rpc('save',pending);
      if(signal.aborted)return;
      if(result.conflict){conflict=true;return;}
      if(!result.accepted||result.revision!==pending.revision+1)throw Error('Unconfirmed save');
      revision=result.revision;
      savedReports.set(shared,JSON.stringify(pending.document));
      pending=null;failures=0;
    }catch{
      failed=true;failures++;
    }finally{
      writing=false;show();
      if(!signal.aborted&&!conflict&&(queued||pending)&&failures<5)
        timer=setTimeout(flush,failed?1000*2**failures:0);
    }
  }
  function changed(){
    if(workspace!==shared)return;
    queued=true;show();
    if(!writing&&!conflict){clearTimeout(timer);timer=setTimeout(flush,150);}
  }
  async function poll(){
    if(signal.aborted||document.hidden||polling||restoring||conflict||dialog.open)return;
    if(localEdits()){if(failed)flush();return;}
    if(workspace!==shared||isEditing())return;
    polling=true;
    const start=revision;
    try{
      const next=await rpc('poll');
      if(signal.aborted||start!==revision||localEdits()||isEditing()||restoring||dialog.open)return;
      if(next.revision>revision)applyShared(next);
      failed=false;
    }catch{if(!localEdits())failed=true;}
    finally{polling=false;show();}
  }
  download.onclick=()=>saveFile(JSON.stringify(sheet(shared),null,2),'TeamArena-unsynced-'+preferred.date+'.json','application/json');
  reload.onclick=async()=>{
    if(isEditing()){alert('Finish editing or clear your selection before reloading.');return;}
    if(!confirm('Replace your unsaved changes with the latest shared report? Save your copy first to keep them.'))return;
    try{
      shell.inert=true;
      const latest=await rpc('poll',{revision:-1});
      if(signal.aborted)return;
      applyShared(latest);
      pending=null;queued=false;failed=false;conflict=false;failures=0;
    }catch{alert('Could not load the shared report. Your changes are still here.');}
    finally{shell.inert=false;show();}
  };
  retry.onclick=()=>{failures=0;localEdits()?flush():poll();};
  const resume=()=>{if(!document.hidden)poll();};
  window.addEventListener('online',resume,{signal});
  window.addEventListener('focus',resume,{signal});
  document.addEventListener('visibilitychange',resume,{signal});
  const watch=setInterval(poll,20000);
  signal.addEventListener('abort',()=>{clearInterval(watch);clearTimeout(timer);},{once:true});

  async function listVersions(before=null){
    if(!state.owner||localEdits()||restoring||workspace!==shared||isEditing())return;
    if(!dialog.open)dialog.showModal();
    dialog.innerHTML='<h2>Backups</h2><p>Loading…</p><button class="dismiss">Close</button>';
    dialog.querySelector('.dismiss').onclick=()=>dialog.close();
    try{
      const result=await rpc('versions',{before});
      if(signal.aborted||!dialog.open)return;
      if(result.revision!==revision){dialog.close();await poll();return;}
      const option=(id,label)=>`<button data-restore="${id}" ${id===revision?'disabled':''}>${label} ${id===revision?'· Current':''}</button>`;
      const rows=map(result.items,item=>option(item.revision,'v'+item.revision+' · '+new Date(item.saved_at).toLocaleString()+
        (item.restored_from==null?'':' · from v'+item.restored_from)));
      dialog.innerHTML=`<h2>Backups</h2><p>Restoring changes the report for every leader. The current version stays available.</p>
        <div>${rows}${option(0,'Original · '+showDate(preferred.date,true))}</div>
        ${result.items.length===30?'<button class="older">Older versions</button>':''}
        <button class="dismiss">Close</button>`;
      dialog.querySelector('.dismiss').onclick=()=>dialog.close();
      dialog.querySelector('.older')?.addEventListener('click',()=>listVersions(result.items.at(-1).revision));
      dialog.querySelectorAll('[data-restore]').forEach(el=>el.onclick=()=>restoreVersion(Number(el.dataset.restore)));
    }catch{dialog.querySelector('p').textContent='Unable to load backups. Please retry.';}
  }
  async function restoreVersion(target){
    if(localEdits()||restoring||!confirm('Restore '+(target?'version '+target:'the original report')+' for all leaders?'))return;
    restoring=true;root.inert=true;dialog.close();show();
    try{
      const result=await rpc('restore',{target,request:crypto.randomUUID()});
      if(signal.aborted)return;
      if(result.conflict)alert('A newer version was saved. Review it before restoring.');
      if(result.accepted||result.conflict)applyShared(result);
      else throw Error('Restore not confirmed');
      failed=false;
    }catch{failed=true;alert('Restore could not be confirmed. Refresh to check the shared version.');}
    finally{restoring=false;root.inert=false;show();}
  }
  backups.onclick=()=>listVersions();
  state.hasPending=()=>localEdits()||restoring;
  state.search=()=>{
    const s=views[stages.findIndex(el=>!el.parentElement.hidden)];
    if(!s||dialog.open||restoring)return;
    if(root.querySelector('section[data-variant]:not([hidden]) form[data-modified]')&&!confirm('Discard the unfinished form and open the roster?'))return;
    s.scope='all';s.query='';picks.clear();go(s,'roster');paint(s);
    const input=stages[s.idx].querySelector('[data-filter=name]');
    input?.focus();input?.scrollIntoView({block:'center'});
  };
  state.mark=changed;
  state.show=show;
  if(packet.document)applyShared(packet);
  show();
}
