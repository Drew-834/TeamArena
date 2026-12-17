// One calculation path for the leadership editor, teams, departments and profiles.
export function scorebook(people){
  const teams=['Drew','Matt','Mike','Prasanna'].map((name,id)=>({id,name,color:['#dbb75e','#83b9bf','#b498cc','#92b48a'][id]}));
  const amount=n=>n==null?'—':cash(n);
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
  // Match PostgreSQL decimal tie rounding for the displayed score and daily bonus.
  const scoreFmt=x=>x==null?'—':(Math.round((x+1e-10)*10)/10).toFixed(1);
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
      if(p.rank)p.tier=p.rank<=125?'Prismatic':p.rank<=1500?'Gold':p.rank<=5000?'Silver':null;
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
  function gauge(m,x){
    if(m.id==='s')return {mark:m.goal*20,fill:Math.min(100,Math.max(0,x*20))};
    const mark=58,room=100-mark,ratio=Math.max(0,pace(m,x));
    const fill=ratio<=1?ratio*mark:100-room/(1+(ratio-1)*mark/room);
    return {mark,fill};
  }
  return {teams,gauge,get usePace(){return usePace},hasHistory,hasStore,reportedStore,isEstimate,tracked,directValue,perHour,weightOf,volume,weightLabel,displaySize,volumeLabel,salesRanges,rangeFor,showSalesRanges,metrics,byId,core,total,teamRows,applicable,valid,listFor,fmtNum,dollars,cash,pct,fmt,target,rate,pace,achieved,shade,measure,unassigned,squads,activeTeams,scored,scoreText,scoreFmt,selectable,opportunities,recalculate,groupScore,exposure,share,top};
}

// Only display fields cross into Blazor. Never reuse the editor or its private RPC.
export function standings(packet){
  const {people,date,tag,goals}=packet;
  const model=scorebook(people);
  const {squads,scored,metrics,rate,measure,pace,fmt,shade,scoreFmt,target,groupScore,gauge}=model;
  if(goals){
    scored.forEach((m,i)=>{[m.goal,m.weight]=goals[i]});
    model.recalculate();
  }
  function stat(m,x){
    const display=fmt(m,x).replaceAll('&gt;','>').replaceAll('&lt;','<');
    const {fill,mark}=m.weight&&x!=null?gauge(m,x):{fill:0,mark:0};
    return {id:m.id,label:m.name,short:m.short,display,goal:target(m),tone:shade(m,x),fill,mark,
      goalValue:m.goal,attainment:pace(m,x)};
  }
  const groups=[];
  function add(key,name,rows){
    const ids=rows.map(p=>p.index);
    const stats=metrics.filter(m=>!m.role||rows.some(p=>p.dept===m.role&&measure(p,m)!=null))
      .map(m=>stat(m,rate(rows,m)));
    const leaders={};
    for(const m of scored){
      let best=0;
      for(const p of rows)best=Math.max(best,pace(m,measure(p,m))||0);
      if(best>=1)for(const p of rows)if(pace(m,measure(p,m))===best)leaders[p.index]??=m.short;
    }
    groups.push({key,name,ids,leaders,stats,score:scoreFmt(groupScore(rows))});
  }
  const deptNames={C:'Computers',M:'Mobile',A:'Appliances',H:'Home Theater',F:'Front End',W:'Warehouse',G:'General'};
  people.forEach((p,i)=>p.index=i+1);
  for(const team of squads)add('pods/'+team.name.toLowerCase(),team.name,people.filter(p=>p.team===team.id));
  add('departments/store','Store',people);
  for(const [code,title] of Object.entries(deptNames)){
    const key=({F:'front',H:'home-theater'})[code]||title.toLowerCase();
    add('departments/'+key,title,people.filter(p=>p.dept===code));
  }
  return {date,tag,groups,people:people.map(p=>{
    const best=scored.filter(m=>measure(p,m)!=null)
      .sort((a,b)=>pace(b,measure(p,b))-pace(a,measure(p,a)))[0];
    return {id:p.index,name:p.name,rank:p.rank,frame:p.frame??null,sound:p.sound??null,team:squads[p.team].name,
      department:deptNames[p.dept],program:!!p.program,tier:p.tier,score:scoreFmt(p.score),
      best:best?.short,stats:metrics.filter(m=>!m.role||p.dept===m.role)
        .map(m=>stat(m,measure(p,m)))};
  })};
}
