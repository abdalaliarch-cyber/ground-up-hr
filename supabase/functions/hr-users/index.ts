// Ground Up HR: staff logins.
// Top Management: list, create, reset password, switch on/off, edit, company starting password, reset requests.
// Any signed-in person: change their own username.  Anyone (signed out): "Forgot password" request to HR.
// Deploy it as an Edge Function named "hr-users" (legacy JWT check off: this code checks the caller itself).
import { createClient } from "npm:@supabase/supabase-js@2";

const DOMAIN = "staff.groundupuae.com";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const out = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const USER_RE = /^[a-z0-9._-]{3,32}$/;
const USER_MSG = "Username: 3 to 32 letters, numbers, dots, dashes or underscores, no spaces.";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return out({ error: "Use POST" }, 405);

  const url = Deno.env.get("SUPABASE_URL")!;
  let secret = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!secret) { try { const k = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") || "{}"); secret = k.default || Object.values(k)[0] || ""; } catch { secret = ""; } }
  if (!secret) return out({ error: "Server key missing." }, 500);
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });

  let b: any;
  try { b = await req.json(); } catch { return out({ error: "Bad request" }, 400); }
  const pwOk = (p: string) => p.length >= 6 && p.length <= 72;
  const getDefault = async () => {
    const { data } = await admin.from("gu_settings").select("v").eq("k", "default_password").maybeSingle();
    return (data?.v as string) || "";
  };

  // ---- signed out: "Forgot password" request (always answers ok, so it never reveals who has a login) ----
  if (b.action === "forgot") {
    const who = String(b.username ?? "").trim().toLowerCase().slice(0, 120);
    if (who) {
      const uname = who.includes("@") ? who.split("@")[0] : who;
      const { data: p } = await admin.from("profiles").select("id,name,username,active").eq("username", uname).maybeSingle();
      if (p?.active) {
        await admin.from("docs").upsert({ path: `pwreq/${p.id}`, data: { id: p.id, name: p.name, username: p.username, at: Date.now() } });
      }
    }
    return out({ ok: true });
  }

  // ---- everything else needs a signed-in person ----
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: who } = await admin.auth.getUser(token);
  const caller = who?.user;
  if (!caller) return out({ error: "Please sign in again." }, 401);
  const { data: prof } = await admin.from("profiles").select("is_admin,active,username").eq("id", caller.id).maybeSingle();
  if (!prof?.active) return out({ error: "This login is switched off." }, 403);

  // change my own username
  if (b.action === "rename_self") {
    const username = String(b.username ?? "").trim().toLowerCase();
    if (username === prof.username) return out({ ok: true, username });
    if (!USER_RE.test(username)) return out({ error: USER_MSG }, 400);
    if (!String(caller.email || "").endsWith("@" + DOMAIN)) return out({ error: "You sign in with your email address, so there is no username to change." }, 400);
    const { data: taken } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
    if (taken) return out({ error: "That username is already taken. Try another." }, 400);
    const { error } = await admin.auth.admin.updateUserById(caller.id, { email: `${username}@${DOMAIN}`, email_confirm: true });
    if (error) return out({ error: error.message }, 400);
    await admin.from("profiles").update({ username }).eq("id", caller.id);
    return out({ ok: true, username });
  }

  const { data: rolesDoc } = await admin.from("docs").select("data").eq("path", "cfg/roles").maybeSingle();
  const roles = (rolesDoc?.data as any) || { users: {}, depts: [] };
  const isTop = !!prof.is_admin && ["top", "hr"].includes(roles.users?.[caller.id]?.role);
  if (!isTop) return out({ error: "Only Top Management and HR can manage staff logins." }, 403);

  const name = String(b.name ?? "").trim().slice(0, 80);
  const saveRoles = async (r: any) => { await admin.from("docs").upsert({ path: "cfg/roles", data: r }); };

  try {
    if (b.action === "list") {
      const { data: profs } = await admin.from("profiles").select("*").order("name");
      const { data: au } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
      const last: Record<string, string | null> = {};
      for (const u of au?.users || []) last[u.id] = u.last_sign_in_at ?? null;
      const { data: reqs } = await admin.from("docs").select("data").like("path", "pwreq/%");
      return out({
        users: (profs || []).map((p: any) => ({ ...p, last_sign_in_at: last[p.id] ?? null })),
        requests: (reqs || []).map((r: any) => r.data),
        defaultPassword: await getDefault(),
      });
    }

    if (b.action === "set_default") {
      const v = String(b.password ?? "");
      if (!pwOk(v)) return out({ error: "The starting password must be at least 6 characters." }, 400);
      await admin.from("gu_settings").upsert({ k: "default_password", v });
      return out({ ok: true });
    }

    if (b.action === "create") {
      const username = String(b.username ?? "").trim().toLowerCase();
      if (!USER_RE.test(username)) return out({ error: USER_MSG }, 400);
      if (!name) return out({ error: "Enter the person's name." }, 400);
      const pw = String(b.password ?? "") || await getDefault();
      if (!pwOk(pw)) return out({ error: "Set the company starting password first (at least 6 characters), or type one." }, 400);
      const { data: exists } = await admin.from("profiles").select("id").eq("username", username).maybeSingle();
      if (exists) return out({ error: "That username is already taken." }, 400);
      const { data: cu, error } = await admin.auth.admin.createUser({
        email: `${username}@${DOMAIN}`, password: pw, email_confirm: true, user_metadata: { name },
      });
      if (error || !cu?.user) return out({ error: error?.message || "Could not create the login." }, 400);
      const id = cu.user.id, manager = !!b.manager;
      await admin.from("profiles").insert({ id, username, name, is_admin: manager, active: true, must_change: false });
      await admin.from("docs").upsert({ path: `acks/${id}`, data: { ids: {}, display: name } });
      if (manager) {
        roles.users = roles.users || {};
        roles.users[id] = { name, role: ["top", "hod", "line", "mgr", "hr"].includes(b.role) ? b.role : "", dept: String(b.dept ?? "") };
        await saveRoles(roles);
      }
      return out({ ok: true, id });
    }

    const id = String(b.id ?? "");
    if (!/^[0-9a-f-]{36}$/.test(id)) return out({ error: "Unknown person." }, 400);

    if (b.action === "dismiss") {
      await admin.from("docs").delete().eq("path", `pwreq/${id}`);
      return out({ ok: true });
    }

    if (b.action === "reset") {
      const pw = String(b.password ?? "") || await getDefault();
      if (!pwOk(pw)) return out({ error: "Set the company starting password first (at least 6 characters), or type one." }, 400);
      const { error } = await admin.auth.admin.updateUserById(id, { password: pw });
      if (error) return out({ error: error.message }, 400);
      await admin.from("profiles").update({ must_change: false }).eq("id", id);
      await admin.from("docs").delete().eq("path", `pwreq/${id}`);
      return out({ ok: true });
    }

    if (b.action === "delete") { if (id === caller.id) return out({ error: "You cannot delete your own login." }, 400); const { error } = await admin.auth.admin.deleteUser(id); if (error) return out({ error: error.message }, 400); await admin.from("profiles").delete().eq("id", id); await admin.from("docs").delete().in("path", [`acks/${id}`, `pwreq/${id}`]); if (roles.users?.[id]) { delete roles.users[id]; await saveRoles(roles); } const { data: lw } = await admin.from("docs").select("path,data").like("path", "workers/%").eq("data->>account", id); for (const w of lw || []) { const d = { ...((w.data as any) || {}) }; delete d.account; await admin.from("docs").update({ data: d }).eq("path", w.path); } return out({ ok: true }); } if (b.action === "active") {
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
