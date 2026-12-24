/* Ground Up HR — "Staff logins" card in the Management tab (Top Management only):
   company starting password, create logins, reset passwords, switch logins on/off, and "Forgot password" requests. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LV = [['', 'Employee (no manager access)'], ['line', 'Line manager'], ['hod', 'Head of Department'], ['mgr', 'Manager (all employees)'], ['hr', 'HR'], ['top', 'Top Management']];
  let users = [], requests = [], defPw = '', busy = false;

  const call = async body => {
    const { data, error } = await window.GU_SB.functions.invoke('hr-users', { body });
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const fmt = s => s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
  const msg = t => { const m = $('slmsg'); if (m) m.textContent = t; };

  function card() {
    let c = $('slcard');
    if (c) return c;
    const host = $('mgmt'); if (!host) return null;
    c = document.createElement('div'); c.className = 'card'; c.id = 'slcard';
    c.innerHTML = `<h2>Staff logins</h2>
<div id="slreq"></div>
<h3 style="margin:14px 0 6px">Company starting password</h3>
<p class="ok">Every new login, and every password reset, uses this password unless you type a different one. Each person must choose their own password the first time they sign in, and can change their username too.</p>
<form id="sldf" class="act" style="gap:8px;flex-wrap:wrap;align-items:center"><input name="dp" minlength="6" maxlength="72" required placeholder="At least 6 characters" autocomplete="off" style="flex:1;min-width:180px"><button class="btn y">Save starting password</button></form>
<h3 style="margin:18px 0 6px">New login</h3>
<p class="ok">Then link the login in the employee record (Job details, Notice board account).</p>
<form id="slf" class="g2" style="gap:10px;align-items:end">
<label>Full name<input name="name" required maxlength="80" placeholder="e.g. Sami Haddad"></label>
<label>Username<input name="username" required maxlength="32" pattern="[A-Za-z0-9._\\-]{3,32}" placeholder="e.g. sami.haddad or GU-014" autocapitalize="none" spellcheck="false"></label>
<label>Starting password<input name="password" minlength="6" maxlength="72" placeholder="Company starting password" autocomplete="off"></label>
<label>Access<select name="role">${LV.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
<label id="sldw" hidden>Department<select name="dept"></select></label>
<div><button class="btn y">Create login</button></div></form>
<p class="ok" id="slmsg" role="status" style="min-height:1.2em"></p>
<div id="sll"><p class="ok">Loading…</p></div>`;
    host.prepend(c);
    return c;
  }
  function depts() { return (window.GU?.roles?.depts || []); }
  function renderReq() {
    const r = $('slreq'); if (r) r.innerHTML = !requests.length ? '' : `<div class="card" style="margin:8px 0;border:1px solid rgba(255,149,0,.5)"><h3 style="margin:0 0 6px">Forgot password requests</h3>
<table class="stack"><tbody>${requests.map(q => `<tr><td>${esc(q.name)} <span class="ok" translate="no">(${esc(q.username)})</span></td><td>${fmt(q.at)}</td><td><span class="act" style="flex-wrap:wrap"><button type="button" class="btn y s" data-slq="${esc(q.id)}">Reset to starting password</button><button type="button" class="btn g s" data-sld="${esc(q.id)}">Dismiss</button></span></td></tr>`).join('')}</tbody></table>
<p class="ok">After the reset, tell the person to sign in with their username and the company starting password. They will then choose a new one.</p></div>`;
    banner();
  }
  function banner() {
    let b = $('slban'); const tabs = $('tabs');
    if (!requests.length || !window.GU?.top?.()) { if (b) b.remove(); return; }
    if (!b && tabs) { b = document.createElement('div'); b.id = 'slban'; b.className = 'card'; b.style.cssText = 'padding:10px 14px;margin:8px 0;border:1px solid rgba(255,149,0,.5)'; tabs.parentNode.insertBefore(b, tabs); }
    if (b) b.innerHTML = `<b>${requests.length}</b> ${requests.length === 1 ? 'person asked' : 'people asked'} for a password reset. <button type="button" class="btn g s" id="slgo">Open Staff logins</button>`;
  }
  function render() {
    const d = $('slf')?.querySelector('[name=dept]');
    if (d) d.innerHTML = '<option value="">None</option>' + depts().map(x => `<option>${esc(x)}</option>`).join('');
    const dp = $('sldf')?.querySelector('[name=dp]'); if (dp && !dp.matches(':focus')) dp.value = defPw;
    renderReq();
    const l = $('sll'); if (!l) return;
    if (!users.length) { l.innerHTML = '<p class="ok">No logins yet.</p>'; return; }
    const roles = window.GU?.roles?.users || {};
    const lvl = u => u.is_admin ? (LV.find(x => x[0] === (roles[u.id]?.role || ''))?.[1] || 'Manager') : 'Employee';
    l.innerHTML = `<table class="stack"><thead><tr><th>Name</th><th>Username</th><th>Access</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>${users.map(u => `<tr>
<td>${esc(u.name)}</td><td translate="no">${esc(u.username)}</td><td>${esc(lvl(u))}</td><td>${fmt(u.last_sign_in_at)}</td>
<td><span class="pill ${u.active ? 'gr' : 'od'}">${u.active ? 'Active' : 'Switched off'}</span>${u.must_change && u.active ? ' <span class="pill soon">Password not set yet</span>' : ''}</td>
<td><span class="act" style="flex-wrap:wrap"><button type="button" class="btn g s" data-slr="${u.id}">Reset password</button><button type="button" class="btn g s" data-sla="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Switch off' : 'Switch on'}</button>${u.id === window.GU?.me ? '' : `<button type="button" class="btn g s" data-slx="${u.id}" style="color:var(--r)">Delete</button>`}</span></td></tr>`).join('')}</tbody></table>
<p class="ok">Change a manager's level (Line manager, Head of Department, Manager (all employees), HR, Top Management) in Management levels below.</p>`;
  }
  async function load() {
    try { const r = await call({ action: 'list' }); users = r.users || []; requests = r.requests || []; defPw = r.defaultPassword || ''; render(); }
    catch (e) { const l = $('sll'); if (l) l.innerHTML = `<p class="ok">Could not load logins: ${esc(e.message)}</p>`; }
  }
  const resetTo = async (u, custom) => {
    if (!custom && !defPw) { msg('Save the company starting password first.'); $('sldf')?.querySelector('[name=dp]')?.focus(); return false; }
    await call({ action: 'reset', id: u.id, password: custom || '' });
    msg(`Password reset for ${u.name}. They sign in with username ${u.username} and ${custom ? 'the password you typed' : 'the company starting password'}, then choose a new one.`);
    return true;
  };

  document.addEventListener('change', e => { if (e.target.closest('#slf') && e.target.name === 'role') $('sldw').hidden = !e.target.value || e.target.value === 'top' || e.target.value === 'hr'; });
  document.addEventListener('click', async e => {
    if (e.target.id === 'slgo') { document.querySelector('#tabs [data-t="mgmt"]')?.click();setTimeout(() => $('slcard')?.scrollIntoView({ behavior: 'smooth' }), 200); return; }
    const r = e.target.closest('[data-slr]'), a = e.target.closest('[data-sla]'), q = e.target.closest('[data-slq]'), dz = e.target.closest('[data-sld]'), x = e.target.closest('[data-slx]');
    if (!(r || a || q || dz || x) || busy) return;
    const id = (r || a || q || dz || x).dataset[r ? 'slr' : a ? 'sla' : q ? 'slq' : dz ? 'sld' : 'slx'];
    const u = users.find(x => x.id === id) || requests.find(x => x.id === id); if (!u) return;
    busy = true;
    try {
      if (x) { if (confirm(`Delete the login "${u.username}" (${u.name})?\n\nThis cannot be undone. Nobody can sign in with it again. Employee records and past requests stay.`)) { await call({ action: 'delete', id: u.id }); msg(`Login ${u.username} deleted.`); } }
      else if (q) { if (confirm(`Reset ${u.name}'s password to the company starting password?`)) await resetTo(u); }
      else if (dz) { await call({ action: 'dismiss', id: u.id }); msg(`Request from ${u.name} dismissed.`); }
      else if (r) {
        const pw = prompt(`Reset ${u.name}'s password.\nLeave empty to use the company starting password, or type a different one (at least 6 characters).`, '');
        if (pw !== null) await resetTo(u, pw.trim());
      } else {
        const on = a.dataset.on === '1';
        if (on || confirm(`Switch off the login for ${u.name}? They will not be able to sign in until you switch it on again.`)) { await call({ action: 'active', id: u.id, active: on }); msg(on ? `${u.name} can sign in again.` : `${u.name} can no longer sign in.`); }
      }
      await load();
    } catch (err) { msg(err.message); }
    busy = false;
  });
  document.addEventListener('submit', async e => {
    if (e.target.id === 'sldf') {
      e.preventDefault(); if (busy) return; busy = true;
      try { await call({ action: 'set_default', password: e.target.dp.value }); defPw = e.target.dp.value; msg('Company starting password saved.'); } catch (err) { msg(err.message); }
      busy = false; return;
    }
    if (e.target.id !== 'slf') return; e.preventDefault(); if (busy) return;
    const f = Object.fromEntries(new FormData(e.target));
    if (!f.password && !defPw) { msg('Save the company starting password first, or type a starting password for this person.'); return; }
    busy = true; msg('Creating…');
    try {
      const un = f.username.trim().toLowerCase();
      await call({ action: 'create', name: f.name.trim(), username: un, password: f.password || '', manager: !!f.role, role: f.role, dept: f.role === 'top' || f.role === 'hr' ? '' : (f.dept || '') });
      msg(`Login created. ${f.name.trim()} signs in with username ${un} and ${f.password ? 'the password you typed' : 'the company starting password'}. Then link it in their employee record.`);
      e.target.reset(); $('sldw').hidden = true; await load();
    } catch (err) { msg(err.message); }
    busy = false;
  });

  let shown = false, watching = false;
  const watch = async () => {
    if (watching) return; watching = true;
    try {
      const db = await window.claude.use('db');
      db.collection('pwreq').onSnapshot(s => { requests = s.docs.map(d => d.data()); renderReq(); }, () => {});
    } catch {}
  };
  const check = () => {
    const top = window.GU?.top?.();
    const c = $('slcard');
    if (!top) { if (c) c.hidden = true; banner(); return; }
    card(); $('slcard').hidden = false; render(); watch();
    if (!shown) { shown = true; load(); }
  };
  addEventListener('gu-scope', check);
  window.GU_SHIM?.ready.then(() => { setTimeout(check, 1200); setTimeout(check, 4000); });
})();
