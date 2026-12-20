/* GENBA LOG 共有版（db.html）：記録を Supabase に保存して、複数の端末で共有する
   しくみ
   ・アプリ本体は今までどおり localStorage に書く。この部品がそれを横取りして、Supabase にも送る
   ・db.html のデータは「gldb.」という別の名前で保存する。だから同じ端末の index.html（デモ版）のデータとは混ざらない
   ・開いたとき・画面に戻ったとき・30秒ごとに、Supabase の最新を確認する
   ・ネットが切れていても記録はでき、つながったら後で送る
   ・言語やレーンなど「この端末だけの設定」は共有しない */
(() => {
  'use strict';

  /* ====== ここに自分の Supabase の値を入れる ====== */
  const SUPABASE_URL = 'https://qqivjoqmsyotznjawbiu.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_-Be6nfeQhHeBdIAs0_iVUg_BXTZIRt3';   // anon（公開用）キー。service_role キーは絶対に入れない
  /* ================================================ */

  const TABLE = 'app_data';
  const APP = 'genbaLog.', OWN = 'gldb.';
  const PENDING_KEY = 'gldb__pending', RELOAD_KEY = 'gldb__reloadAt';
  // この端末だけの設定（共有しない）
  const LOCAL_ONLY = /^genbaLog\.(lang|adminUnlocked|confirmer|lastWorker|lane|tab|todayLeader|voiceNotice|headerPhoto|openWizard)/;
  const shared = (k) => typeof k === 'string' && k.startsWith(APP) && !LOCAL_ONLY.test(k);

  /* ---------- 保存（アプリ本体は localStorage の代わりに GLS を使う） ---------- */
  let LS = null;
  try { LS = window.localStorage; } catch (e) { LS = null; }
  const mem = new Map();   // localStorage が使えないときの予備（ページを開いている間だけ）
  const own = (k) => (typeof k === 'string' && k.startsWith(APP)) ? OWN + k.slice(APP.length) : k;
  const lsGet = (k) => { try { const v = LS.getItem(k); return v === null && mem.has(k) ? mem.get(k) : v; } catch (e) { return mem.has(k) ? mem.get(k) : null; } };
  const lsSet = (k, v) => { mem.set(k, String(v)); try { LS.setItem(k, v); return true; } catch (e) { storageBroken = true; return false; } };
  const lsDel = (k) => { mem.delete(k); try { LS.removeItem(k); } catch (e) { /* 無視 */ } };
  const rawGet = (k) => lsGet(own(k));
  const rawSet = (k, v) => lsSet(own(k), v);
  let storageBroken = false;

  let pending = {};
  try { pending = JSON.parse(lsGet(PENDING_KEY)) || {}; } catch (e) { pending = {}; }
  const savePending = () => lsSet(PENDING_KEY, JSON.stringify(pending));

  window.GLS = {
    getItem(k) { return lsGet(own(k)); },
    setItem(k, v) { lsSet(own(k), String(v)); if (shared(k)) queue(k, String(v)); },
    removeItem(k) { lsDel(own(k)); if (shared(k)) queue(k, null); }
  };
  const ownKeys = () => { const a = new Set(mem.keys()); try { Object.keys(LS).forEach(k => a.add(k)); } catch (e) { /* 無視 */ } return [...a]; };

  /* ---------- Supabase ---------- */
  const configured = !/^__/.test(SUPABASE_URL) && !/^__/.test(SUPABASE_KEY);
  let sb = null, user = null, timer = null, busy = false;

  function queue(k, v) {
    pending[k] = { v, at: new Date().toISOString() };
    savePending();
    clearTimeout(timer);
    timer = setTimeout(push, 800);
    status();
  }

  async function push() {
    if (!sb || !user || busy) return;
    const keys = Object.keys(pending);
    if (!keys.length) { status(); return; }
    if (!navigator.onLine) { status(); return; }
    busy = true; status('sync');
    const sent = {}; keys.forEach(k => { sent[k] = pending[k].at; });
    try {
      const up = keys.filter(k => pending[k].v !== null).map(k => ({ user_id: user.id, key: k, value: pending[k].v, updated_at: pending[k].at }));
      const del = keys.filter(k => pending[k].v === null);
      if (up.length) { const { error } = await sb.from(TABLE).upsert(up, { onConflict: 'user_id,key' }); if (error) throw error; }
      if (del.length) { const { error } = await sb.from(TABLE).delete().eq('user_id', user.id).in('key', del); if (error) throw error; }
      // 送っている間に新しく書いたものは残す
      keys.forEach(k => { if (pending[k] && pending[k].at === sent[k]) delete pending[k]; });
      savePending();
      lastOk = new Date(); lastErr = null;
    } catch (e) {
      console.warn('[GENBA LOG 共有] 送れませんでした。あとでもう一度送ります', e);
      lastErr = e;
    } finally {
      busy = false; status();
      if (Object.keys(pending).length) { clearTimeout(timer); timer = setTimeout(push, lastErr && !lastOk ? 15000 : 1500); }
    }
  }

  // Supabase の最新を読む。mode='boot' のときは違いがあれば入れて読み直す。'check' のときはお知らせを出す
  async function pull(mode) {
    if (!sb || !user || !navigator.onLine) return;
    const { data, error } = await sb.from(TABLE).select('key,value,updated_at').eq('user_id', user.id);
    if (error) { lastErr = error; console.warn('[GENBA LOG 共有] 読めませんでした', error); status(); return; }
    if (!data.length) {   // まだ何もない：この端末の記録を最初のデータとして送る
      ownKeys().filter(k => k.startsWith(OWN)).map(k => APP + k.slice(OWN.length)).filter(shared)
        .forEach(k => { pending[k] = pending[k] || { v: rawGet(k), at: new Date().toISOString() }; });
      savePending(); await push(); return;
    }
    const changed = data.filter(r => shared(r.key) && !pending[r.key] && rawGet(r.key) !== r.value);
    if (!changed.length) { lastOk = new Date(); lastErr = null; status(); return; }
    if (mode === 'check') { showBanner(changed); return; }
    applyAndReload(data);
  }

  function applyAndReload(data) {
    data.forEach(r => { if (shared(r.key) && !pending[r.key]) rawSet(r.key, r.value); });
    const last = Number(sessionStorage.getItem(RELOAD_KEY) || 0);
    lastOk = new Date(); lastErr = null;
    if (Date.now() - last < 10000) { status(); return; }   // 読み直しをくり返さない
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
    location.reload();
  }

  async function refreshNow() {
    if (!sb || !user) return;
    await push();
    const { data, error } = await sb.from(TABLE).select('key,value,updated_at').eq('user_id', user.id);
    if (error) { lastErr = error; status(); return; }
    sessionStorage.removeItem(RELOAD_KEY);
    applyAndReload(data);
  }

  /* ---------- 画面（ログイン・同期の表示） ---------- */
  let lastOk = null, lastErr = null;
  const css = `
  #gldbLogin{position:fixed;inset:0;z-index:99999;background:#0f3d4c;display:flex;align-items:center;justify-content:center;padding:20px;font-family:system-ui,-apple-system,"Hiragino Sans","Noto Sans JP",sans-serif}
  #gldbLogin .box{background:#fff;border-radius:16px;max-width:380px;width:100%;padding:28px 24px;box-shadow:0 10px 40px rgba(0,0,0,.3)}
  #gldbLogin h1{font-size:22px;font-weight:800;color:#0f3d4c;margin:0 0 4px}
  #gldbLogin p{font-size:13px;color:#555;margin:0 0 18px}
  #gldbLogin label{display:block;font-size:13px;font-weight:700;margin:10px 0 4px;color:#1f3a42}
  #gldbLogin input{width:100%;font-size:17px;padding:12px;border:1px solid #c8d3d6;border-radius:10px;box-sizing:border-box}
  #gldbLogin button{width:100%;margin-top:18px;min-height:52px;font-size:17px;font-weight:800;border:0;border-radius:10px;background:#0f3d4c;color:#fff}
  #gldbLogin button:disabled{opacity:.6}
  #gldbLogin .err{color:#c62828;font-size:13px;margin-top:10px;min-height:1em}
  #gldbChip{position:fixed;left:8px;bottom:8px;z-index:9990;font:600 12px system-ui,sans-serif;background:#fff;border:1px solid #c8d3d6;border-radius:999px;padding:6px 10px;box-shadow:0 2px 8px rgba(0,0,0,.12);display:flex;gap:8px;align-items:center;color:#1f3a42}
  #gldbChip button{border:0;background:none;color:#0f3d4c;font:inherit;text-decoration:underline;padding:0;cursor:pointer}
  #gldbBanner{position:fixed;left:50%;top:10px;transform:translateX(-50%);z-index:9995;background:#fde68a;color:#3b2f00;border-radius:12px;padding:10px 14px;font:600 14px system-ui,sans-serif;box-shadow:0 4px 16px rgba(0,0,0,.2);display:flex;gap:10px;align-items:center}
  #gldbBanner button{border:0;border-radius:8px;background:#0f3d4c;color:#fff;font:700 14px system-ui,sans-serif;padding:8px 12px}`;

  function el(html) { const d = document.createElement('div'); d.innerHTML = html.trim(); return d.firstChild; }

  function showLogin(msg) {
    if (document.getElementById('gldbLogin')) return;
    const box = el(`<div id="gldbLogin" role="dialog" aria-modal="true"><form class="box">
      <h1>GENBA LOG 共有版</h1>
      <p>工場のアカウントでログインすると、記録がほかのタブレットとも共有されます。</p>
      <label for="gldbEmail">メールアドレス</label><input id="gldbEmail" type="email" autocomplete="username" required>
      <label for="gldbPass">パスワード</label><input id="gldbPass" type="password" autocomplete="current-password" required>
      <button type="submit">ログイン</button><div class="err"></div></form></div>`);
    document.body.appendChild(box);
    const f = box.querySelector('form'), err = box.querySelector('.err'), btn = box.querySelector('button');
    if (msg) err.textContent = msg;
    f.addEventListener('submit', async (e) => {
      e.preventDefault();
      if (!sb) { err.textContent = 'サーバーにつながりません。ネットを確認してください'; return; }
      btn.disabled = true; err.textContent = '';
      const { data, error } = await sb.auth.signInWithPassword({ email: f.gldbEmail.value.trim(), password: f.gldbPass.value });
      btn.disabled = false;
      if (error) { err.textContent = /invalid/i.test(error.message) ? 'メールアドレスかパスワードがちがいます' : 'ログインできませんでした：' + error.message; return; }
      user = data.user; box.remove();
      sessionStorage.removeItem(RELOAD_KEY);
      // ログインした瞬間：サーバーにデータがあればそれを使う。なければこの端末のデータを送る
      pending = {}; savePending();
      await pull('boot');
      status();
    });
  }

  function showBanner(changed) {
    if (document.getElementById('gldbBanner')) return;
    const b = el(`<div id="gldbBanner" role="status"><span>ほかの端末で記録が更新されました</span><button type="button">最新にする</button></div>`);
    b.querySelector('button').onclick = () => { b.remove(); refreshNow(); };
    document.body.appendChild(b);
  }

  function status(state) {
    let c = document.getElementById('gldbChip');
    if (!document.body) return;
    if (!c) { c = el('<div id="gldbChip"></div>'); document.body.appendChild(c); }
    let t;
    if (!configured) t = '⚠ 共有の設定がまだです';
    else if (!sb) t = '⚠ サーバーにつながりません（この端末に保存中）';
    else if (!user) t = '未ログイン';
    else if (storageBroken) t = '⚠ この端末に保存できません（ページを閉じると消えます）';
    else if (lastErr) t = '⚠ 共有できていません：' + (lastErr.code ? lastErr.code + ' ' : '') + (lastErr.message || lastErr);
    else if (state === 'sync' || busy) t = '☁ 送信中…';
    else if (Object.keys(pending).length) t = navigator.onLine ? '☁ 送信待ち ' + Object.keys(pending).length + '件' : '📴 オフライン：あとで送ります（' + Object.keys(pending).length + '件）';
    else t = '☁ 共有済み' + (lastOk ? ' ' + lastOk.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '');
    c.innerHTML = '';
    c.appendChild(document.createTextNode(t));
    if (user) {
      const r = el('<button type="button">更新</button>'); r.onclick = refreshNow; c.appendChild(r);
      const o = el('<button type="button">ログアウト</button>');
      o.onclick = async () => {
        if (Object.keys(pending).length && !confirm('まだ送れていない記録があります。ログアウトすると、この端末にだけ残ります。ログアウトしますか？')) return;
        await sb.auth.signOut(); user = null; showLogin(); status();
      };
      c.appendChild(o);
    }
  }

  async function start() {
    const st = document.createElement('style'); st.textContent = css; document.head.appendChild(st);
    if (!configured) { status(); return; }
    if (!window.supabase || !window.supabase.createClient) { status(); return; }   // CDN が読めない：この端末だけで動く
    sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { persistSession: true, autoRefreshToken: true, storage: { getItem: lsGet, setItem: lsSet, removeItem: lsDel } } });
    const { data } = await sb.auth.getSession();
    user = data.session ? data.session.user : null;
    if (!user) { showLogin(); status(); return; }
    status();
    await push();
    await pull('boot');
    setInterval(() => { push(); pull('check'); }, 30000);
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { push(); pull('check'); } });
    window.addEventListener('online', () => { push(); pull('check'); });
    window.addEventListener('offline', () => status());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.GL_DB = { diag: async () => { const { data } = sb ? await sb.auth.getSession() : { data: {} }; return JSON.stringify({ 版: 2, ログイン: user ? user.email : 'なし', 鍵の保存: !!(data && data.session), 保存できない: storageBroken, 共有版の記録: ownKeys().filter(k => k.startsWith(OWN)).length, 送信待ち: Object.keys(pending).length, エラー: lastErr ? (lastErr.code || '') + ' ' + (lastErr.message || lastErr) : 'なし' }); }, push, pull, refreshNow, get pending() { return pending; }, get user() { return user; } };
})();
