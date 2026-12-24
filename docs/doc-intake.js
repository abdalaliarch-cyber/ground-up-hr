/* Ground Up HR — "New employee from documents" (Employees tab, Management only).
   Management uploads the passport, Emirates ID and other papers. The page reads the
   machine-readable lines (MRZ) of the passport and the back of the Emirates ID in the
   browser (Tesseract.js, nothing is sent to an outside AI), fills in the details for a
   quick check, then creates the employee with every file attached. If the passport or
   ID number already belongs to an employee, the documents are added to that record. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const TESS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
  const SLOTS = [
    ['passport', 'Passport (photo page)', 1],
    ['id', 'Emirates ID (front)', 0],
    ['idback', 'Emirates ID (back)', 1],
    ['visa', 'Visa / work permit', 0],
    ['labour', 'Labour card', 0],
    ['licence', 'Driving licence', 0],
    ['insurance', 'Insurance', 0],
    ['medical', 'Medical fitness', 0],
    ['other', 'Other document', 0]
  ];
  const FIELDS = [
    ['name', 'Full name', 'text', 1], ['nationality', 'Nationality'], ['dob', 'Date of birth', 'date'],
    ['passNo', 'Passport number'], ['passExp', 'Passport expiry', 'date'],
    ['idNo', 'National ID number'], ['idExp', 'ID expiry', 'date'],
    ['visaNo', 'Visa / work permit number'], ['visaExp', 'Visa / permit expiry', 'date'],
    ['title', 'Job title'], ['phone', 'Mobile phone', 'tel'], ['start', 'Start date', 'date']
  ];
  const NAT = { IND: 'Indian', PAK: 'Pakistani', BGD: 'Bangladeshi', NPL: 'Nepalese', LKA: 'Sri Lankan', PHL: 'Filipino', EGY: 'Egyptian', SYR: 'Syrian', JOR: 'Jordanian', LBN: 'Lebanese', ARE: 'Emirati', SDN: 'Sudanese', CHN: 'Chinese', AFG: 'Afghan', IRN: 'Iranian', IRQ: 'Iraqi', YEM: 'Yemeni', PSE: 'Palestinian', SAU: 'Saudi', OMN: 'Omani', KWT: 'Kuwaiti', QAT: 'Qatari', BHR: 'Bahraini', TUR: 'Turkish', MAR: 'Moroccan', TUN: 'Tunisian', DZA: 'Algerian', NGA: 'Nigerian', KEN: 'Kenyan', UGA: 'Ugandan', GHA: 'Ghanaian', ETH: 'Ethiopian', CMR: 'Cameroonian', ZAF: 'South African', IDN: 'Indonesian', MMR: 'Myanmar', VNM: 'Vietnamese', THA: 'Thai', GBR: 'British', USA: 'American', CAN: 'Canadian', AUS: 'Australian', FRA: 'French', DEU: 'German', ITA: 'Italian', ESP: 'Spanish', RUS: 'Russian', UKR: 'Ukrainian', ROU: 'Romanian', BGR: 'Bulgarian', SRB: 'Serbian', UZB: 'Uzbek', KAZ: 'Kazakh', TJK: 'Tajik', KGZ: 'Kyrgyz', BTN: 'Bhutanese', MDV: 'Maldivian', ERI: 'Eritrean', SOM: 'Somali', TZA: 'Tanzanian', RWA: 'Rwandan', ZWE: 'Zimbabwean', LBY: 'Libyan' };
  let files = {}, found = {}, match = null, busy = false, tess = null;

  /* ---------- MRZ reading ---------- */
  const val = c => c === '<' ? 0 : c >= '0' && c <= '9' ? +c : c.charCodeAt(0) - 55;
  const chk = s => String([...s].reduce((a, c, i) => a + val(c) * [7, 3, 1][i % 3], 0) % 10);
  const toD = s => s.replace(/[OQDU]/g, '0').replace(/[IL]/g, '1').replace(/Z/g, '2').replace(/S/g, '5').replace(/B/g, '8').replace(/G/g, '6').replace(/T/g, '7');
  const toL = s => s.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B').replace(/2/g, 'Z');
  const fit = (s, n) => (s + '<'.repeat(n)).slice(0, n);
  const date = (s, past) => {
    if (!/^\d{6}$/.test(s)) return '';
    let y = +s.slice(0, 2); const m = s.slice(2, 4), d = s.slice(4, 6), now = new Date().getFullYear() % 100;
    if (+m < 1 || +m > 12 || +d < 1 || +d > 31) return '';
    y += past ? (y > now ? 1900 : 2000) : 2000;
    return `${y}-${m}-${d}`;
  };
  const docNo = s => { // passport numbers can hold letters: keep what passes the check digit
    const raw = s.slice(0, 9), c = toD(s[9] || '');
    for (const v of [raw, raw[0] + toD(raw.slice(1)), toL(raw[0]) + raw.slice(1), toL(raw[0]) + toD(raw.slice(1)), toD(raw)]) if (chk(v) === c) return { v: v.replace(/</g, ''), ok: true };
    return { v: raw.replace(/</g, ''), ok: false };
  };
  const title = s => s.toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  const names = s => {
    s = toL(s).replace(/<[<KCLE]*$/, '').replace(/[KL]{4,}$/, '');
    const [sur, ...rest] = s.split('<<');
    const given = rest.join(' ').replace(/</g, ' ').trim(), last = (sur || '').replace(/</g, ' ').trim();
    return title([given, last].filter(Boolean).join(' ').replace(/\s+/g, ' '));
  };
  const nat = c => NAT[toL(c).replace(/</g, '')] || toL(c).replace(/</g, '');
  const clean = l => l.toUpperCase().replace(/[«‹(\[{]/g, '<').replace(/[^A-Z0-9<]/g, '');

  function parse(text) {
    const L = text.split('\n').map(clean).filter(l => l.length >= 25);
    for (let i = 0; i < L.length - 1; i++) { // passport (2 lines of 44)
      if (!/^P/.test(L[i]) || L[i].length < 30 || L[i + 1].length < 38) continue;
      // the reader sometimes adds or drops a character: line the second row up on its check digits
      let b = '', best = -1;
      for (let off = -2; off <= 3; off++) {
        const s = fit(off >= 0 ? L[i + 1].slice(off) : '<'.repeat(-off) + L[i + 1], 44);
        const sc = (chk(toD(s.slice(13, 19))) === toD(s[19])) * 2 + (chk(toD(s.slice(21, 27))) === toD(s[27])) * 2 + docNo(s).ok * 2 +
          /^[A-Z<]{3}$/.test(toL(s.slice(10, 13))) + /[MFX<]/.test(s[20]);
        if (sc > best) { best = sc; b = s; }
      }
      const d = docNo(b), code = toL(b.slice(10, 13)), a = L[i], o = { kind: 'passport' };
      const at = a.slice(0, 9).indexOf(code); // names start after the issuing country code
      o.name = names(a.slice(at > 0 ? at + 3 : 5));
      o.passNo = d.v; o.nationality = nat(code);
      o.dob = date(toD(b.slice(13, 19)), true); o.passExp = date(toD(b.slice(21, 27)), false);
      o.sure = best >= 8;
      return o;
    }
    for (let i = 0; i < L.length - 2; i++) { // ID card (3 lines of 30)
      if (!/^[IAC]/.test(L[i]) || L[i].length < 26 || L[i + 1].length < 26) continue;
      const a = fit(L[i], 30), b = fit(L[i + 1], 30), c = fit(L[i + 2] || '', 30), o = { kind: 'id' };
      const opt = toD(a.slice(15, 30)).replace(/</g, '');
      if (/^784\d{12}$/.test(opt)) o.idNo = `${opt.slice(0, 3)}-${opt.slice(3, 7)}-${opt.slice(7, 14)}-${opt.slice(14)}`;
      o.dob = date(toD(b.slice(0, 6)), true); o.idExp = date(toD(b.slice(8, 14)), false);
      o.nationality = nat(b.slice(15, 18)); o.name = names(c);
      o.sure = chk(toD(b.slice(8, 14))) === toD(b[14]);
      return o;
    }
    const m = text.replace(/[^0-9\n]/g, '').match(/784\d{12}/); // Emirates ID number printed on the front
    if (m) { const n = m[0]; return { kind: 'idfront', idNo: `${n.slice(0, 3)}-${n.slice(3, 7)}-${n.slice(7, 14)}-${n.slice(14)}` }; }
    return null;
  }

  async function engine() {
    if (tess) return tess;
    if (!window.Tesseract) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = TESS; s.onload = ok; s.onerror = no; document.head.appendChild(s); });
    const w = await window.Tesseract.createWorker('eng');
    await w.setParameters({ tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<' });
    return (tess = w);
  }
  async function canvasOf(file, part) { // grey, sharpened contrast; part = share of the image height, from the bottom
    const img = await createImageBitmap(file), k = Math.min(2, 2200 / Math.max(img.width, img.height));
    const w = Math.round(img.width * k), h = Math.round(img.height * k), top = Math.round(h * (1 - part));
    const c = document.createElement('canvas'); c.width = w; c.height = h - top;
    const g = c.getContext('2d'); g.filter = 'grayscale(1) contrast(1.6)'; g.drawImage(img, 0, -top, w, h);
    return c;
  }
  async function read(file) {
    if (!/^image\//.test(file.type || '')) return null;
    const w = await engine();
    let got = null;
    for (const [part, psm] of [[0.4, '6'], [1, '6'], [0.4, '3'], [1, '3']]) { // keep trying until every check digit agrees
      await w.setParameters({ tessedit_pageseg_mode: psm });
      const { data } = await w.recognize(await canvasOf(file, part));
      const o = parse(data.text || '');
      if (o && (o.sure || !got)) got = o;
      if (o?.sure) break;
    }
    return got;
  }

  /* ---------- screen ---------- */
  function mount() {
    const add = $('wadd');
    if (!add || $('dinew')) return;
    const b = document.createElement('button'); b.className = 'btn'; b.id = 'dinew'; b.type = 'button'; b.textContent = 'New employee from documents';
    add.after(b);
    const c = document.createElement('div'); c.className = 'card'; c.id = 'dicard'; c.hidden = true;
    $('wlist').before(c);
  }
  function step1() {
    files = {}; found = {}; match = null;
    const c = $('dicard'); c.hidden = false;
    c.innerHTML = `<div class="bar" style="justify-content:space-between"><h2 style="margin:0">New employee from documents</h2><button type="button" class="btn g" data-dx>Cancel</button></div>
<p class="ok">Add a clear, straight photo or scan of each document you have. The passport photo page and the back of the Emirates ID are read automatically. PDFs are attached but not read.</p>
<div class="g2" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px">${SLOTS.map(([k, n, r]) => `<label><span>${esc(n)}${r ? ' <small class="ok">(read automatically)</small>' : ''}</span><input type="file" accept="image/*,application/pdf" data-ds="${k}"></label>`).join('')}</div>
<div class="act" style="margin-top:12px"><button type="button" class="btn y" id="digo">Read documents</button><span class="ok" id="dimsg" role="status"></span></div>`;
    c.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
  const msg = t => { const m = $('dimsg'); if (m) m.textContent = t; };
  function findMatch(o) {
    const ws = window.GU?.ws || [], n = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return ws.find(w => (o.passNo && n(w.passNo) === n(o.passNo)) || (o.idNo && n(w.idNo) === n(o.idNo))) || null;
  }
  async function readAll() {
    for (const i of document.querySelectorAll('#dicard [data-ds]')) if (i.files[0]) files[i.dataset.ds] = i.files[0];
    if (!Object.keys(files).length) { msg('Choose at least one document.'); return; }
    busy = true; $('digo').disabled = true;
    const o = {}; let sure = true, readSome = false;
    try {
      for (const k of ['passport', 'idback', 'id', 'visa']) {
        if (!files[k] || !/^image\//.test(files[k].type || '')) continue;
        if (k === 'id' && o.idNo) continue;
        msg(tess ? `Reading ${SLOTS.find(s => s[0] === k)[1]}…` : 'Getting the document reader ready (first time only, about 15 MB)…');
        const r = await read(files[k]);
        if (!r) continue;
        readSome = true; if (r.sure === false) sure = false;
        for (const [f, v] of Object.entries(r)) if (v && !['kind', 'sure'].includes(f) && !(f in o && r.kind !== 'passport')) o[f] = v;
      }
    } catch (e) { msg('The document reader could not start. You can type the details yourself.'); }
    busy = false;
    found = o; match = findMatch(o);
    step2(readSome, sure);
  }
  function step2(readSome, sure) {
    const c = $("dicard"), d = found;
    const note = !readSome ? 'The documents could not be read. Please type the details below.'
      : sure ? 'Details read from the documents. Please check them before saving.'
      : 'Some details may be misread. Please check them against the documents before saving.';
    c.innerHTML = `<div class="bar" style="justify-content:space-between"><h2 style="margin:0">Check the details</h2><button type="button" class="btn g" data-dx>Cancel</button></div>
<p class="ok">${esc(note)}</p>
${match ? `<p class="rem" style="padding:10px 14px;border-radius:12px">These documents match <b>${esc(match.name || 'an employee')}</b>. They will be added to that record instead of creating a new employee.</p>` : ''}
<p class="ok">Files: ${Object.keys(files).map(k => esc(SLOTS.find(s => s[0] === k)[1])).join(', ')}</p>
<form id="dif"><fieldset class="fs"><legend>Employee</legend>${FIELDS.map(([k, n, t, r]) => `<label><span>${esc(n)}${r ? ' *' : ''}</span><input name="${k}" type="${t || 'text'}" value="${esc(d[k] || (k === 'start' && !match ? new Date().toISOString().slice(0, 10) : ''))}" ${r ? 'required' : ''} maxlength="80"></label>`).join('')}</fieldset>
<div class="act"><button class="btn y" id="disave">${match ? 'Add documents to record' : 'Create employee'}</button><button type="button" class="btn g" id="diback">Back</button><span class="ok" id="dimsg" role="status"></span></div></form>`;
  }
  async function save(form) {
    const o = {}; for (const [k] of FIELDS) { const v = form.elements[k].value.trim(); if (v) o[k] = v; }
    if (!o.name) { msg('Enter the full name.'); return; }
    busy = true; $('disave').disabled = true;
    try {
      const c = window.claude, [db, assets] = await Promise.all([c.use('db'), c.use('assets')]);
      if (!db || !assets) throw new Error('no access');
      const photos = {};
      let n = 0; for (const [k, f] of Object.entries(files)) { msg(`Uploading ${++n} of ${Object.keys(files).length}…`); photos[k] = (await assets.upload(await shrink(f))).id; }
      let id;
      if (match) {
        const keep = {}; for (const [k, v] of Object.entries(o)) if (/^(passNo|passExp|idNo|idExp|visaNo|visaExp)$/.test(k) || !match[k]) keep[k] = v;
        await db.doc('workers/' + match.id).update({ ...keep, photos: { ...(match.photos || {}), ...photos }, updated: Date.now() });
        id = match.id;
      } else {
        const r = await db.collection('workers').add(GU.stamp({ ...o, status: 'Active', photos, certs: [], updated: Date.now() }));
        id = r?.id;
      }
      $('dicard').hidden = true; $('dicard').innerHTML = '';
      setTimeout(() => document.querySelector(`#wk [data-w="${CSS.escape(id || '')}"]`)?.click(), 600);
    } catch (e) { msg('Could not save. Check your connection and try again.'); $('disave').disabled = false; }
    busy = false;
  }
  async function shrink(f) {
    if (!/^image\//.test(f.type || '')) return f;
    try {
      const img = await createImageBitmap(f), k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      return await new Promise(r => c.toBlob(b => r(b || f), 'image/jpeg', 0.82));
    } catch { return f; }
  }

  document.addEventListener('click', e => {
    if (busy) return;
    if (e.target.closest('#dinew')) step1();
    else if (e.target.closest('#dicard [data-dx]')) { $('dicard').hidden = true; $('dicard').innerHTML = ''; }
    else if (e.target.closest('#digo')) readAll();
    else if (e.target.closest('#diback')) step1();
  });
  document.addEventListener('submit', e => { if (e.target.id === 'dif') { e.preventDefault(); if (!busy) save(e.target); } });
  window.GU_DOCS = { parse }; // for testing
  const t = setInterval(() => { if ($('wadd')) { mount(); clearInterval(t); } }, 500);
})();
