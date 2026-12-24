// Ground Up HR: staff logins (create, reset password, switch on/off, edit).
// Only Top Management can call this. Deploy it as an Edge Function named "hr-users".
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMAIN = "staff.groundupuae.com"; // logins are "username@staff.groundupuae.com"; no emails are ever sent
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "Use POST" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  let secret = "";
  try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); secret = k.default || Object.values(k)[0] || ""; } catch { secret = ""; }
  secret = secret || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!secret) return out({ error: "Server key missing." }, 500);
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  // Who is calling?
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await admin.auth.getUser(token);
  const caller = who?.user;
  if (!caller) return out({ error: "Please sign in again." }, 401);
  const { data: prof } = await admin.from("profiles").select("is_admin,active").eq("id", caller.id).maybeSingle();
  const { data: rolesDoc } = await admin.from("docs").select("data").eq("path", "cfg/roles").maybeSingle();
  const roles = (rolesDoc?.data as any) || { users: {}, depts: [] };
  const isTop = !!prof?.is_admin && !!prof?.active && roles.users?.[caller.id]?.role === "top";
  if (!isTop) return out({ error: "Only Top Management can manage staff logins." }, 403);

  let b: any;
  try { b = await req.json(); } catch { return out({ error: "Bad request" }, 400); }
  const name = String(b.name ?? "").trim().slice(0, 80);
  const pw = String(b.password ?? "");
  const pwOk = (p: string) => p.length >= 8 && p.length <= 72;
  const saveRoles = async (r: any) => {
    await admin.from("docs").upsert({ path: "cfg/roles", data: r });
  };

  try {
    if (b.action === "list") {
      const { data: profs } = await admin.from("profiles").select("*").order("name");
      const { data: au } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const last: Record<string, string | null> = {};
      for (const u of au?.users || []) last[u.id] = u.last_sign_in_at ?? null;
      return out({ users: (profs || []).map((p: any) => ({ ...p, last_sign_in_at: last[p.id] ?? null })) });
    }

    if (b.action === "create") {
      const username = String(b.username ?? "").trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,32}$/.test(username))
        return out({ error: "Username: 3 to 32 letters, numbers, dots, dashes or underscores, no spaces." }, 400);
      if (!name) return out({ error: "Enter the person's name." }, 400);
      if (!pwOk(pw)) return out({ error: "Password must be at least 8 characters." }, 400);
      const { data: exists } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
      if (exists) return out({ error: "That username is already taken." }, 400);
      const { data: cu, error } = await admin.auth.admin.createUser({
        email: `${username}@${DOMAIN}`, password: pw, email_confirm: true, user_metadata: { name },
      });
      if (error || !cu?.user) return out({ error: error?.message || "Could not create the login." }, 400);
      const id = cu.user.id, manager = !!b.manager;
      await admin.from("profiles").insert({ id, username, name, is_admin: manager, active: true, must_change: true });
      await admin.from("docs").upsert({ path: `acks/${id}`, data: { ids: {}, display: name } });
      if (manager) {
        roles.users = roles.users || {};
        roles.users[id] = { name, role: ["top", "hod", "line"].includes(b.role) ? b.role : "", dept: String(b.dept ?? "") };
        await saveRoles(roles);
      }
      return out({ ok: true, id });
    }

    const id = String(b.id ?? "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return out({ error: "Unknown person." }, 400);

    if (b.action === "reset") {
      if (!pwOk(pw)) return out({ error: "Password must be at least 8 characters." }, 400);
      const { error } = await admin.auth.admin.updateUserById(id, { password: pw });
      if (error) return out({ error: error.message }, 400);
      await admin.from("profiles").update({ must_change: true }).eq("id", id);
      return out({ ok: true });
    }

    if (b.action === "active") {
      if (id === caller.id && !b.active) return out({ error: "You cannot switch off your own login." }, 400);
      await admin.auth.admin.updateUserById(id, { ban_duration: b.active ? "none" : "876000h" });
      await admin.from("profiles").update({ active: !!b.active }).eq("id", id);
      return out({ ok: true });
    }

    if (b.action === "edit") {
      const patch: Record<string, unknown> = {};
      if (name) patch.name = name;
      if (typeof b.manager === "boolean") {
        if (id === caller.id && !b.manager) return out({ error: "You cannot remove your own manager access." }, 400);
        patch.is_admin = b.manager;
      }
      await admin.from("profiles").update(patch).eq("id", id);
      if (name) {
        // keep the person's read-notice history; only change the display name
        const { data: a } = await admin.from("docs").select("data").eq("path", `acks/${id}`).maybeSingle();
        await admin.from("docs").upsert({ path: `acks/${id}`, data: { ids: {}, ...((a?.data as any) || {}), display: name } });
        if (roles.users?.[id]) { roles.users[id].name = name; await saveRoles(roles); }
      }
      if (typeof b.manager === "boolean") {
        roles.users = roles.users || {};
        if (b.manager) roles.users[id] = { ...(roles.users[id] || { role: "", dept: "" }), name: name || roles.users[id]?.name || "" };
        else delete roles.users[id];
        await saveRoles(roles);
      }
      return out({ ok: true });
    }

    return out({ error: "Unknown action" }, 400);
  } catch (e) {
    return out({ error: String((e as Error)?.message || e) }, 500);
  }
});
