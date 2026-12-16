import postgres from "npm:postgres@3.4.7";

const db = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare: false, max: 1, idle_timeout: 10 });
const authUrl = Deno.env.get("SUPABASE_URL")! + "/auth/v1";
const allowed = new Set(["https://drew-834.github.io", "http://localhost:3000", "https://nice-dune-02544d51e.7.azurestaticapps.net"]);
const staffDomain = "@staff.teamarena.invalid";
const validName = /^[a-z0-9][a-z0-9_-]{2,31}$/;
class Failure extends Error {
  constructor(public status: number) { super("Request denied"); }
}
const requireValue = (ok: boolean, status=400) => { if (!ok) throw new Failure(status); };

async function verifiedUser(req: Request) {
  const bearer=req.headers.get("authorization") || "";
  requireValue(/^Bearer [^ ]+$/i.test(bearer),401);
  const response=await fetch(authUrl+"/user", {headers:{
    authorization:bearer, apikey:Deno.env.get("SUPABASE_ANON_KEY")!
  }});
  requireValue(response.ok,401);
  const user=await response.json();
  requireValue(Boolean(user.id && user.email_confirmed_at),403);
  return user.id as string;
}

Deno.serve(async (req)=>{
  const origin=req.headers.get("origin") || "";
  const headers={
    "Access-Control-Allow-Origin": allowed.has(origin)?origin:"null",
    "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods":"POST, OPTIONS", "Vary":"Origin", "Cache-Control":"no-store"
  };
  const respond=(data:unknown,status=200)=>Response.json(data,{headers,status});
  if(origin && !allowed.has(origin)) return respond({error:"Origin denied"},403);
  if(req.method==="OPTIONS") return new Response(null,{headers,status:204});
  if(req.method!=="POST") return respond({},405);
  try {
    const body = await req.json();
    const name = String(body.name||"").toLowerCase().trim();
    const action=body.action;
    if(action==="activate"){
      // Only an unexpired owner-issued code can authorize the creation of a staff identity.
      const code=String(body.code||"").trim().toLowerCase();
      requireValue(validName.test(name) && /^[0-9a-f]{32}$/.test(code));
      requireValue(typeof body.password==="string" && body.password.length>=12 && body.password.length<=128);
      // Do not hold a database connection across the Auth request. The
      // auth.users trigger checks and consumes the invite in the insert transaction.
      const [invite]=await db.begin(async tx=>tx`select encode(c.code_hash,'hex') as marker
        from teamarena.setup_codes c where username=${name}
        and code_hash=sha256(convert_to(${code}::text,'UTF8')) and expires_at>now()
        and exists(select 1 from teamarena.access_list a where a.user_id=c.issued_by and a.access_level='owner')`);
      requireValue(Boolean(invite),400);
      const key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const response=await fetch(authUrl+"/admin/users",{
        method:"POST",
        headers:{apikey:key,authorization:"Bearer "+key,"Content-Type":"application/json"},
        body:JSON.stringify({email:name+staffDomain,password:body.password,email_confirm:true,
          app_metadata:{teamarena_activation:invite.marker}})
      });
      requireValue(response.ok,409);
      const created=await response.json();
      requireValue(Boolean(created.id),502);
      const [active]=await db.begin(async tx=>tx`select 1 from teamarena.access_list
        where user_id=${created.id} and access_level in ('advisor','admin')`);
      requireValue(Boolean(active),409);
      return respond({ok:true});
    }
    const uid=await verifiedUser(req);
    const result=await db.begin(async tx=>{
      const [owner]=await tx`select user_id from teamarena.access_list where user_id=${uid} and access_level='owner' for share`;
      requireValue(Boolean(owner),403);
      if(action==="list"){
        return await tx`select a.user_id::text as id, replace(u.email,${staffDomain},'') as name,
          a.access_level as role, u.last_sign_in_at as "lastLogin", null::timestamptz as expires
          from teamarena.access_list a join auth.users u on u.id=a.user_id
          union all select null, username, access_level, null, expires_at from teamarena.setup_codes where expires_at>now()
          order by name`;
      }
      if(action==="role"){
        requireValue(["advisor","admin","blocked"].includes(body.role) && typeof body.id==="string");
        const rows=await tx`update teamarena.access_list set access_level=${body.role} where user_id=${body.id}
          and access_level<>'owner' and user_id<>${uid} returning user_id`;
        requireValue(rows.length===1,409);
        return {ok:true};
      }
      requireValue(validName.test(name));
      if(action==="revoke"){
        await tx`delete from teamarena.setup_codes where username=${name} and issued_by=${uid}`;
        return {ok:true};
      }
      requireValue(action==="invite" && ["admin","advisor"].includes(body.role));
      const existing=await tx`select 1 from auth.users where lower(email)=${name+staffDomain}`;
      requireValue(!existing.length,409);
      const code=crypto.randomUUID().replaceAll("-","");
      await tx`insert into teamarena.setup_codes(username,code_hash,access_level,issued_by,expires_at)
        values (${name},sha256(convert_to(${code}::text,'UTF8')),${body.role},${uid},now()+interval '24 hours')
        on conflict (username) do update set code_hash=excluded.code_hash,access_level=excluded.access_level,
        issued_by=excluded.issued_by,expires_at=excluded.expires_at`;
      return {code};
    });
    return respond(result);
  } catch(e) {
    return respond({error:"Unable to complete access request"},e instanceof Failure ? e.status : 500);
  }
});
