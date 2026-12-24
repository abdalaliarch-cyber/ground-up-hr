/* Ground Up HR — "Staff logins" card in the Management tab (Top Management only). */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LV = [['', 'Employee (no manager access)'], ['line', 'Line manager'], ['hod', 'Head of Department'], ['top', 'Top Management']];
  let users = [], busy = false;

  const call = async body => {
    const { data, error } = await window.GU_SB.functions.invoke('hr-users', { body });
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  const genPw = () => { const w = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ23456789'; return Array.from(crypto.getRandomValues(new Uint8Array(10)), b => w[b % w.length]).join(''); };
  const fmt = s => s ? new Date(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : 'Never';
  const msg = t => { const m = $('slmsg'); if (m) m.textContent = t; };

  function card() {
    let c = $('slcard');
    if (c) return c;
    const host = $('mgmt'); if (!host) return null;
    c = document.createElement('div'); c.className = 'card'; c.id = 'slcard';
    c.innerHTML = `<h2>Staff logins</h2><p class="ok">Create a username and password for each employee and manager. They change the password the first time they sign in. Then link the login in the employee record (Job details, Notice board account).</p>
<form id="slf" class="g2" style="gap:10px;align-items:end">
<label>Full name<input name="name" required maxlength="80" placeholder="e.g. Sami Haddad"></label>
<label>Username<input name="username" required maxlength="32" pattern="[A-Za-z0-9._\\-]{3,32}" placeholder="e.g. sami.haddad or GU-014" autocapitalize="none" spellcheck="false"></label>
<label>Starting password<span class="act" style="gap:6px"><input name="password" required minlength="8" maxlength="72" style="flex:1"><button type="button" class="btn g s" id="slgen">New</button></span></label>
<label>Access<select name="role">${LV.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
<label id="sldw" hidden>Department<select name="dept"></select></label>
<div><button class="btn y">Create login</button></div></form>
<p class="ok" id="slmsg" role="status" style="min-height:1.2em"></p>
<div id="sll"><p class="ok">Loading…</p></div>`;
    host.prepend(c);
    c.querySelector('[name=password]').value = genPw();
    return c;
  }
  function depts() { return (window.GU?.roles?.depts || []); }
  function render() {
    const l = $('sll'); if (!l) return;
    const d = $('slf')?.querySelector('[name=dept]');
    if (d) d.innerHTML = '<option value="">None</option>' + depts().map(x => `<option>${esc(x)}</option>`).join('');
    if (!users.length) { l.innerHTML = '<p class="ok">No logins yet.</p>'; return; }
    const roles = window.GU?.roles?.users || {};
    const lvl = u => u.is_admin ? (LV.find(x => x[0] === (roles[u.id]?.role || ''))?.[1] || 'Manager') : 'Employee';
    l.innerHTML = `<table class="stack"><thead><tr><th>Name</th><th>Username</th><th>Access</th><th>Last sign-in</th><th>Status</th><th></th></tr></thead><tbody>${users.map(u => `<tr>
<td>${esc(u.name)}</td><td translate="no">${esc(u.username)}</td><td>${esc(lvl(u))}</td><td>${fmt(u.last_sign_in_at)}</td>
<td><span class="pill ${u.active ? 'gr' : 'od'}">${u.active ? 'Active' : 'Switched off'}</span>${u.must_change && u.active ? ' <span class="pill soon">Password not set yet</span>' : ''}</td>
<td><span class="act" style="flex-wrap:wrap"><button type="button" class="btn g s" data-slr="${u.id}">Reset password</button><button type="button" class="btn g s" data-sla="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Switch off' : 'Switch on'}</button></span></td></tr>`).join('')}</tbody></table>
<p class="ok">Change a manager's level (Line manager, Head of Department, Top Management) in Management levels above.</p>`;
  }
  async function load() { try { users = (await call({ action: 'list' })).users || []; render(); } catch (e) { const l = $('sll'); if (l) l.innerHTML = `<p class="ok">Could not load logins: ${esc(e.message)}</p>`; } }

  document.addEventListener('change', e => { if (e.target.closest('#slf') && e.target.name === 'role') $('sldw').hidden = !e.target.value || e.target.value === 'top'; });
  document.addEventListener('click', async e => {
    if (e.target.id === 'slgen') { $('slf').querySelector('[name=password]').value = genPw(); return; }
    const r = e.target.closest('[data-slr]'), a = e.target.closest('[data-sla]');
    if ((r || a) && !busy) {
      const u = users.find(x => x.id === (r || a).dataset[r ? 'slr' : 'sla']); if (!u) return;
      busy = true;
      try {
        if (r) {
          const pw = prompt(`New password for ${u.name} (at least 8 characters). They will choose their own when they next sign in.`, genPw());
          if (pw) { await call({ action: 'reset', id: u.id, password: pw }); msg(`Password reset for ${u.name}. Give them: username ${u.username}, password ${pw}`); }
        } else {
          const on = a.dataset.on === '1';
          if (on || confirm(`Switch off the login for ${u.name}? They will not be able to sign in until you switch it on again.`)) { await call({ action: 'active', id: u.id, active: on }); msg(on ? `${u.name} can sign in again.` : `${u.name} can no longer sign in.`); }
        }
        await load();
      } catch (err) { msg(err.message); }
      busy = false;
    }
  });
  document.addEventListener('submit', async e => {
    if (e.target.id !== 'slf') return; e.preventDefault(); if (busy) return; busy = true;
    const f = Object.fromEntries(new FormData(e.target)); msg('Creating…');
    try {
      await call({ action: 'create', name: f.name.trim(), username: f.username.trim().toLowerCase(), password: f.password, manager: !!f.role, role: f.role, dept: f.role === 'top' ? '' : (f.dept || '') });
      msg(`Login created. Give ${f.name.trim()}: username ${f.username.trim().toLowerCase()}, password ${f.password}. Then link it in their employee record.`);
      e.target.reset(); e.target.querySelector('[name=password]').value = genPw(); $('sldw').hidden = true; await load();
    } catch (err) { msg(err.message); }
    busy = false;
  });

  let shown = false;
  const check = () => {
    const top = window.GU?.top?.();
    const c = $('slcard');
    if (!top) { if (c) c.hidden = true; return; }
    card(); $('slcard').hidden = false; render();
    if (!shown) { shown = true; load(); }
  };
  addEventListener('gu-scope', check);
  window.GU_SHIM?.ready.then(() => { setTimeout(check, 1200); setTimeout(check, 4000); });
})();
