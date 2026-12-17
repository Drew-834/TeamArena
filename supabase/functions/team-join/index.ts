import postgres from "npm:postgres@3.4.7";

// Self-registration uses the store link as the admission credential. It creates
// only a password identity, never an access_list entry or champion assignment.
const db = postgres(Deno.env.get("SUPABASE_DB_URL")!, { prepare:false, max:1, idle_timeout:10 });
const origins = new Set(["https://drew-834.github.io","https://nice-dune-02544d51e.7.azurestaticapps.net","http://localhost:3000"]);
const domain = "@staff.teamarena.invalid";

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const headers = {
    "Access-Control-Allow-Origin": origins.has(origin) ? origin : "null",
    "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods":"POST, OPTIONS", "Vary":"Origin", "Cache-Control":"no-store"
  };
  const reply = (status:number) => Response.json({ok:status===200},{status,headers});
  if (origin && !origins.has(origin)) return reply(403);
  if (req.method==="OPTIONS") return new Response(null,{headers,status:204});
  if (req.method!=="POST" || Number(req.headers.get("content-length"))>4096) return reply(400);
  try {
    const {name, password, key} = await req.json();
    const user = typeof name==="string" ? name.trim().toLowerCase() : "";
    if (!/^[a-z0-9][a-z0-9_-]{2,31}$/.test(user) ||
        typeof password!=="string" || password.length<12 || password.length>128 ||
        typeof key!=="string" || !/^[0-9a-f-]{36}$/.test(key)) return reply(400);

    // Rotate invalidates the previous link and closes unfinished searches.
    const [gate] = await db`update teamarena.signup_gate
       set registrations=case when window_start<now()-interval '1 hour' then 1 else registrations+1 end,
           window_start=case when window_start<now()-interval '1 hour' then now() else window_start end
       where secret::text=${key} and (registrations<180 or window_start<now()-interval '1 hour')
       returning generation`;
    if (!gate) return reply(403);
    const [reserved] = await db`select 1 from teamarena.setup_codes where username=${user} and expires_at>now()`;
    if (reserved) return reply(409);

    const service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const response = await fetch(Deno.env.get("SUPABASE_URL")! + "/auth/v1/admin/users", {
      method:"POST", headers:{apikey:service,authorization:"Bearer "+service,"Content-Type":"application/json"},
      body:JSON.stringify({email:user+domain,password,email_confirm:true,app_metadata:{teamarena_join:gate.generation}})
    });
    await response.body?.cancel();
    return reply(response.ok ? 200 : response.status>=500 ? 503 : 409);
  } catch { return reply(400); }
});
