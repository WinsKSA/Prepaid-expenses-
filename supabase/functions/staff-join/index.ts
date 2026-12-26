// Turns a one-time staff code into a signed-in phone. No email, no password.
// Public on purpose: the code is the proof. Codes are 10 random characters, work once and expire.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ORIGINS = ["https://winsksa.github.io"];
const opts = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, opts);

Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") || "";
  const head = { "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin", "Access-Control-Allow-Origin": ORIGINS.includes(origin) ? origin : ORIGINS[0], "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };
  const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: head });
  if (req.method === "OPTIONS") return new Response(null, { headers: head });
  if (req.method !== "POST") return reply(405, { error: "method" });

  let code = "";
  try { code = String((await req.json()).code || "").toUpperCase().replace(/[^A-Z0-9]/g, ""); } catch { /* handled below */ }
  if (!/^[A-Z0-9]{10}$/.test(code)) return reply(400, { error: "code" });
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(code)))).map((b) => b.toString(16).padStart(2, "0")).join("");

  const { data: c, error } = await admin.rpc("staff_code_claim", { p_hash: hash });
  if (error) { console.error("claim", error.message); return reply(500, { error: "server" }); }
  if (!c) return reply(400, { error: "code" });
  try {
    let email = c.email as string | null;
    if (!email) {
      email = `${String(c.empNo).toLowerCase().replace(/[^a-z0-9-]/g, "")}.${crypto.randomUUID().slice(0, 8)}@staff.muqeemdesk.invalid`;
      const made = await admin.auth.admin.createUser({ email, email_confirm: true });
      if (made.error) throw made.error;
    }
    const link = await admin.rpc("staff_link", { p_emp: c.empNo, p_email: email, p_fresh: c.kind === "hr" });
    if (link.error) throw link.error;
    const made = await admin.auth.admin.generateLink({ type: "magiclink", email });
    if (made.error) throw made.error;
    const one = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, opts);
    const { data: s, error: e2 } = await one.auth.verifyOtp({ token_hash: made.data.properties.hashed_token, type: "magiclink" });
    if (e2 || !s.session) throw e2 || new Error("no session");
    return reply(200, { access_token: s.session.access_token, refresh_token: s.session.refresh_token });
  } catch (e) {
    console.error("join", (e as Error).message);
    await admin.rpc("staff_code_release", { p_hash: hash });
    return reply(500, { error: "server" });
  }
});
