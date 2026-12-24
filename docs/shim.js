/* Ground Up HR — connector between the page and Supabase.
   The page was written for Claude's runtime (window.claude.use('db'|'user'|'assets'|'downloads')).
   This file provides the same calls on top of Supabase, plus username/password sign-in. */
(() => {
  'use strict';
  const CFG = window.GU_CONFIG || {};
  const DOMAIN = 'staff.groundupuae.com';
  const BUCKET = 'files';
  const ok = CFG.url && CFG.key && !/YOUR-/.test(CFG.url + CFG.key);
  const sb = ok ? window.supabase.createClient(CFG.url, CFG.key, { auth: { persistSession: true, autoRefreshToken: true, storageKey: 'gu-hr-auth' } }) : null;
  window.GU_SB = sb;

  let session = null, profile = null, readyRes;
  const ready = new Promise(r => (readyRes = r));
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const AR = () => document.documentElement.lang === 'ar';
  const t = (en, ar) => (AR() ? ar : en);
  const clone = v => (v == null ? v : JSON.parse(JSON.stringify(v)));
  const err = (code, message) => Object.assign(new Error(message || code), { code });

  /* ---------------- database (same calls as Claude's db) ---------------- */
  const docL = new Map();   // path -> Set(listener)
  const colL = new Map();   // col  -> Set({cb, rows: Map})
  const split = p => { const i = p.indexOf('/'); return [p.slice(0, i), p.slice(i + 1)]; };
  const meta = { fromCache: false, hasPendingWrites: false };
  const docSnap = (path, data) => {
    const [, id] = split(path), exists = data !== undefined && data !== null;
    return { id, ref: doc(path), exists, metadata: meta, data: () => (exists ? clone(data) : undefined), get: k => (exists ? clone(data[k]) : undefined) };
  };
  const colSnap = (col, rows) => {
    const docs = [...rows].map(([id, d]) => docSnap(col + '/' + id, d));
    return { docs, size: docs.length, empty: !docs.length, metadata: meta, forEach: f => docs.forEach(f) };
  };
  const emitDoc = (path, data) => {
    for (const l of docL.get(path) || []) try { l(docSnap(path, data)); } catch (e) { console.error(e); }
    const [col, id] = split(path);
    for (const s of colL.get(col) || []) {
      if (data == null) { if (!s.rows.has(id)) continue; s.rows.delete(id); } else s.rows.set(id, data);
      try { s.cb(colSnap(col, s.rows)); } catch (e) { console.error(e); }
    }
  };
  const denied = e => err(/row-level|permission|42501/i.test(e?.message || '') || e?.code === '42501' ? 'permission-denied' : (e?.code || 'unavailable'), e?.message);

  async function fetchDoc(path) {
    const { data, error } = await sb.from('docs').select('data').eq('path', path).maybeSingle();
    if (error) throw denied(error);
    return data ? data.data : undefined;
  }
  async function fetchCol(col) {
    const rows = new Map(); let from = 0;
    for (;;) {
      const { data, error } = await sb.from('docs').select('did,data').eq('col', col).order('did').range(from, from + 999);
      if (error) throw denied(error);
      for (const r of data) rows.set(r.did, r.data);
      if (data.length < 1000) return rows;
      from += 1000;
    }
  }
  const rid = () => Array.from(crypto.getRandomValues(new Uint8Array(15)), b => 'abcdefghijklmnopqrstuvwxyz0123456789'[b % 36]).join('');

  function doc(path) {
    path = String(path);
    const [, id] = split(path);
    return {
      id, path,
      async get() { return docSnap(path, await fetchDoc(path)); },
      async set(v) {
        const { data, error } = await sb.from('docs').upsert({ path, data: clone(v) }).select('data').single();
        if (error) throw denied(error);
        emitDoc(path, data.data);
      },
      async update(patch) {
        const { data, error } = await sb.rpc('doc_update', { p_path: path, p_patch: clone(patch) });
        if (error) throw /not_found/.test(error.message) ? err('not-found', 'No such document') : denied(error);
        emitDoc(path, data);
      },
      async delete() {
        const { error } = await sb.from('docs').delete().eq('path', path);
        if (error) throw denied(error);
        emitDoc(path, null);
      },
      onSnapshot(cb, onErr) {
        if (!docL.has(path)) docL.set(path, new Set());
        const l = s => cb(s); docL.get(path).add(l); l._p = path;
        fetchDoc(path).then(d => { if (docL.get(path)?.has(l)) l(docSnap(path, d)); }).catch(e => onErr && onErr(e));
        return () => docL.get(path)?.delete(l);
      },
    };
  }
  function collection(col) {
    col = String(col);
    return {
      id: col, path: col,
      doc: id => doc(col + '/' + (id || rid())),
      async add(v) { const d = doc(col + '/' + rid()); await d.set(v); return d; },
      async get() { return colSnap(col, await fetchCol(col)); },
      onSnapshot(cb, onErr) {
        if (!colL.has(col)) colL.set(col, new Set());
        const s = { cb, rows: new Map() }; colL.get(col).add(s);
        fetchCol(col).then(rows => { if (!colL.get(col)?.has(s)) return; s.rows = rows; cb(colSnap(col, rows)); }).catch(e => onErr && onErr(e));
        return () => colL.get(col)?.delete(s);
      },
    };
  }
  async function refetchAll() {
    for (const [path, set] of docL) if (set.size) try { const d = await fetchDoc(path); for (const l of set) l(docSnap(path, d)); } catch {}
    for (const [col, set] of colL) if (set.size) try { const rows = await fetchCol(col); for (const s of set) { s.rows = new Map(rows); s.cb(colSnap(col, s.rows)); } } catch {}
  }
  let live = false;
  function startLive() {
    if (live) return; live = true; let first = true;
    sb.channel('gu-docs')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'docs' }, p => {
        const path = p.new?.path || p.old?.path; if (!path) return;
        emitDoc(path, p.eventType === 'DELETE' ? null : p.new.data);
      })
      .subscribe(st => { if (st === 'SUBSCRIBED') { if (!first) refetchAll(); first = false; } });
    // safety net if the live connection drops quietly
    setInterval(() => { if (document.visibilityState === 'visible') refetchAll(); }, 120000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refetchAll(); });
  }
  const dbNS = Object.freeze({ doc, collection });

  /* ---------------- user ---------------- */
  const nameCache = {};
  const userNS = Object.freeze({
    id: async () => session.user.id,
    me: async () => ({ id: session.user.id, name: profile?.name || '' }),
    canEdit: async () => !!profile?.is_admin,
    isOwner: async () => false,
    can: async name => (name === 'data.write' ? !!profile?.active : null),
    async profiles(ids) {
      const need = [...new Set(ids)].filter(i => /^[0-9a-f-]{36}$/.test(i) && !(i in nameCache));
      if (need.length) {
        const { data } = await sb.from('profiles').select('id,name').in('id', need);
        for (const i of need) nameCache[i] = '';
        for (const r of data || []) nameCache[r.id] = r.name || '';
      }
      const o = {}; for (const i of ids) o[i] = { id: i, name: nameCache[i] || '' }; return o;
    },
  });

  /* ---------------- files ---------------- */
  const assetsNS = Object.freeze({
    async upload(blob) {
      if (blob.size > 10 * 1024 * 1024) throw err('too_large', 'File is over 10 MB.');
      const ext = ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'application/pdf': '.pdf', 'image/webp': '.webp', 'image/heic': '.heic' })[blob.type] || '';
      const id = `${session.user.id}/${Date.now().toString(36)}${rid().slice(0, 8)}${ext}`;
      const { error } = await sb.storage.from(BUCKET).upload(id, blob, { contentType: blob.type || 'application/octet-stream', upsert: false });
      if (error) throw err('unavailable', error.message);
      return { id, contentType: blob.type || 'application/octet-stream', size: blob.size, url: '_blob/' + encodeURIComponent(id) };
    },
    async delete(id) { await sb.storage.from(BUCKET).remove([id]); },
  });

  /* ---------------- downloads ---------------- */
  const dlNS = Object.freeze({
    async save({ filename, data }) {
      const u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      const a = document.createElement('a'); a.href = u; a.download = filename || 'download'; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 30000); return true;
    },
  });

  const NS = { db: dbNS, user: userNS, assets: assetsNS, downloads: dlNS };
  window.claude = Object.freeze({ use: async name => { if (!(name in NS)) return null; await ready; return NS[name]; } });

  /* ---------------- file access for photos/PDFs (service worker) ---------------- */
  function tellSW() {
    const c = navigator.serviceWorker?.controller; if (!c || !session) return;
    c.postMessage({ type: 'gu-token', token: session.access_token, url: CFG.url, key: CFG.key, bucket: BUCKET });
  }
  /* backup when the file helper cannot run: swap "_blob/<id>" links for short-lived signed links */
  const signed = new Map();
  async function signedUrl(id) {
    const c = signed.get(id); if (c && c.exp > Date.now()) return c.url;
    const { data, error } = await sb.storage.from(BUCKET).createSignedUrl(id, 3600);
    if (error || !data?.signedUrl) throw error || new Error('no url');
    signed.set(id, { url: data.signedUrl, exp: Date.now() + 3300e3 }); return data.signedUrl;
  }
  function fixLinks(root) {
    if (navigator.serviceWorker?.controller) return;
    for (const el of (root.querySelectorAll ? root.querySelectorAll('img[src*="_blob/"],a[href*="_blob/"]') : [])) {
      const attr = el.tagName === 'IMG' ? 'src' : 'href', v = el.getAttribute(attr), i = v.indexOf('_blob/');
      if (i < 0 || el.dataset.guSigned === v) continue;
      const id = decodeURIComponent(v.slice(i + 6)); el.dataset.guSigned = v;
      if (attr === 'src') el.removeAttribute('src');
      signedUrl(id).then(u => { el.setAttribute(attr, u); el.dataset.guSigned = u; }).catch(() => {});
    }
  }
  function startFixer() {
    fixLinks(document);
    new MutationObserver(ms => { if (navigator.serviceWorker?.controller) return; for (const m of ms) { if (m.type === 'attributes') fixLinks(m.target.parentNode || document); else for (const n of m.addedNodes) if (n.nodeType === 1) { fixLinks(n); if (n.matches?.('img[src*="_blob/"],a[href*="_blob/"]')) fixLinks(n.parentNode); } } })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'href'] });
  }
  async function startSW() {
    startFixer();
    if (!('serviceWorker' in navigator)) return;
    try {
      await navigator.serviceWorker.register('sw.js');
      navigator.serviceWorker.addEventListener('message', e => { if (e.data?.type === 'gu-need-token') tellSW(); });
      if (!navigator.serviceWorker.controller) {
        // first visit: the file helper only takes over after one reload
        await navigator.serviceWorker.ready;
        if (!sessionStorage.getItem('gu-sw-reload')) { sessionStorage.setItem('gu-sw-reload', '1'); location.reload(); return; }
      }
      navigator.serviceWorker.addEventListener('controllerchange', tellSW);
      tellSW();
    } catch (e) { console.warn('File helper not available', e); }
  }

  /* ---------------- sign-in screen ---------------- */
  const CSS = `#gu-login{position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--bg,#f5f5f3);font-family:inherit}
#gu-login form{width:min(380px,100%);background:var(--card,#fff);border-radius:22px;padding:28px 24px;box-shadow:0 20px 50px rgba(0,0,0,.12);display:flex;flex-direction:column;gap:12px}
#gu-login .brand{display:inline-block;width:200px;height:36px;overflow:hidden;align-self:flex-start;margin-bottom:6px;direction:ltr}#gu-login .brand img{height:150px;width:auto;margin:-63.5px 0 0 -40.6px;display:block;filter:brightness(.62) contrast(1.4)}#gu-login h1{font-size:22px;margin:0}#gu-login p{margin:0;color:var(--mut,#777);font-size:14px}
#gu-login label{display:flex;flex-direction:column;gap:6px;font-size:14px}#gu-login input{font:inherit;padding:12px 14px;border-radius:12px;border:1px solid rgba(0,0,0,.15);background:var(--con,#fafafa);color:inherit}
#gu-login button{font:inherit;font-weight:600;padding:13px;border:0;border-radius:14px;background:#7a6a4c;color:#fff;cursor:pointer}#gu-login button[disabled]{opacity:.6}
#gu-login .msg{color:#c62828;min-height:1.2em;font-size:14px}#gu-login .msg.ok{color:#2e7d32}#gu-login button.link{background:none;color:#7a6a4c;font-weight:500;padding:4px}#gu-login .lang{align-self:flex-end;background:none;color:inherit;padding:4px 8px;font-weight:500;border:1px solid rgba(0,0,0,.15);border-radius:10px}
.gu-hdr{margin-inline-start:6px}`;
  function screen(kind, msg) {
    let box = $('gu-login');
    if (!box) { const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); box = document.createElement('div'); box.id = 'gu-login'; box.setAttribute('translate', 'no'); document.body.appendChild(box); }
    const lang = `<button type="button" class="lang" data-gl>${AR() ? 'English' : 'عربي'}</button>`;
    if (kind === 'config') {
      box.innerHTML = `<form>${lang}<span class="brand"><img src="logo.png" alt="Ground Up"></span><h1>${t('Setup needed', 'الإعداد مطلوب')}</h1><p>${t('Add the Supabase address and key to config.js, then reload.', 'أضف عنوان ومفتاح Supabase إلى config.js ثم أعد التحميل.')}</p></form>`;
    } else if (kind === 'login') {
      box.innerHTML = `<form id="gu-lf" autocomplete="on">${lang}<span class="brand"><img src="logo.png" alt="Ground Up"></span><h1>${t('Ground Up Portal', 'بوابة جراوند أب')}</h1><p>${t('Sign in with the username and password HR gave you.', 'سجّل الدخول باسم المستخدم وكلمة المرور من الموارد البشرية.')}</p>
<label>${t('Username', 'اسم المستخدم')}<input id="gu-u" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
<label>${t('Password', 'كلمة المرور')}<input id="gu-p" name="password" type="password" autocomplete="current-password" required></label>
<button id="gu-go">${t('Sign in', 'تسجيل الدخول')}</button><div class="msg" role="alert">${esc(msg || '')}</div><button type="button" class="link" data-gf>${t('Forgot password?', 'نسيت كلمة المرور؟')}</button><p style="margin:6px 0 0;font-size:14px;text-align:center">${t('Looking for a job?', 'تبحث عن وظيفة؟')} <a href="careers.html" style="color:#7a6a4c;font-weight:600;text-decoration:none">${t('Apply on our careers page', 'قدّم عبر صفحة الوظائف')}</a></p></form>`;
      $('gu-u').focus();
    } else if (kind === 'forgot') {
      box.innerHTML = `<form id="gu-ff">${lang}<span class="brand"><img src="logo.png" alt="Ground Up"></span><h1>${t('Forgot password', 'نسيت كلمة المرور')}</h1><p>${t('Type your username. HR will reset your password to the company starting password. Then sign in with it and choose a new one.', 'اكتب اسم المستخدم. ستعيد الموارد البشرية كلمة مرورك إلى كلمة المرور الأولى للشركة. ثم سجّل الدخول بها واختر كلمة جديدة.')}</p>
<label>${t('Username', 'اسم المستخدم')}<input id="gu-fu" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
<button id="gu-fgo">${t('Send to HR', 'إرسال إلى الموارد البشرية')}</button><div class="msg ok" role="status">${esc(msg || '')}</div><button type="button" class="link" data-gb>${t('Back to sign in', 'العودة لتسجيل الدخول')}</button></form>`;
      $('gu-fu').focus();
    } else if (kind === 'change') {
      const first = !!profile?.must_change, staff = String(session?.user?.email || '').endsWith('@' + DOMAIN);
      box.innerHTML = `<form id="gu-cf">${lang}<span class="brand"><img src="logo.png" alt="Ground Up"></span><h1>${first ? t('Set up your login', 'إعداد حسابك') : t('My login', 'حسابي')}</h1><p>${t('Hello', 'مرحباً')} ${esc(profile?.name || '')}. ${first ? t('Choose your own password (at least 6 characters).', 'اختر كلمة مرور خاصة بك (6 أحرف على الأقل).') + (staff ? ' ' + t('You can also change your username.', 'يمكنك أيضاً تغيير اسم المستخدم.') : '') : staff ? t('Change your username or password. Leave the password empty to keep it.', 'غيّر اسم المستخدم أو كلمة المرور. اترك كلمة المرور فارغة للإبقاء عليها.') : t('Change your password.', 'غيّر كلمة المرور.')}</p>
${staff ? `<label>${t('Username', 'اسم المستخدم')}<input id="gu-nu" value="${esc(profile?.username || '')}" maxlength="32" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>` : `<p>${t('You sign in with', 'تسجّل الدخول بـ')} <b translate="no">${esc(session?.user?.email || '')}</b></p>`}
<label>${t('New password', 'كلمة المرور الجديدة')}<input id="gu-n1" type="password" autocomplete="new-password" minlength="6" ${first ? 'required' : ''}></label>
<label>${t('Type it again', 'أعد كتابتها')}<input id="gu-n2" type="password" autocomplete="new-password" minlength="6" ${first ? 'required' : ''}></label>
<button>${first ? t('Save and continue', 'حفظ ومتابعة') : t('Save', 'حفظ')}</button><div class="msg" role="alert">${esc(msg || '')}</div>${!first ? `<button type="button" class="link" data-gx>${t('Cancel', 'إلغاء')}</button>` : ''}</form>`;
      ($('gu-nu') || $('gu-n1')).focus();
    }
  }
  const closeScreen = () => $('gu-login')?.remove();
  let lastKind = 'login';
  document.addEventListener('click', e => {
    if (e.target.closest('[data-gl]')) { try { localStorage.setItem('gu-lang', AR() ? 'en' : 'ar'); } catch {} document.documentElement.lang = AR() ? 'en' : 'ar'; document.documentElement.dir = AR() ? 'rtl' : 'ltr'; screen(lastKind); }
    if (e.target.closest('[data-gx]')) closeScreen();
    if (e.target.closest('[data-gf]')) { lastKind = 'forgot'; screen('forgot'); }
    if (e.target.closest('[data-gb]')) { lastKind = 'login'; screen('login'); }
  });
  const hrCall = async body => {
    const { data, error } = await sb.functions.invoke('hr-users', { body });
    if (error) { let m = error.message; try { m = (await error.context.json()).error || m; } catch {} throw new Error(m); }
    if (data?.error) throw new Error(data.error);
    return data;
  };
  document.addEventListener('submit', async e => {
    if (e.target.id === 'gu-lf') {
      e.preventDefault(); const b = $('gu-go'); b.disabled = true;
      const u = $('gu-u').value.trim().toLowerCase(), p = $('gu-p').value;
      const { error } = await sb.auth.signInWithPassword({ email: u.includes('@') ? u : `${u}@${DOMAIN}`, password: p });
      if (error) { b.disabled = false; e.target.querySelector('.msg').textContent = /banned/i.test(error.message) ? t('This login is switched off. Contact HR.', 'تم إيقاف هذا الحساب. تواصل مع الموارد البشرية.') : t('Wrong username or password.', 'اسم المستخدم أو كلمة المرور غير صحيحة.'); return; }
      return; // continues in onAuthStateChange
    }
    if (e.target.id === 'gu-ff') {
      e.preventDefault(); const b = $('gu-fgo'), m = e.target.querySelector('.msg'); b.disabled = true;
      try {
        await hrCall({ action: 'forgot', username: $('gu-fu').value.trim().toLowerCase() });
        m.className = 'msg ok'; m.textContent = t('Sent. HR will reset your password to the company starting password. Ask them when it is done.', 'تم الإرسال. ستعيد الموارد البشرية كلمة مرورك إلى كلمة المرور الأولى للشركة. اسألهم عند الانتهاء.');
      } catch { m.className = 'msg'; m.textContent = t('Could not send. Check your internet, or call HR.', 'تعذّر الإرسال. تحقق من الإنترنت أو اتصل بالموارد البشرية.'); b.disabled = false; }
      return;
    }
    if (e.target.id === 'gu-cf') {
      e.preventDefault(); const m = e.target.querySelector('.msg'), a = $('gu-n1').value, b2 = $('gu-n2').value;
      const nu = $('gu-nu') ? $('gu-nu').value.trim().toLowerCase() : null;
      const was = profile.must_change, done = [];
      if (a !== b2) { m.textContent = t('The two passwords do not match.', 'كلمتا المرور غير متطابقتين.'); return; }
      if (a && a.length < 6) { m.textContent = t('The password must be at least 6 characters.', 'يجب أن تكون كلمة المرور 6 أحرف على الأقل.'); return; }
      if (nu !== null && nu !== profile.username) {
        if (!/^[a-z0-9._-]{3,32}$/.test(nu)) { m.textContent = t('Username: 3 to 32 letters, numbers, dots, dashes or underscores, no spaces.', 'اسم المستخدم: من 3 إلى 32 حرفاً أو رقماً أو نقطة أو شرطة، بدون مسافات.'); return; }
        try { await hrCall({ action: 'rename_self', username: nu }); profile.username = nu; done.push(t('username', 'اسم المستخدم')); }
        catch (x) { m.textContent = /taken/i.test(x.message) ? t('That username is already taken. Try another.', 'اسم المستخدم مستخدم بالفعل. جرّب غيره.') : x.message; return; }
      }
      if (a) {
        const { error } = await sb.auth.updateUser({ password: a });
        if (error) { m.textContent = /same|different/i.test(error.message) ? t('Choose a different password from the old one.', 'اختر كلمة مرور مختلفة عن القديمة.') : error.message; return; }
        await sb.rpc('password_changed'); profile.must_change = false; done.push(t('password', 'كلمة المرور'));
      }
      closeScreen();
      if (was) go(); else if (done.length) alert(t('Saved: ', 'تم الحفظ: ') + done.join(t(' and ', ' و')) + (nu && done.length && nu === profile.username ? '\n' + t('Sign in next time with username: ', 'سجّل الدخول في المرة القادمة باسم المستخدم: ') + nu : ''));
    }
  });

  async function loadProfile() {
    const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (error) throw error; profile = data;
  }
  let started = false;
  function go() {
    if (started) return; started = true; closeScreen();
    startLive(); startSW(); readyRes(); headerButtons();
  }
  async function enter() {
    try { await loadProfile(); } catch { lastKind = 'login'; return screen('login', t('Could not connect. Check your internet and try again.', 'تعذّر الاتصال. تحقق من الإنترنت وحاول مرة أخرى.')); }
    if (!profile || !profile.active) { await sb.auth.signOut(); lastKind = 'login'; return screen('login', t('This login is not set up or is switched off. Contact HR.', 'هذا الحساب غير مُعد أو متوقف. تواصل مع الموارد البشرية.')); }
    if (profile.must_change) { lastKind = 'change'; return screen('change'); }
    go();
  }

  /* ---------------- header: sign out / change password ---------------- */
  function headerButtons() {
    const host = $('ren')?.parentNode || document.querySelector('header'); if (!host || $('gu-out')) return;
    const mk = (id, txt) => { const b = document.createElement('button'); b.type = 'button'; b.id = id; b.className = 'btn g s gu-hdr'; b.textContent = txt; host.appendChild(b); return b; };
    mk('gu-pw', 'My login').addEventListener('click', () => { lastKind = 'change'; screen('change'); });
    mk('gu-out', 'Sign out').addEventListener('click', async () => { await sb.auth.signOut(); location.reload(); });
  }

  /* ---------------- start ---------------- */
  function boot() {
    try { const l = localStorage.getItem('gu-lang'); if (l === 'ar') { document.documentElement.lang = 'ar'; document.documentElement.dir = 'rtl'; } } catch {}
    if (!sb) { lastKind = 'config'; return screen('config'); }
    let entering = false;
    const tryEnter = () => { if (entering || started) return; entering = true; setTimeout(() => enter().finally(() => { entering = false; }), 0); };
    sb.auth.onAuthStateChange((ev, s) => {
      session = s;
      if (ev === 'INITIAL_SESSION') { if (s) tryEnter(); else { lastKind = 'login'; screen('login'); } }
      if (ev === 'SIGNED_IN' && s) tryEnter();
      if (ev === 'TOKEN_REFRESHED') tellSW();
      if (ev === 'SIGNED_OUT' && started) location.reload();
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();

  window.GU_SHIM = { sb, ready, profile: () => profile, DOMAIN };
})();
