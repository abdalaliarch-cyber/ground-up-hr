/* Ground Up HR — "HR desk" on the HR portal's home tab (HR level only).
   Everything HR follows day to day, worked out from the employee records:
   documents expired or due, contracts ending, missing details, birthdays,
   work anniversaries and new joiners, with quick actions. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SOON = 60;
  const day = d => { if (!d) return null; const [y, m, x] = d.split('-').map(Number); const t = new Date(); return Math.round((new Date(y, m - 1, x) - new Date(t.getFullYear(), t.getMonth(), t.getDate())) / 864e5); };
  const fmt = d => { const [y, m, x] = d.split('-').map(Number); return new Date(y, m - 1, x).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); };
  const when = n => n < 0 ? `${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'today' : `in ${n} day${n === 1 ? '' : 's'}`;
  let last = '';

  function rows(list, empty) {
    return `<ul class="lst">${list.length ? list.map(r => `<li><span><button type="button" class="btn g s" data-hw="${esc(r.id)}" style="margin-inline-end:8px">${esc(r.name)}</button><span class="ok">${r.text}</span></span>${r.pill ? `<span class="pill ${r.cls || ''}">${esc(r.pill)}</span>` : ''}</li>`).join('') : `<li><span class="ok">${esc(empty)}</span></li>`}</ul>`;
  }

  function build() {
    const ws = (window.GU?.ws || []).filter(w => w.status !== 'Inactive');
    const exp = (window.guFields || []).flatMap(g => g[1]).filter(f => f[4]);
    const now = new Date(), mo = now.getMonth() + 1;
    const docs = [], contracts = [], missing = [], bdays = [], anniv = [], joiners = [];
    for (const w of ws) {
      const name = w.name || 'Unnamed';
      for (const f of exp) {
        const n = day(w[f[0]]);
        if (n != null && n <= SOON) docs.push({ id: w.id, name, n, text: `${esc(f[1].replace(/ expiry| renewal due/i, ''))} · ${fmt(w[f[0]])} (${when(n)})`, pill: n < 0 ? 'Expired' : 'Due soon', cls: n < 0 ? 'od' : 'soon' });
      }
      const c = day(w.contractEnd);
      if (c != null && c <= SOON) contracts.push({ id: w.id, name, n: c, text: `${esc(w.contract || 'Contract')} ends ${fmt(w.contractEnd)} (${when(c)})`, pill: c < 0 ? 'Ended' : 'Ending', cls: c < 0 ? 'od' : 'soon' });
      const miss = [!w.passNo && 'passport number', !w.idNo && 'Emirates ID number', !w.phone && 'mobile phone', !(w.emName && w.emPhone) && 'emergency contact', !w.photos?.passport && 'passport copy', !w.account && 'login link'].filter(Boolean);
      if (miss.length) missing.push({ id: w.id, name, n: -miss.length, text: 'Missing: ' + esc(miss.join(', ')) });
      if (w.dob && +w.dob.slice(5, 7) === mo) bdays.push({ id: w.id, name, n: +w.dob.slice(8, 10), text: `Birthday ${new Date(2000, mo - 1, +w.dob.slice(8, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}` });
      if (w.start) {
        const yrs = now.getFullYear() - +w.start.slice(0, 4), s = day(w.start);
        if (+w.start.slice(5, 7) === mo && yrs > 0) anniv.push({ id: w.id, name, n: +w.start.slice(8, 10), text: `${yrs} year${yrs > 1 ? 's' : ''} with Ground Up on ${new Date(2000, mo - 1, +w.start.slice(8, 10)).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}` });
        if (s != null && s <= 0 && s >= -30) joiners.push({ id: w.id, name, n: s, text: `Joined ${fmt(w.start)}${w.title || w.trade ? ' · ' + esc(w.title || w.trade) : ''}` });
      }
    }
    const by = a => a.sort((x, y) => x.n - y.n);
    by(docs); by(contracts); by(missing); by(bdays); by(anniv); by(joiners);
    const box = (t, n, body) => `<div class="card"><h2>${esc(t)}${n ? ` <span class="pill ${n ? 'soon' : ''}">${n}</span>` : ''}</h2>${body}</div>`;
    return `<div id="hrdesk">
<div class="card"><h2>HR desk</h2><p class="ok">Everything to follow up, worked out from the employee records. Click a name to open the record.</p>
<div class="act" style="flex-wrap:wrap"><button type="button" class="btn y s" data-hx="add">Add employee</button><button type="button" class="btn s" data-hx="docs">New employee from documents</button><button type="button" class="btn g s" data-hx="vac">Vacancies &amp; careers page</button><button type="button" class="btn g s" data-hx="board">Post a notice</button><button type="button" class="btn g s" data-hx="att">Attendance report</button><button type="button" class="btn g s" data-hx="req">Letters & certificates</button><button type="button" class="btn g s" data-hx="pay">Payroll</button><button type="button" class="btn g s" data-hx="mgmt">Staff logins</button><button type="button" class="btn g s" data-hx="csv">Copy employee list</button></div></div>
${box('Documents expired or due in the next 60 days', docs.length, rows(docs, 'Nothing expired or due soon.'))}
${box('Contracts ending in the next 60 days', contracts.length, rows(contracts, 'No contracts ending soon.'))}
${box('Records with missing details', missing.length, rows(missing, 'Every active employee record is complete.'))}
<div class="ovg" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">
${box('Birthdays this month', bdays.length, rows(bdays, 'No birthdays this month.'))}
${box('Work anniversaries this month', anniv.length, rows(anniv, 'No anniversaries this month.'))}
${box('New joiners (last 30 days)', joiners.length, rows(joiners, 'Nobody joined in the last 30 days.'))}
</div></div>`;
  }

  function render() {
    const ov = $('ov');
    const on = window.GU?.admin && window.GU.role?.() === 'hr';
    let d = $('hrdesk');
    if (!on || !ov) { if (d) d.remove(); last = ''; return; }
    const html = build();
    if (html === last && d) return;
    last = html;
    if (d) d.outerHTML = html; else ov.insertAdjacentHTML('afterbegin', html);
  }

  const go = t => document.querySelector(`#tabs [data-t="${t}"]`)?.click();
  document.addEventListener('click', e => {
    const w = e.target.closest('[data-hw]'), x = e.target.closest('[data-hx]');
    if (w) { go('workers'); setTimeout(() => document.querySelector(`#wk [data-w="${CSS.escape(w.dataset.hw)}"]`)?.click(), 300); return; }
    if (!x) return;
    const k = x.dataset.hx;
    if (k === 'vac') { go('mgmt'); setTimeout(() => $('vaccard')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300); }
    else if (k === 'add' || k === 'docs' || k === 'csv') { go('workers'); setTimeout(() => $({ add: 'wadd', docs: 'dinew', csv: 'wcsv' }[k])?.click(), 300); }
    else go(k);
  });
  addEventListener('gu-scope', () => setTimeout(render, 300));
  setInterval(render, 3000);
})();
