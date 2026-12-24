/* Ground Up HR: vacancies for the public careers page (Top Management and HR) */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const URL_ = new URL('careers.html', location.href.replace(/[?#].*$/, '')).href;
  const TYPES = ['Full-time', 'Contract', 'Temporary', 'Part-time'];
  let list = null, editing = null, sub = false;
  function card() {
    let c = $('vaccard'); const host = $('mgmt'); if (!host) return null;
    if (!c) { c = document.createElement('div'); c.className = 'card'; c.id = 'vaccard'; host.prepend(c); }
    return c;
  }
  function render() {
    const c = card(); if (!c) return;
    const ok = window.GU?.admin && GU.top?.(); c.hidden = !ok; if (!ok) return;
    if (!sub && GU.db) { sub = true; GU.db.doc('pub/jobs').onSnapshot(s => { list = (s.exists && s.data()?.list) || []; render(); }, () => {}); }
    if (c.contains(document.activeElement) && c.querySelector('#vf')) return;
    const L = list || [], D = [...(GU.roles?.depts || []), 'Management'], e = editing ? L.find(j => j.id === editing) || {} : null;
    c.innerHTML = `<h2>Careers page &amp; vacancies</h2>
<p class="ok" style="margin:0 0 10px">Anyone can apply on the public careers page, with no login. Applications arrive in <b>Approvals</b> under Registrations &amp; job applications.</p>
<div class="act" style="flex-wrap:wrap;margin-bottom:14px"><input readonly value="${esc(URL_)}" aria-label="Careers page link" style="flex:1 1 260px" onclick="this.select()"><button type="button" class="btn g s" id="vcopy">Copy link</button><a class="btn g s" href="${esc(URL_)}" target="_blank" rel="noopener">Open</a></div>
<ul class="lst">${list === null ? '<li><span class="ok">Loading…</span></li>' : L.length ? L.map(j => `<li><span><b>${esc(j.title)}</b> <span class="ok">${esc([j.dept, j.location, j.type].filter(Boolean).join(' · '))}</span> <span class="pill ${j.open === false ? 'ok' : 'gr'}">${j.open === false ? 'Closed' : 'Open'}</span></span><span class="act"><button type="button" class="btn g s" data-vt="${esc(j.id)}">${j.open === false ? 'Reopen' : 'Close'}</button><button type="button" class="btn g s" data-ve="${esc(j.id)}">Edit</button><button type="button" class="btn g s" data-vd="${esc(j.id)}">Delete</button></span></li>`).join('') : '<li><span class="ok">No vacancies yet. People can still send a general application.</span></li>'}</ul>
${e ? `<form id="vf" style="margin-top:14px"><h3 style="margin:0 0 8px">${editing === 'new' ? 'New vacancy' : 'Edit vacancy'}</h3><div class="g2" style="gap:10px 14px">
<label>Job title *<input name="title" required maxlength="80" value="${esc(e.title)}"></label>
<label>Department<select name="dept"><option value="">–</option>${D.map(d => `<option ${d === e.dept ? 'selected' : ''}>${esc(d)}</option>`).join('')}</select></label>
<label>Location / site<input name="location" maxlength="60" value="${esc(e.location)}"></label>
<label>Type<select name="type">${TYPES.map(x => `<option ${x === (e.type || 'Full-time') ? 'selected' : ''}>${x}</option>`).join('')}</select></label></div>
<label style="margin-top:10px">Description (optional)<textarea name="desc" maxlength="1500" style="min-height:90px">${esc(e.desc)}</textarea></label>
<div class="act" style="margin-top:10px"><button class="btn s">Save</button><button type="button" class="btn g s" id="vcancel">Cancel</button></div></form>`
      : `<p style="margin:12px 0 0"><button type="button" class="btn s" id="vnew">Add vacancy</button></p>`}
<p class="ok" id="vmsg" role="status" style="margin:8px 0 0"></p>`;
  }
  const save = async L => { try { await GU.db.doc('pub/jobs').set({ list: L }); } catch { const m = $('vmsg'); if (m) m.textContent = 'Could not save.'; } };
  document.addEventListener('click', async ev => {
    const c = $('vaccard'); if (!c || !c.contains(ev.target)) return;
    const L = [...(list || [])], id = x => ev.target.closest(x);
    if (ev.target.id === 'vcopy') { try { await navigator.clipboard.writeText(URL_); ev.target.textContent = 'Copied'; } catch { c.querySelector('input[readonly]').select(); } return; }
    if (ev.target.id === 'vnew') { editing = 'new'; render(); c.querySelector('[name=title]')?.focus(); return; }
    if (ev.target.id === 'vcancel') { editing = null; render(); return; }
    let b;
    if ((b = id('[data-ve]'))) { editing = b.dataset.ve; render(); return; }
    if ((b = id('[data-vt]'))) { const j = L.find(x => x.id === b.dataset.vt); if (j) { j.open = j.open === false; await save(L); } return; }
    if ((b = id('[data-vd]'))) { if (!b.dataset.sure) { b.dataset.sure = 1; b.textContent = 'Tap again to delete'; return; } await save(L.filter(x => x.id !== b.dataset.vd)); }
  });
  document.addEventListener('submit', async ev => {
    if (ev.target.id !== 'vf') return; ev.preventDefault();
    const f = new FormData(ev.target), o = {}; for (const k of ['title', 'dept', 'location', 'type', 'desc']) o[k] = String(f.get(k) || '').trim();
    if (!o.title) return;
    const L = [...(list || [])];
    if (editing === 'new') L.unshift({ id: Date.now().toString(36), open: true, ...o });
    else { const i = L.findIndex(x => x.id === editing); if (i >= 0) L[i] = { ...L[i], ...o }; }
    editing = null; document.activeElement?.blur(); await save(L); render();
  });
  addEventListener('gu-scope', () => setTimeout(render, 200));
  setInterval(render, 4000);
})();
