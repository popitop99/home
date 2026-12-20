import { createClient } from "npm:@supabase/supabase-js@2.49.4";
import { dispatch, Problem } from "./domain.mjs";

const url = Deno.env.get("SUPABASE_URL")!;
// Prefer the modern secret API key, retaining compatibility with older projects.
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}");
const roleKey = secretKeys.default || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
if (!roleKey) throw new Error("Missing backend API key");
const supabase = createClient(url, roleKey, { auth: { persistSession: false, autoRefreshToken: false } });
const uidRE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validId = (id: unknown) => typeof id === "string" && uidRE.test(id);
function checked<T>(data: T, error: unknown): T {
  if (error) { console.error("EnCasa storage:", error); throw new Problem("Error de almacenamiento. Inténtalo de nuevo.", 503); }
  return data;
}
const fields = (state: any) => ({
  state, member_accounts: Object.values(state.links), invite_codes: Object.values(state.invites),
  updated_at: new Date().toISOString(),
});
const cols = "id,revision,state";
const repo = {
  async list(uid: string) {
    const { data, error } = await supabase.from("encasa_groups").select(cols).contains("member_accounts", [uid]);
    return checked(data, error) ?? [];
  },
  async get(id: unknown) {
    if (!validId(id)) return null;
    const { data, error } = await supabase.from("encasa_groups").select(cols).eq("id", id).maybeSingle();
    return checked(data, error);
  },
  async findInvite(code: string) {
    const { data, error } = await supabase.from("encasa_groups").select(cols).contains("invite_codes", [code]).maybeSingle();
    return checked(data, error);
  },
  async insert(state: any) {
    const { data, error } = await supabase.from("encasa_groups").insert(fields(state)).select(cols).single();
    return checked(data, error);
  },
  async update(row: any, state: any) {
    const { data, error } = await supabase.from("encasa_groups").update({ ...fields(state),revision:row.revision+1 })
      .eq("id",row.id).eq("revision",row.revision).select(cols).maybeSingle();
    const result = checked(data, error);
    if (!result) throw new Problem("El grupo ha cambiado. Recarga y vuelve a intentarlo.",409);
    return result;
  },
  async remove(row: any) {
    // Deleting the group cascades to its drafts; memberships and history
    // are part of the same state row. Require the exact confirmed revision.
    const { data, error } = await supabase.from("encasa_groups").delete()
      .eq("id",row.id).eq("revision",row.revision).select("id").maybeSingle();
    if (!checked(data, error)) throw new Problem("El grupo ha cambiado. Recarga y vuelve a intentarlo.",409);
  },
  async saveDraft(draft: any) {
    await supabase.from("encasa_drafts").delete().lt("expires_at", new Date().toISOString());
    const { data, error } = await supabase.from("encasa_drafts").insert(draft).select("id").single();
    return checked(data, error)?.id;
  },
  async getDraft(id: unknown) {
    if (!validId(id)) return null;
    const { data, error } = await supabase.from("encasa_drafts").select("*").eq("id",id).gt("expires_at",new Date().toISOString()).maybeSingle();
    return checked(data, error);
  },
};
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const allowed = origin === "https://popitop99.github.io" || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  const headers: Record<string,string> = {
    "Access-Control-Allow-Origin": allowed ? origin : "https://popitop99.github.io",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin", "Content-Type":"application/json; charset=utf-8", "Cache-Control":"no-store",
  };
  if(req.method==="OPTIONS")return new Response(null,{status:204,headers});
  const reply=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers});
  try {
    if(req.method!=="POST")throw new Problem("Método no permitido.",405);
    const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!token)throw new Problem("Inicia sesión.",401);
    // Verify the user's access token with Supabase Auth; never trust an ID from the browser.
    const {data:{user}, error} = await supabase.auth.getUser(token);
    if(error||!user)throw new Problem("Sesión caducada. Vuelve a entrar.",401);
    const raw=await req.text();if(raw.length>1_000_000)throw new Problem("Petición demasiado grande.",413);
    let body;
    try{body=JSON.parse(raw);}catch{throw new Problem("JSON no válido.");}
    if (["preview","approve"].includes(body?.action) && body.planningVersion!==7) {
      throw new Problem("Hay una nueva versión de EnCasa. Recarga con Ctrl + F5 antes de calcular o aprobar.",409);
    }
    const name=typeof user.user_metadata?.name==="string"?user.user_metadata.name.trim().slice(0,60):"";
    return reply(await dispatch(repo,{id:user.id,name:name||user.email?.split("@")[0]?.slice(0,60)||"Persona"},body));
  }catch(e){if(e instanceof Problem)return reply({error:e.message},e.status);console.error("EnCasa:",e);return reply({error:"Error inesperado. Inténtalo de nuevo."},500);}
});
