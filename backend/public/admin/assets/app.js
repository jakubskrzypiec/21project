/* Panel 21 project — jeden plik, bez zależności. Widoki dobierane po adresie #/… */
'use strict';

/* ----------------------------- narzędzia ----------------------------- */

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const modal = $('#modal');

const esc = (s) =>
  String(s == null ? '' : s).replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/*
 * Sesja jedzie dwoma torami naraz: ciasteczkiem (ustawia je serwer) i tokenem
 * schowanym w przeglądarce. Wystarczy, że dociera którykolwiek — dzięki temu
 * zgubione ciasteczko nie wyrzuca z panelu. Serwer odsyła odnowiony token
 * nagłówkiem, więc zapas nie zestarzeje się w tle.
 */
const TOKEN_KEY = 'p21token';
const czytajToken = () => { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } };
const zapiszToken = (t) => { try { t ? localStorage.setItem(TOKEN_KEY, t) : localStorage.removeItem(TOKEN_KEY); } catch { /* tryb prywatny */ } };

function naglowki(dodatkowe = {}) {
  const t = czytajToken();
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}), ...dodatkowe };
}

function przyjmijOdnowienie(res) {
  const swiezy = res.headers.get('X-Odnowiony-Token');
  if (swiezy) zapiszToken(swiezy);
}

const POWODY_SESJI = {
  wygasla: 'Sesja wygasła po długiej przerwie.',
  zly_podpis: 'Serwer ma inny klucz sesji niż przy Twoim logowaniu (zniknęła baza z kluczem?).',
  brak_ciastka: 'Przeglądarka nie odesłała ani ciasteczka, ani zapasowego tokenu.',
  nie_admin: 'Token nie należy do konta administratora.',
};

/**
 * Pasek zamiast natychmiastowego przerzucenia na ekran logowania. Zostajesz tam,
 * gdzie byłeś, widzisz powód i sam decydujesz, kiedy się przelogować.
 */
function pokazPasekSesji(powod) {
  if ($('#pasekSesji')) return;
  const pasek = document.createElement('div');
  pasek.id = 'pasekSesji';
  pasek.className = 'notice bad';
  pasek.style.cssText = 'position:fixed;left:16px;right:16px;bottom:16px;z-index:60;margin:0';
  pasek.innerHTML = `<strong>Serwer odrzucił sesję.</strong>
    ${esc(POWODY_SESJI[powod] || ('Powód: ' + (powod || 'nieznany')))}
    Nic nie zginęło — zaloguj się ponownie, kiedy Ci wygodnie.
    <span class="row" style="margin-top:10px">
      <button class="btn sm" id="pasekZaloguj">Zaloguj ponownie</button>
      <button class="btn ghost sm" id="pasekZamknij">Zamknij</button>
    </span>`;
  document.body.append(pasek);
  $('#pasekZaloguj').onclick = () => {
    zapiszToken('');
    location.href = '/admin/login' + (powod ? `?powod=${encodeURIComponent(powod)}` : '');
  };
  $('#pasekZamknij').onclick = () => pasek.remove();
}

async function api(path, options = {}) {
  const res = await fetch(`/api/admin${path}`, {
    ...options,
    headers: naglowki(options.headers),
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  przyjmijOdnowienie(res);
  if (res.status === 401) {
    // Nie wyrzucamy z panelu. Wyrzucenie w trakcie pracy gubi to, co robiłeś,
    // i niczego nie tłumaczy — a 401 potrafi przyjść z jednego zepsutego wywołania,
    // podczas gdy reszta sesji jest w porządku. Pokazujemy pasek i decydujesz sam.
    const powod = await res.json().then((d) => d.powod).catch(() => '');
    pokazPasekSesji(powod);
    const e = new Error('Sesja odrzucona przez serwer.');
    e.sesja = true;
    throw e;
  }
  const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Błąd ${res.status}`);
  return data;
}

function toast(message, bad = false) {
  const el = document.createElement('div');
  if (bad) el.className = 'bad';
  el.textContent = message;
  $('#toast').append(el);
  setTimeout(() => el.remove(), 4500);
}

const fmtNum = (n) => new Intl.NumberFormat('pl-PL').format(n || 0);
const fmtMoney = (n, cur = 'PLN') =>
  new Intl.NumberFormat('pl-PL', { style: 'currency', currency: cur, maximumFractionDigits: 0 }).format(n || 0);
const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('pl-PL', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('pl-PL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
const fmtTime = (d) => new Date(d).toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' });
const dayName = (d) => new Date(d).toLocaleDateString('pl-PL', { weekday: 'long', day: 'numeric', month: 'long' });
const relTime = (d) => {
  const diff = (Date.now() - new Date(d)) / 1000;
  if (diff < 60) return 'przed chwilą';
  if (diff < 3600) return `${Math.round(diff / 60)} min temu`;
  if (diff < 86400) return `${Math.round(diff / 3600)} godz. temu`;
  return fmtDate(d);
};

const delta = (n) =>
  n === 0 ? '' : `<span class="delta ${n > 0 ? 'up' : 'down'}">${n > 0 ? '↑' : '↓'} ${Math.abs(n)}%</span>`;

function kpi(value, label, change) {
  return `<div class="card kpi"><div class="value">${value}${change !== undefined ? delta(change) : ''}</div>
    <div class="label">${label}</div></div>`;
}

function chart(points, key = 'views') {
  const max = Math.max(1, ...points.map((p) => p[key]));
  const bars = points
    .map((p) => `<div style="height:${Math.max(2, (p[key] / max) * 100)}%" title="${p.day}: ${p[key]}"></div>`)
    .join('');
  return `<div class="chart">${bars}</div>
    <div class="chartAxis"><span>${points[0]?.day || ''}</span><span>maks. ${max}</span><span>${points.at(-1)?.day || ''}</span></div>`;
}

function table(columns, rows, renderRow) {
  if (!rows.length) return '<div class="empty">Brak danych.</div>';
  return `<div class="tableWrap"><table><thead><tr>${columns.map((c) => `<th>${c}</th>`).join('')}</tr></thead>
    <tbody>${rows.map(renderRow).join('')}</tbody></table></div>`;
}

/* --- Zaznaczanie i kasowanie hurtem ---------------------------------------
   Jeden mechanizm na cały panel. Widok rysuje pole wyboru przy każdej pozycji
   (`pick(id)`), owija listę w `pickGroup(...)`, a po wyrenderowaniu woła
   `bulkWire(...)` z funkcją kasującą pojedynczą pozycję. Kasujemy po kolei
   istniejącymi endpointami — bez nowych tras po stronie serwera. */

const pick = (id) => `<input type="checkbox" class="pick" data-pick="${id}" aria-label="Zaznacz pozycję">`;

/** Owija listę paskiem „zaznacz wszystko / usuń zaznaczone". */
function pickGroup(name, inner) {
  return `<div class="pickGroup" data-pick-group="${name}">
    <div class="bulk">
      <label class="bulk__all"><input type="checkbox" data-pick-all> Zaznacz wszystko</label>
      <span class="bulk__count">nic nie zaznaczono</span>
      <button class="btn ghost sm" data-pick-del disabled>Usuń zaznaczone</button>
    </div>
    ${inner}
  </div>`;
}

/** Podpina zachowanie paska. `del(id)` kasuje jedną pozycję. */
function bulkWire(name, del, { label = 'pozycji', visibleOnly = false } = {}) {
  const grupa = view.querySelector(`[data-pick-group="${name}"]`);
  if (!grupa) return;
  const all = grupa.querySelector('[data-pick-all]');
  const licznik = grupa.querySelector('.bulk__count');
  const btn = grupa.querySelector('[data-pick-del]');
  const boxes = [...grupa.querySelectorAll('[data-pick]')];
  if (!boxes.length) { grupa.querySelector('.bulk').hidden = true; return; }

  const visible = () => boxes.filter(b => !visibleOnly || !b.closest('.pickItem')?.hidden);
  const wybrane = () => visible().filter((b) => b.checked);
  const odswiez = () => {
    if (visibleOnly) boxes.filter(b => b.closest('.pickItem')?.hidden).forEach(b => { b.checked = false; });
    const n = wybrane().length;
    const total = visible().length;
    licznik.textContent = n ? `zaznaczono ${n} z ${total}` : 'nic nie zaznaczono';
    btn.disabled = n === 0;
    all.checked = total > 0 && n === total;
    all.indeterminate = n > 0 && n < total;
    boxes.forEach((b) => (b.closest('tr, .pickItem') || b).classList.toggle('picked', b.checked));
  };

  // Pole wyboru nie może otwierać wątku ani kartki, na której siedzi.
  boxes.forEach((b) => { b.onclick = (e) => { e.stopPropagation(); odswiez(); }; });
  all.onclick = () => { visible().forEach((b) => { b.checked = all.checked; }); odswiez(); };

  btn.onclick = async () => {
    const ids = wybrane().map((b) => b.dataset.pick);
    if (!ids.length) return;
    if (!confirm(`Usunąć ${ids.length} ${label}? Tego nie da się cofnąć.`)) return;
    btn.disabled = true;
    btn.textContent = 'Usuwam…';
    let ok = 0;
    const bledy = [];
    for (const id of ids) {
      try { await del(id); ok += 1; } catch (err) { bledy.push(err.message); }
    }
    toast(bledy.length ? `Usunięto ${ok}, nie udało się ${bledy.length} (${bledy[0]})` : `Usunięto ${ok}.`,
      bledy.length > 0);
    render();
  };

  odswiez();
  return odswiez;
}

function openModal(title, html, onSubmit) {
  modal.innerHTML = `<h3>${esc(title)}</h3><form id="modalForm">${html}
    <div class="row end" style="margin-top:18px">
      <button type="button" class="btn ghost" id="modalCancel">Anuluj</button>
      <button type="submit" class="btn">Zapisz</button>
    </div></form>`;
  modal.showModal();
  $('#modalCancel').onclick = () => modal.close();
  $('#modalForm').onsubmit = async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(e.target).entries());
    try {
      await onSubmit(data);
      modal.close();
    } catch (err) {
      toast(err.message, true);
    }
  };
}

const STATUS_LABEL = {
  new: 'nowy', contacted: 'napisano', replied: 'odpisał', meeting: 'spotkanie',
  won: 'klient', lost: 'przegrany', rejected: 'wypisany',
};
const STATUS_CLASS = { new: 'new', replied: 'ok', meeting: 'ok', won: 'ok', lost: 'bad', rejected: 'bad', contacted: 'warn' };
const scoreTag = (s) =>
  `<span class="tag ${s >= 55 ? 'bad' : s >= 30 ? 'warn' : ''}">${s}/100</span>`;

/* ------------------------------- widoki ------------------------------- */

const views = {};

/* --- Plan dnia ---
   Wszystko z datą w jednym miejscu: Twoje zadania i przypomnienia, spotkania,
   terminy projektów. Na telefonie (ikona na ekranie początkowym) przychodzą
   powiadomienia: przed terminami, o nowych leadach i rano plan na dziś. */

const dzienLokalny = (d = new Date()) => d.toLocaleDateString('sv-SE');
const dodajDzien = (dzien, n) => {
  const [r, m, d] = dzien.split('-').map(Number);
  return dzienLokalny(new Date(r, m - 1, d + n));
};
const czyAplikacja = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const czyIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
let trybPlanu = 'dzis';

const TYP_PLANU = { spotkanie: 'Spotkanie', termin: 'Termin', zadanie: '' };
const krotkaData = (dzien) => `${Number(dzien.slice(8))}.${dzien.slice(5, 7)}`;

/** Jeden wiersz planu. Stuknięcie w treść otwiera edycję, kółko po lewej odhacza. */
function pozycjaPlanu(p) {
  const typ = TYP_PLANU[p.typ] || '';
  const meta = [
    typ && `<span class="pTyp ${p.typ}">${typ}</span>`,
    p.zalegle && `<span class="pTyp zalegle">z ${krotkaData(p.day)}</span>`,
    p.notes && `<span>${esc(String(p.notes).slice(0, 140))}</span>`,
  ].filter(Boolean).join('');
  const tresc = `<span class="pTytul">${esc(p.title)}</span>${meta ? `<span class="pMeta">${meta}</span>` : ''}`;
  return `<div class="pWiersz ${p.typ}${p.done ? ' zrobione' : ''}${p.zalegle ? ' zalegle' : ''}">
    ${p.edytowalne
      ? `<label class="pOdhacz"><input type="checkbox" data-odhacz="${p.planId}" ${p.done ? 'checked' : ''} aria-label="Zrobione"><span></span></label>`
      : `<span class="pZnak ${p.typ}" aria-hidden="true"></span>`}
    <span class="pGodz">${p.time ? esc(p.time) : ''}</span>
    ${p.edytowalne
      ? `<button type="button" class="pTresc" data-edytuj="${p.planId}">${tresc}</button>`
      : p.link ? `<a class="pTresc" href="${esc(p.link)}">${tresc}</a>` : `<span class="pTresc">${tresc}</span>`}
  </div>`;
}


function planModal(prefill = {}, id = null) {
  openModal(id ? 'Edytuj wpis' : 'Nowy wpis w planie', `
    <label class="f">Co masz zrobić<input name="title" required value="${esc(prefill.title || '')}" placeholder="np. Zadzwonić do Dudka"></label>
    <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
      <label class="f">Dzień<input type="date" name="day" required value="${esc(prefill.day || dzienLokalny())}"></label>
      <label class="f">Godzina (przypomnienie)<input type="time" name="time" value="${esc(prefill.time || '')}"></label>
    </div>
    <label class="f">Notatka<textarea name="notes" style="min-height:4.5rem">${esc(prefill.notes || '')}</textarea></label>
    ${id ? '<button type="button" class="btn ghost sm" id="planUsun">Usuń wpis</button>' : ''}`,
    async (data) => {
      const body = { title: data.title, day: data.day, time: data.time || null, notes: data.notes || '' };
      if (id) await api(`/plan/pozycje/${id}`, { method: 'PATCH', body });
      else await api('/plan/pozycje', { method: 'POST', body: { ...body, source: prefill.source, ref: prefill.ref } });
      toast(data.time ? `Zapisano — przypomnę przed ${data.time}.` : 'Zapisano w planie.');
      if (location.hash.startsWith('#/plan')) render();
    });
  const usunBtn = $('#planUsun');
  if (usunBtn) usunBtn.onclick = async () => {
    if (!confirm('Usunąć ten wpis?')) return;
    await api(`/plan/pozycje/${id}`, { method: 'DELETE' });
    modal.close();
    toast('Usunięto.');
    render();
  };
}

const b64NaBajty = (b64) => {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

async function subskrypcjaTegoUrzadzenia() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  const reg = await navigator.serviceWorker.getRegistration('/admin/');
  return reg ? reg.pushManager.getSubscription() : null;
}

async function wlaczPowiadomienia() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    throw new Error(czyIOS() && !czyAplikacja()
      ? 'Na iPhonie najpierw dodaj panel do ekranu początkowego i otwórz go z ikony.'
      : 'Ta przeglądarka nie obsługuje powiadomień push.');
  }
  const zgoda = await Notification.requestPermission();
  if (zgoda !== 'granted') throw new Error('Powiadomienia są zablokowane. Włącz je w Ustawieniach telefonu → Powiadomienia → 21project.');
  const reg = await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' });
  await navigator.serviceWorker.ready;
  const { kluczPubliczny } = await api('/plan/push');
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64NaBajty(kluczPubliczny) });
  await api('/plan/push/subskrypcja', { method: 'POST', body: { subscription: sub.toJSON() } });
}

/** Karta powiadomień: tylko gdy trzeba coś zrobić. Włączone = mały link na dole planu. */
function kartaPowiadomien(maSub) {
  if (maSub) return '';
  if (czyIOS() && !czyAplikacja()) {
    return `<div class="pKarta pInfo"><b>Zrób z panelu aplikację</b>
      <ol><li>W Safari stuknij <b>Udostępnij</b> (kwadrat ze strzałką).</li>
      <li><b>Do ekranu początkowego</b> → <b>Dodaj</b>.</li>
      <li>Otwórz panel z ikony <b>21project</b> i włącz tu powiadomienia.</li></ol></div>`;
  }
  return `<div class="pKarta pInfo"><span>Włącz powiadomienia: przypomnienia, nowe leady i plan na rano.</span>
    <button class="pBtn mocny" type="button" id="pushWlacz">Włącz</button></div>`;
}

views['/plan'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const dzis = dzienLokalny();
  const jutro = dodajDzien(dzis, 1);
  const od = trybPlanu === 'jutro' ? jutro : dzis;
  const doDnia = trybPlanu === 'tydzien' ? dodajDzien(dzis, 6) : od;
  const [d, push, sub] = await Promise.all([
    api(`/plan?od=${od}&do=${doDnia}`),
    api('/plan/push').catch(() => ({ urzadzen: 0 })),
    subskrypcjaTegoUrzadzenia().catch(() => null),
  ]);

  const dni = Object.entries(d.dni);
  const nazwaDnia = (dzien) => (dzien === dzis ? 'Dziś' : dzien === jutro ? 'Jutro' : '') ;
  const sekcjaDnia = ([dzien, lista]) => {
    const otwarte = lista.filter((p) => !p.done).length;
    return `<section class="pDzien">
      <h2>${nazwaDnia(dzien) ? `${nazwaDnia(dzien)} <small>${esc(dayName(dzien))}</small>` : esc(dayName(dzien))}
        ${lista.length ? `<span class="pLicznik">${otwarte}/${lista.length}</span>` : ''}</h2>
      ${lista.length ? lista.map(pozycjaPlanu).join('') : '<p class="pPusto">Nic nie zaplanowane.</p>'}
    </section>`;
  };

  view.innerHTML = `<div class="pPlan">
    <header class="pNaglowek">
      <h1>Plan dnia</h1>
      <p>${esc(dayName(dzis))}</p>
    </header>
    <div class="pZakladki" role="tablist">
      ${[['dzis', 'Dziś'], ['jutro', 'Jutro'], ['tydzien', '7 dni']].map(([k, t]) =>
        `<button type="button" role="tab" class="${trybPlanu === k ? 'aktywna' : ''}" data-tryb="${k}">${t}</button>`).join('')}
    </div>
    ${kartaPowiadomien(Boolean(sub))}
    <form class="pSzybki" id="planSzybki">
      <input name="title" placeholder="Dopisz, np. 14:30 telefon do Sorex" autocomplete="off" enterkeyhint="done" required>
      <button type="submit" aria-label="Dodaj">Dodaj</button>
    </form>
    ${trybPlanu === 'dzis' ? '<div id="asystentBox"><div class="pKarta"><h3>Co dziś zrobić</h3><p class="pPusto">Asystent przegląda leady, wyceny i projekty…</p></div></div>' : ''}
    ${d.googleError && d.googleError !== 'not_connected' ? `<div class="notice warn">Google Calendar: ${esc(d.googleError)}</div>` : ''}
    ${d.zalegle?.length ? `<section class="pDzien pZalegle"><h2>Zaległe <small>zrób albo przenieś na inny dzień</small></h2>${d.zalegle.map(pozycjaPlanu).join('')}</section>` : ''}
    ${dni.map(sekcjaDnia).join('')}
    ${sub ? `<p class="pStopka">Powiadomienia włączone na tym telefonie · <button type="button" class="pLink" id="pushTest">wyślij próbne</button></p>` : ''}
    <button type="button" class="pPlus" id="planNowy" aria-label="Nowy wpis">+</button>
  </div>`;

  $('#planNowy').onclick = () => planModal({ day: od });
  view.querySelectorAll('[data-tryb]').forEach((b) => { b.onclick = () => { trybPlanu = b.dataset.tryb; render(); }; });
  $('#planSzybki').onsubmit = async (e) => {
    e.preventDefault();
    let title = String(new FormData(e.target).get('title') || '').trim();
    let time = null;
    // „14:30 telefon do Sorex” albo „telefon do Sorex 14:30” — godzina z tekstu.
    const naPoczatku = title.match(/^(\d{1,2})[:.](\d{2})\s+(.+)$/);
    const naKoncu = title.match(/^(.+?)\s+(?:o\s+)?(\d{1,2})[:.](\d{2})$/);
    if (naPoczatku) { time = `${naPoczatku[1].padStart(2, '0')}:${naPoczatku[2]}`; title = naPoczatku[3]; }
    else if (naKoncu) { time = `${naKoncu[2].padStart(2, '0')}:${naKoncu[3]}`; title = naKoncu[1]; }
    try {
      await api('/plan/pozycje', { method: 'POST', body: { title, time, day: od } });
      toast(time ? `Dodano — przypomnę przed ${time}.` : 'Dodano do planu.');
      render();
    } catch (err) { toast(err.message, true); }
  };
  view.querySelectorAll('[data-odhacz]').forEach((c) => {
    c.onchange = async () => {
      c.closest('.pWiersz').classList.toggle('zrobione', c.checked);
      try { await api(`/plan/pozycje/${c.dataset.odhacz}`, { method: 'PATCH', body: { done: c.checked } }); }
      catch (err) { toast(err.message, true); c.checked = !c.checked; }
    };
  });
  const wszystkie = [...dni.flatMap(([, l]) => l), ...(d.zalegle || [])];
  view.querySelectorAll('[data-edytuj]').forEach((b) => {
    b.onclick = () => {
      const p = wszystkie.find((x) => String(x.planId) === b.dataset.edytuj);
      if (p) planModal({ title: p.title, day: p.day, time: p.time, notes: p.notes }, p.planId);
    };
  });
  const wlacz = $('#pushWlacz');
  if (wlacz) wlacz.onclick = async () => {
    wlacz.disabled = true;
    try { await wlaczPowiadomienia(); toast('Powiadomienia włączone.'); render(); }
    catch (err) { toast(err.message, true); wlacz.disabled = false; }
  };
  const test = $('#pushTest');
  if (test) test.onclick = async () => {
    try { const r = await api('/plan/push/test', { method: 'POST' }); toast(`Wysłano na ${r.wyslano} z ${r.urzadzen} urządzeń.`); }
    catch (err) { toast(err.message, true); }
  };
  if (trybPlanu === 'dzis') zaladujAsystenta(false);
  odswiezajCo(300, () => !document.activeElement?.matches?.('#planSzybki input'));
};

async function zaladujAsystenta(odswiez) {
  const box = $('#asystentBox');
  if (!box) return;
  try {
    const a = await api(`/plan/asystent${odswiez ? '?odswiez=1' : ''}`);
    if (!$('#asystentBox')) return;
    box.innerHTML = `<div class="pKarta pAsystent">
      <div class="pKartaGora">
        <h3>Co dziś zrobić <span class="pLicznik">${a.lista.length}</span></h3>
        <button class="pLink" type="button" id="asystentOdswiez">Odśwież</button>
      </div>
      ${a.lista.length ? a.lista.map((s) => `<div class="pSug p${s.priorytet}">
          <div class="pSugTresc">
            ${s.link ? `<a href="${esc(s.link)}">${esc(s.tytul)}</a>` : `<b>${esc(s.tytul)}</b>`}
            <p>${esc(s.powod)}</p>
          </div>
          <div class="pSugAkcje">
            <button class="pBtn" type="button" data-sug-dodaj="${esc(s.klucz)}">+ Do planu</button>
            <button class="pBtn cichy" type="button" data-sug-odrzuc="${esc(s.klucz)}">Pomiń</button>
          </div>
        </div>`).join('')
        : '<p class="pPusto">Na dziś nic pilnego — leady obsłużone, terminy pod kontrolą.</p>'}
      <p class="pStopka">${a.ai ? 'Ułożone przez AI' : 'Wyliczone z leadów, wycen i projektów'} · ${relTime(a.ts)}</p>
    </div>`;
    $('#asystentOdswiez').onclick = () => { box.querySelector('.pAsystent').style.opacity = '.5'; zaladujAsystenta(true); };
    box.querySelectorAll('[data-sug-dodaj]').forEach((b) => {
      b.onclick = async () => {
        const s = a.lista.find((x) => x.klucz === b.dataset.sugDodaj);
        try {
          await api('/plan/asystent/dodaj', { method: 'POST', body: { klucz: s.klucz, tytul: s.tytul, powod: s.powod } });
          toast('Dodano do planu na dziś.');
          render();
        } catch (err) { toast(err.message, true); }
      };
    });
    box.querySelectorAll('[data-sug-odrzuc]').forEach((b) => {
      b.onclick = async () => {
        b.closest('.pSug').remove();
        try { await api('/plan/asystent/odrzuc', { method: 'POST', body: { klucz: b.dataset.sugOdrzuc } }); } catch { /* nic */ }
      };
    });
  } catch (err) {
    box.innerHTML = `<div class="notice warn">Asystent: ${esc(err.message)}</div>`;
  }
}


/* --- Pulpit --- */
/**
 * Panel wylogowuje i rozłącza Google z jednego powodu naraz: hosting kasuje
 * katalog z bazą przy wdrożeniu, a razem z nią klucz podpisujący sesje i token
 * Google. Licznik uruchomień to rozstrzyga — na trwałym dysku rośnie.
 */
function bannerDysku(s) {
  if (!s) return '';
  // Licznik większy od jednego to dowód, że katalog przetrwał restart — wtedy nie ma o czym mówić.
  if (s.liczbaStartow > 1) return '';

  // Klucz w zmiennych środowiskowych ratuje same zalogowania, ale nie dane.
  // Token Google, leady, projekty i notatki nadal leżą w bazie na dysku.
  if (s.kluczZEnv) {
    return `<div class="notice warn">
      <strong>Sprawdź, czy dysk na dane jest trwały.</strong>
      Klucz sesji jest ustawiony na stałe, więc wylogowywanie masz już z głowy.
      Ale baza wystartowała jako pusta — jeśli powtórzy się to po następnym wdrożeniu,
      znaczy że katalog z danymi jest kasowany razem z kontenerem, a wtedy przy każdej
      aktualizacji tracisz leady, projekty, notatki i połączenie z Google.<br>
      Na hostingu dysk ma być podmontowany dokładnie pod <code>/app/data</code>.
      Jeśli już jest, ten komunikat zniknie sam po najbliższym restarcie.
    </div>`;
  }

  return `<div class="notice bad">
    <strong>Panel może Cię wylogowywać przy każdym wdrożeniu.</strong>
    Baza na serwerze jest świeża (pierwsze uruchomienie), a klucz sesji nie jest
    ustawiony na stałe w zmiennych środowiskowych — więc przy restarcie losuje się
    nowy i wszystkie zalogowania przestają być ważne. Tą samą drogą znika token
    Google, stąd „konto niepołączone" i pusta Poczta.<br>
    Dwie rzeczy do zrobienia na hostingu: podmontuj trwały dysk pod
    <code>/app/data</code> i ustaw zmienną <code>JWT_SECRET</code> na stałą,
    losową wartość (co najmniej 32 znaki).
  </div>`;
}

/** Polska odmiana przez liczbę: 1 zapytanie, 2 zapytania, 5 zapytań. */
function odmien(n, jeden, kilka, wiele) {
  const d = n % 10, s = n % 100;
  if (n === 1) return jeden;
  if (d >= 2 && d <= 4 && (s < 12 || s > 14)) return kilka;
  return wiele;
}

/**
 * Formularz milczy z dwóch różnych powodów i pulpit musi je rozdzielić:
 * albo nikt nie wysłał zapytania (wtedy nie ma czego naprawiać), albo zapytanie
 * przyszło, ale powiadomienie na maila nie wyszło. Bez tego jedyny sygnał
 * „coś nie działa" był schowany w Ustawieniach, których nikt nie otwiera.
 */
function bannerFormularza(f) {
  if (!f) return '';
  const ostatnie = f.ostatni
    ? `Ostatnie zapytanie: <strong>${esc(f.ostatni.name || 'bez nazwy')}</strong>,
       ${fmtDateTime(f.ostatni.created_at)} (<a href="#/leady/${f.ostatni.id}">otwórz</a>).`
    : 'Z formularza nie przyszło jeszcze żadne zapytanie.';

  if (f.blad?.error) {
    return `<div class="notice bad">
      <strong>Powiadomienie z formularza nie doszło na maila.</strong>
      Ostatnia nieudana próba: ${fmtDateTime(f.blad.ts)} — ${esc(f.blad.error)}<br>
      Same zapytania są zapisane w <a href="#/leady">Leadach</a>, więc nic nie przepadło.
      Najczęstsza przyczyna to wygasłe połączenie z Google —
      <a href="#/ustawienia">połącz konto ponownie</a> i wyślij próbną wiadomość.<br>
      ${ostatnie}
    </div>`;
  }
  if (!f.ostatni) {
    return `<div class="notice warn">
      <strong>Formularz nie dostał jeszcze żadnego zapytania.</strong>
      To nie musi znaczyć awarii — przy obecnym ruchu bywa cicho.
      Żeby sprawdzić samą drogę wysyłki, wejdź w <a href="#/ustawienia">Ustawienia</a>
      i kliknij „Wyślij próbną wiadomość".
    </div>`;
  }
  const opis = (n) => `${n} ${odmien(n, 'zapytanie', 'zapytania', 'zapytań')}`;
  return `<p class="sub" style="margin-top:-6px">Formularz działa — ${opis(f.w7dni)} w ciągu 7 dni,
    ${opis(f.w30dni)} w ciągu 30 dni. ${ostatnie}</p>`;
}

/**
 * Opinie w wizytówce Google są jedyną dźwignią lokalnego pakietu, na którą kod nie ma
 * wpływu — dlatego panel po prostu pilnuje, żeby o nie poprosić. Najlepszy moment to
 * kilka dni po oddaniu projektu, kiedy klient jeszcze pamięta, jak to szło.
 */
function wiadomoscOOpinie(projekt, link) {
  const klient = (projekt.client || '').split(' ')[0];
  return `Cześć${klient ? ' ' + klient : ''},\n\n`
    + `mam nadzieję, że strona sprawdza się w praktyce. Mam do Ciebie jedną prośbę: `
    + `jeśli współpraca była w porządku, będę bardzo wdzięczny za krótką opinię w Google. `
    + `Dla jednoosobowej firmy takiej jak moja to naprawdę duża różnica.\n\n`
    + (link ? `Zajmie to minutę: ${link}\n\n` : `Wyślę Ci link, wystarczy że dasz znać.\n\n`)
    + `Dzięki i odzywaj się śmiało, gdyby coś było potrzebne.\n\nJakub`;
}

function kartaOpinii(o) {
  if (!o) return '';
  if (!o.oddane) return '';
  const naglowek = `<div class="row" style="justify-content:space-between;align-items:baseline">
      <h3 style="margin:0">Opinie od klientów</h3>
      <span class="muted small">${o.zebrane} z ${o.oddane} oddanych projektów</span></div>`;

  if (!o.czekaja.length) {
    return `<div class="card" style="margin-top:1px">${naglowek}
      <p class="muted small" style="margin-top:12px">Nikogo nie trzeba teraz prosić — wszystkie oddane
      projekty są już oznaczone. Panel przypomni sam trzy dni po zamknięciu kolejnego.</p></div>`;
  }

  const brakLinku = !o.linkOpinii ? `<div class="notice warn" style="margin-top:12px">
      Nie masz zapisanego adresu do wystawiania opinii. Wklej go w
      <a href="#/ustawienia">Ustawieniach</a>, a trafi prosto do gotowej wiadomości.</div>` : '';

  const pozycje = o.czekaja.map((p) => `<div class="event" data-opinia="${p.id}">
      <time>${fmtDate(p.updated_at)}</time>
      <div style="flex:1">
        <a href="#/projekty/${p.id}"><strong>${esc(p.name)}</strong></a>
        ${p.client ? `<br><span class="muted small">${esc(p.client)}</span>` : ''}
        <div class="row" style="margin-top:8px;gap:8px;flex-wrap:wrap">
          <button class="btn sm" data-kopiuj="${p.id}">Skopiuj wiadomość</button>
          <button class="btn ghost sm" data-stan="poproszona" data-pid="${p.id}">Poproszono</button>
          <button class="btn ghost sm" data-stan="otrzymana" data-pid="${p.id}">Mam opinię</button>
          <button class="btn ghost sm" data-stan="odmowa" data-pid="${p.id}">Odpuszczam</button>
        </div>
      </div></div>`).join('');

  return `<div class="card" style="margin-top:1px">${naglowek}
    <p class="muted small" style="margin:10px 0 4px">Te projekty są oddane i nikt jeszcze nie był proszony o opinię.</p>
    ${brakLinku}${pozycje}</div>`;
}

function wireOpinie(o) {
  if (!o || !o.czekaja?.length) return;
  const wgId = (id) => o.czekaja.find((p) => String(p.id) === String(id));

  view.querySelectorAll('[data-kopiuj]').forEach((b) => {
    b.onclick = async () => {
      const tekst = wiadomoscOOpinie(wgId(b.dataset.kopiuj), o.linkOpinii);
      try {
        await navigator.clipboard.writeText(tekst);
        toast('Wiadomość skopiowana — wklej ją klientowi.');
      } catch {
        // Schowek bywa zablokowany poza HTTPS albo bez zgody — wtedy pokazujemy tekst do ręcznego zaznaczenia.
        openModal('Wiadomość do klienta',
          `<label class="f">Skopiuj i wyślij<textarea class="inp" name="tresc" style="min-height:11rem">${esc(tekst)}</textarea></label>`,
          () => {});
      }
    };
  });

  view.querySelectorAll('[data-stan]').forEach((b) => {
    b.onclick = async () => {
      const stan = b.dataset.stan;
      const dalej = async (tresc) => {
        await api(`/projects/${b.dataset.pid}/opinia`, { method: 'POST', body: { status: stan, tresc } });
        toast(stan === 'otrzymana' ? 'Zapisane — prześlij mi tę opinię, wrzucę ją na stronę.' : 'Zapisane.');
        render();
      };
      if (stan !== 'otrzymana') return dalej(null);
      openModal('Treść opinii',
        '<label class="f">Wklej, co napisał klient<textarea class="inp" name="tresc" style="min-height:8rem" '
        + 'placeholder="Pełna treść opinii — przyda się na stronie."></textarea></label>',
        (dane) => dalej(dane.tresc));
    };
  });
}

views['/pulpit'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const d = await api('/dashboard');
  const t = d.traffic;
  const g = d.integrations.google;

  const mailCard = d.mail?.error
    ? `<div class="notice warn">Poczta niepodłączona. <a href="#/ustawienia">Połącz konto Google</a>, żeby widzieć maile tutaj.</div>`
    : `<div class="row"><strong style="font-size:1.6rem">${fmtNum(d.mail.unread)}</strong>
       <span class="muted small">nieprzeczytanych z ${fmtNum(d.mail.total)} w skrzynce</span></div>
       <div class="row" style="margin-top:14px"><a class="btn ghost sm" href="#/poczta">Otwórz pocztę</a></div>`;

  view.innerHTML = `
    <h1 class="page">Pulpit</h1>
    <p class="sub">Ostatnie 30 dni · aktualizacja ${fmtDateTime(new Date())}${
      d.serwer?.wersja ? ` · wersja na serwerze <code>${esc(d.serwer.wersja)}</code>` : ''}</p>
    ${bannerFormularza(d.formularz)}
    ${bannerDysku(d.serwer)}

    <div class="grid g4">
      ${kpi(fmtNum(t.visitors), 'użytkowników', t.change.visitors)}
      ${kpi(fmtNum(t.views), 'odsłon', t.change.views)}
      ${kpi(`${t.conversionRate}%`, `konwersji (${t.conversions} realnych kontaktów)`)}
      ${kpi(`${d.live.online}`, 'osób na stronie teraz')}
    </div>

    <div class="card" style="margin-top:1px">
      <h3>Ruch dzień po dniu</h3>
      ${chart(d.timeseries)}
    </div>

    <div class="grid g3" style="margin-top:1px">
      <div class="card">
        <h3>Skrzynka</h3>
        ${mailCard}
      </div>
      <div class="card">
        <h3>Nadchodzące spotkania</h3>
        ${d.meetings.events.length
          ? d.meetings.events.map((e) => `<div class="event"><time>${fmtDateTime(e.starts_at)}</time>
              <div><strong>${esc(e.title)}</strong>${e.location ? `<br><span class="muted small">${esc(e.location)}</span>` : ''}</div></div>`).join('')
          : `<div class="empty">Nic nie zaplanowane. <a href="#/kalendarz">Dodaj spotkanie</a></div>`}
      </div>
      <div class="card">
        <h3>Projekty w toku (${d.projects.active})</h3>
        ${d.projects.list.length
          ? d.projects.list.map((p) => `<div class="event"><time>${p.deadline ? fmtDate(p.deadline) : '—'}</time>
              <div><a href="#/projekty/${p.id}"><strong>${esc(p.name)}</strong></a>
              <span class="tag">${esc(p.status)}</span></div></div>`).join('')
          : `<div class="empty">Brak aktywnych projektów. <a href="#/projekty">Dodaj projekt</a></div>`}
        ${d.projects.overdue ? `<div class="notice warn" style="margin-top:14px">${d.projects.overdue} projekt(y) po terminie.</div>` : ''}
      </div>
    </div>

    <div class="grid g2" style="margin-top:1px">
      <div class="card">
        <h3>Najgorętsze leady</h3>
        ${table(['Firma', 'Potencjał', 'Status'], d.leads.hot, (l) => `<tr>
          <td><a href="#/leady/${l.id}">${esc(l.company || l.domain || '—')}</a><br>
            <span class="muted small">${esc(l.email || l.domain || '')}</span></td>
          <td>${scoreTag(l.score)}</td>
          <td><span class="tag ${STATUS_CLASS[l.status] || ''}">${STATUS_LABEL[l.status] || l.status}</span></td></tr>`)}
        <p class="muted small" style="margin-top:14px">${d.leads.newThisWeek} nowych w tym tygodniu.</p>
      </div>
      <div class="card">
        <h3>Najczęściej odwiedzane strony</h3>
        ${table(['Adres', 'Odsłony', 'Śr. czas'], d.top.pages.slice(0, 8), (p) => `<tr>
          <td>${esc(p.path)}</td><td>${fmtNum(p.views)}</td><td>${p.avg_seconds}s</td></tr>`)}
      </div>
    </div>

    ${kartaOpinii(d.opinie)}

    ${!g.connected ? `<div class="notice info" style="margin-top:18px">
      Konto Google nie jest połączone — poczta, kalendarz i wysyłka są nieaktywne.
      <a href="#/ustawienia">Połącz teraz</a>.</div>` : ''}
  `;

  wireOpinie(d.opinie);

  if (!d.mail?.error && d.mail?.unread) {
    const b = $('#badgeMail');
    b.textContent = d.mail.unread;
    b.hidden = false;
  }

  odswiezajCo(120);
};

/* --- Ruch --- */
views['/ruch'] = async () => {
  const days = Number(new URLSearchParams(location.hash.split('?')[1]).get('days')) || 30;
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const [s, ts, b, live] = await Promise.all([
    api(`/analytics/summary?days=${days}`),
    api(`/analytics/timeseries?days=${days}`),
    api(`/analytics/breakdown?days=${days}`),
    api('/analytics/live?minutes=30'),
  ]);

  const list = (rows, keyName, valueName, label) =>
    table([label, 'Odsłony'], rows, (r) => `<tr><td>${esc(r[keyName] ?? r.name ?? '—')}</td><td>${fmtNum(r[valueName] ?? r.views ?? r.n)}</td></tr>`);

  view.innerHTML = `
    <h1 class="page">Ruch na stronie</h1>
    <p class="sub">Dane zbierane własnym licznikiem — bez ciasteczek i bez zewnętrznych narzędzi.</p>

    <div class="row" style="margin-bottom:18px">
      ${[7, 30, 90, 365].map((d) => `<a class="btn ${d === days ? '' : 'ghost'} sm" href="#/ruch?days=${d}">${d} dni</a>`).join('')}
    </div>

    <div class="grid g4">
      ${kpi(fmtNum(s.visitors), 'użytkowników', s.change.visitors)}
      ${kpi(fmtNum(s.views), 'odsłon', s.change.views)}
      ${kpi(fmtNum(s.sessions), 'sesji')}
      ${kpi(`${s.avgSeconds}s`, 'średni czas na stronie')}
      ${kpi(`${s.bounceRate}%`, 'odrzuceń (jedna podstrona)')}
      ${kpi(`${s.conversionRate}%`, `konwersji — ${s.conversions} realnych kontaktów`)}
    </div>

    <div class="card" style="margin-top:1px"><h3>Odsłony dzień po dniu</h3>${chart(ts)}</div>

    <div class="grid g2" style="margin-top:1px">
      <div class="card"><h3>Podstrony</h3>
        ${table(['Adres', 'Odsłony', 'Sesje', 'Śr. czas'], b.pages, (p) => `<tr>
          <td>${esc(p.path)}</td><td>${fmtNum(p.views)}</td><td>${fmtNum(p.sessions)}</td><td>${p.avg_seconds}s</td></tr>`)}
      </div>
      <div class="card"><h3>Skąd przychodzą</h3>${list(b.referrers, 'source', 'views', 'Źródło')}</div>
      <div class="card"><h3>Urządzenia</h3>${list(b.devices, 'name', 'views', 'Typ')}</div>
      <div class="card"><h3>Przeglądarki</h3>${list(b.browsers, 'name', 'views', 'Przeglądarka')}</div>
      <div class="card"><h3>Zdarzenia (contact_click = wejście w Kontakt; form_submit, phone_click, mail_click = konwersje)</h3>${list(b.events, 'name', 'n', 'Zdarzenie')}</div>
      <div class="card"><h3>Kampanie UTM</h3>
        ${b.campaigns.length ? table(['Kampania', 'Źródło', 'Odsłony'], b.campaigns, (c) =>
          `<tr><td>${esc(c.campaign)}</td><td>${esc(c.source)}</td><td>${fmtNum(c.views)}</td></tr>`)
        : '<div class="empty">Brak ruchu z oznaczonych kampanii.</div>'}
      </div>
    </div>

    <h2 class="sec">Na żywo — ostatnie 30 minut (${live.online} os.)</h2>
    <div class="card">
      ${table(['Kiedy', 'Podstrona', 'Źródło', 'Urządzenie'], live.recent, (r) => `<tr>
        <td>${relTime(r.ts)}</td><td>${esc(r.path)}</td>
        <td>${esc(r.referrer_host || 'bezpośrednio')}</td><td>${esc(r.device)}</td></tr>`)}
    </div>`;

  odswiezajCo(120);
};

/* --- Kampania Meta (FB + IG) --- */
const STATUS_META = {
  ACTIVE: ['aktywna', 'ok'], PAUSED: ['wstrzymana', 'warn'], IN_PROCESS: ['w weryfikacji', 'warn'],
  PENDING_REVIEW: ['w weryfikacji', 'warn'], WITH_ISSUES: ['problem', 'bad'], DISAPPROVED: ['odrzucona', 'bad'],
  CAMPAIGN_PAUSED: ['kampania wstrzymana', 'warn'], ADSET_PAUSED: ['zestaw wstrzymany', 'warn'], ARCHIVED: ['zakończona', ''],
};
const statusMeta = (s) => {
  const [txt, cls] = STATUS_META[s] || [s ? s.toLowerCase() : '—', ''];
  return `<span class="tag ${cls}">${esc(txt)}</span>`;
};
const zlGr = (n) => (n == null ? '—' : `${new Intl.NumberFormat('pl-PL', { maximumFractionDigits: 2, minimumFractionDigits: 2 }).format(n)} zł`);

/** Krótka ocena w jednym zdaniu, żeby nie trzeba było czytać tabel. */
function ocenaKampanii(d) {
  const r = d.razem;
  if (!r || r.wydane < 1) return ['info', 'Kampania jeszcze nic nie wydała — Meta zwykle startuje po weryfikacji reklam (od kilku minut do kilku godzin).'];
  if (d.tempo.minelo < 4) return ['info', `Faza uczenia (dzień ${d.tempo.minelo}). Przez pierwsze 4–5 dni nic nie zmieniaj — liczby dopiero się układają.`];
  if (!r.leady && r.wydane >= 150) return ['bad', `Wydane ${zlGr(r.wydane)} i ani jednego leada. Sprawdź reklamy z najniższym CTR i rozważ wyłączenie najsłabszej.`];
  if (r.kosztLeada != null && r.kosztLeada > d.celKosztuLeada * 1.5) return ['warn', `Lead kosztuje ${zlGr(r.kosztLeada)} — drożej niż cel ${zlGr(d.celKosztuLeada)}. Wyłącz reklamę z najwyższym kosztem leada.`];
  if (r.kosztLeada != null && r.kosztLeada <= d.celKosztuLeada) return ['ok', `Dobrze: lead po ${zlGr(r.kosztLeada)} (cel ≤ ${zlGr(d.celKosztuLeada)}). Dzwoń do każdego w ciągu godziny.`];
  return ['info', 'Kampania działa. Pilnuj kosztu leada i szybkiego kontaktu z każdym zgłoszeniem.'];
}

/** Leady z formularza Meta — z danymi do kontaktu, najnowsze na górze. */
/** Zakończone kampanie: wynik w jednej linijce i ich leady (etap i notatka zapisują się tak samo). */
function poprzednieKampanie(d) {
  const lista = d.poprzednie || [];
  if (!lista.length) return '';
  const statusy = d.statusy || Object.keys(ETAP_LEADA);
  return `<h2 class="sec">Poprzednie kampanie</h2>${lista.map((k) => {
    if (k.blad) return `<div class="notice warn">${esc(k.nazwa)}: nie udało się pobrać danych z Meta (${esc(k.blad)}).</div>`;
    const r = k.razem;
    const daty = k.start ? ` · ${fmtDate(k.start)} – ${fmtDate(k.koniec)}` : '';
    return `<details class="card" style="margin-bottom:12px">
      <summary style="cursor:pointer"><b>${esc(k.nazwa.replace(/^21P_/, ''))}</b>${daty}<br>
        <span class="sub">${fmtNum(r.leady)} leadów · koszt leada ${zlGr(r.kosztLeada)} · wydane ${zlGr(r.wydane)} · zasięg ${fmtNum(r.zasieg)}</span></summary>
      ${k.leadyBlad ? `<div class="notice warn" style="margin-top:12px">Meta nie oddała danych kontaktowych: ${esc(k.leadyBlad)}</div>`
        : `<div class="grid g3" style="margin-top:14px">${k.leady.map((l) => karteczkaLeada(l, statusy)).join('') || '<div class="empty">Brak leadów.</div>'}</div>`}
    </details>`;
  }).join('')}`;
}

function tabelaLeadow(d) {
  const naglowek = `<h2 class="sec">Leady z formularza (${fmtNum((d.leady || []).length)})</h2>`;
  if (d.leadyBlad) {
    return `${naglowek}<div class="notice warn">
      Liczby kampanii działają, ale Meta nie oddała danych kontaktowych: ${esc(d.leadyBlad)}<br>
      Token w Railway (<b>META_ACCESS_TOKEN</b>) potrzebuje uprawnienia <code>leads_retrieval</code> i dostępu do strony 21project.
      Do tego czasu dane są w <a href="${esc(d.linkLeadow)}" target="_blank" rel="noopener">Leadach w Meta</a>.</div>`;
  }
  if (!d.leady?.length) return `${naglowek}<div class="card"><div class="empty">Jeszcze nikt nie wypełnił formularza.</div></div>`;
  const statusy = d.statusy || Object.keys(ETAP_LEADA);
  const ile = (s) => d.leady.filter((l) => (l.status || 'nowy') === s).length;
  const filtry = `<div class="row" id="leadFiltry" style="margin-bottom:14px;flex-wrap:wrap;gap:8px">
    <button class="btn sm" type="button" data-filtr="">Wszystkie (${d.leady.length})</button>
    ${statusy.filter(ile).map((s) => `<button class="btn ghost sm" type="button" data-filtr="${s}">${esc(ETAP_LEADA[s]?.[0] || s)} (${ile(s)})</button>`).join('')}
  </div>`;
  return `${naglowek}${filtry}<div class="grid g3" id="leadKarty">${d.leady.map((l) => karteczkaLeada(l, statusy)).join('')}</div>`;
}

/** Etapy pracy z leadem: [etykieta, kolor znacznika]. */
const ETAP_LEADA = {
  nowy: ['Nowy — zadzwoń', 'new'], nie_odbiera: ['Nie odbiera', 'warn'], zadzwoniono: ['Rozmowa była', ''],
  spotkanie: ['Spotkanie umówione', 'ok'], wycena: ['Wycena wysłana', 'ok'], klient: ['Klient ✓', 'ok'], odpada: ['Odpada', 'bad'],
};

function karteczkaLeada(l, statusy) {
  const swiezy = Date.now() - new Date(l.kiedy) < 86400000;
  const [etykieta, kolor] = ETAP_LEADA[l.status] || ETAP_LEADA.nowy;
  const link = (u) => (/^https?:/i.test(u) ? u : `https://${u}`);
  const wiersz = (label, html) => (html ? `<div style="margin-top:6px"><span class="sub">${label}:</span> ${html}</div>` : '');
  return `<div class="card leadCard" data-lead="${esc(l.id)}" data-status="${esc(l.status || 'nowy')}">
    <div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px">
      <h3 style="margin:0">${esc(l.imie || 'Bez imienia')}</h3>
      <span class="tag ${kolor}" data-etykieta>${esc(etykieta)}</span>
    </div>
    <div class="sub" style="margin-top:4px">${swiezy ? '<b>nowy</b> · ' : ''}${fmtDateTime(l.kiedy)} · ${esc(l.reklama.replace(/^21P_/, ''))}</div>
    ${wiersz('Telefon', l.telefon ? `<a href="tel:${esc(l.telefon.replace(/\s/g, ''))}">${esc(l.telefon)}</a>` : '')}
    ${wiersz('E-mail', l.email ? `<a href="mailto:${esc(l.email)}">${esc(l.email)}</a>` : '')}
    ${wiersz('Zajmuje się', esc(l.zawod))}
    ${wiersz('Strona www', esc(l.maStrone))}
    ${wiersz('Portfolio', l.strona ? `<a href="${esc(link(l.strona))}" target="_blank" rel="noopener">${esc(l.strona)}</a>` : '')}
    ${l.inne.map((x) => wiersz(esc(x.pytanie), esc(x.odpowiedz))).join('')}
    <label class="f" style="margin:14px 0 8px">Etap
      <select data-pole="status">${statusy.map((s) => `<option value="${s}" ${s === (l.status || 'nowy') ? 'selected' : ''}>${esc(ETAP_LEADA[s]?.[0] || s)}</option>`).join('')}</select>
    </label>
    <label class="f" style="margin:0">Notatka
      <textarea data-pole="notatka" style="min-height:90px" placeholder="np. dzwonić po 16, chce stronę + SEO, wycena 4500 zł">${esc(l.notatka || '')}</textarea>
    </label>
    <div class="row" style="justify-content:space-between;margin-top:8px">
      <span class="sub" data-zapis>${l.notatkaZmieniona ? `zapisano ${relTime(l.notatkaZmieniona)}` : ''}</span>
      <span class="row" style="gap:6px">
        <button class="btn ghost sm" type="button" data-zaplanuj data-imie="${esc(l.imie || '')}" data-tel="${esc(l.telefon || '')}">Zaplanuj</button>
        <button class="btn sm" type="button" data-zapisz>Zapisz notatkę</button>
      </span>
    </div>
  </div>`;
}

/** Zapis statusu od razu po zmianie, notatki — przyciskiem albo po wyjściu z pola. */
function wireKarteczki() {
  const zapisz = async (karta, body) => {
    const info = karta.querySelector('[data-zapis]');
    info.textContent = 'zapisuję…';
    try {
      await api(`/kampania/leady/${karta.dataset.lead}`, { method: 'PATCH', body });
      info.textContent = 'zapisano przed chwilą';
      karta.dataset.notatkaZapisana = karta.querySelector('[data-pole="notatka"]').value;
    } catch (err) {
      info.textContent = 'nie zapisano';
      toast(err.message, true);
    }
  };
  document.querySelectorAll('.leadCard').forEach((karta) => {
    const pole = karta.querySelector('[data-pole="notatka"]');
    karta.dataset.notatkaZapisana = pole.value;
    karta.querySelector('[data-pole="status"]').onchange = (e) => {
      const [txt, kolor] = ETAP_LEADA[e.target.value] || ETAP_LEADA.nowy;
      const tag = karta.querySelector('[data-etykieta]');
      tag.textContent = txt;
      tag.className = `tag ${kolor}`;
      karta.dataset.status = e.target.value;
      zapisz(karta, { status: e.target.value });
    };
    karta.querySelector('[data-zapisz]').onclick = () => zapisz(karta, { notatka: pole.value });
    // Termin przy leadzie → wpis w planie dnia z przypomnieniem na telefon.
    const plan = karta.querySelector('[data-zaplanuj]');
    plan.onclick = () => planModal({
      title: `Zadzwonić: ${plan.dataset.imie || 'lead z reklamy'}`,
      notes: [plan.dataset.tel, pole.value].filter(Boolean).join(' · '),
      day: dodajDzien(dzienLokalny(), 1), time: '10:00', source: 'lead', ref: `meta:${karta.dataset.lead}`,
    });
    pole.onblur = () => { if (pole.value !== karta.dataset.notatkaZapisana) zapisz(karta, { notatka: pole.value }); };
  });
  document.querySelectorAll('#leadFiltry [data-filtr]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#leadFiltry [data-filtr]').forEach((x) => x.classList.toggle('ghost', x !== b));
      document.querySelectorAll('.leadCard').forEach((k) => {
        k.style.display = !b.dataset.filtr || k.dataset.status === b.dataset.filtr ? '' : 'none';
      });
    };
  });
}

views['/kampania'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const odswiez = new URLSearchParams(location.hash.split('?')[1] || '').get('odswiez') === '1';
  const d = await api(`/kampania${odswiez ? '?odswiez=1' : ''}`);
  const t = d.tempo;

  const naglowek = `
    <h1 class="page">Kampania</h1>
    <p class="sub">${esc(d.nazwa)} · Facebook + Instagram · ${fmtDate(d.start)} – ${fmtDate(d.koniec)}</p>
    <div class="row" style="margin-bottom:18px">
      <a class="btn sm" href="${esc(d.linkMenedzera)}" target="_blank" rel="noopener">Menedżer reklam</a>
      <a class="btn ghost sm" href="${esc(d.linkLeadow)}" target="_blank" rel="noopener">Leady w Meta</a>
      ${d.polaczono ? '<a class="btn ghost sm" href="#/kampania?odswiez=1">Odśwież dane</a>' : ''}
    </div>`;

  if (!d.polaczono) {
    const dniKampanii = Math.max(1, Math.round((new Date(d.koniec) - new Date(d.start)) / 86400000) + 1);
    view.innerHTML = `${naglowek}
      <div class="notice warn">
        Panel nie jest jeszcze połączony z Meta, więc nie widać wydatków ani leadów.
        W Railway → zmienne serwisu dodaj <b>META_ACCESS_TOKEN</b> (token z uprawnieniem <code>ads_read</code>,
        najlepiej token użytkownika systemowego z Business Managera) i zrób redeploy.
      </div>
      <div class="grid g4">
        ${kpi(zlGr(d.budzet), 'budżet całkowity (twardy limit)')}
        ${kpi(fmtNum(t.zostaloDni), 'dni do końca kampanii')}
        ${kpi(zlGr(d.budzet / dniKampanii), 'planowo dziennie')}
        ${kpi(`≤ ${zlGr(d.celKosztuLeada)}`, 'cel: koszt jednego leada')}
      </div>
      <div class="card" style="margin-top:1px"><h3>Co robić z leadami</h3>
        <p>Każdy lead: telefon lub SMS w ciągu godziny, koncepcja pierwszego ekranu w 24–48 h, przypomnienie po 2 i 5 dniach.</p>
      </div>`;
    return;
  }

  const r = d.razem;
  const [poziom, zdanie] = ocenaKampanii(d);
  view.innerHTML = `${naglowek}
    <div class="notice ${poziom === 'ok' ? 'info' : poziom}">${esc(zdanie)}</div>

    <div class="grid g4">
      ${kpi(fmtNum(r.leady), 'leadów z formularza')}
      ${kpi(zlGr(r.kosztLeada), `koszt leada (cel ≤ ${zlGr(d.celKosztuLeada)})`)}
      ${kpi(zlGr(r.wydane), `wydane z ${zlGr(d.budzet)}`)}
      ${kpi(fmtNum(t.zostaloDni), 'dni do końca')}
      ${kpi(`${r.ctr.toFixed(2)}%`, 'CTR (kliknięcia w link)')}
      ${kpi(zlGr(r.cpm), 'koszt 1000 wyświetleń (CPM)')}
      ${kpi(fmtNum(r.zasieg), 'osób zobaczyło reklamę')}
      ${kpi(statusMeta(d.status), 'status kampanii')}
    </div>

    ${tabelaLeadow(d)}
    ${poprzednieKampanie(d)}

    <div class="card" style="margin-top:1px">
      <h3>Budżet: ${zlGr(r.wydane)} z ${zlGr(d.budzet)} (${Math.round(t.procentBudzetu)}%)</h3>
      <div class="bar"><i style="width:${t.procentBudzetu}%"></i></div>
      <p class="sub" style="margin-top:10px">Średnio ${zlGr(t.srednioDziennie)} dziennie · zostało ${zlGr(t.zostaloBudzetu)} na ${t.zostaloDni} dni.</p>
    </div>

    <div class="card" style="margin-top:1px"><h3>Wydatki dzień po dniu</h3>
      ${d.dni.length ? chart(d.dni, 'wydane') : '<div class="empty">Jeszcze brak danych dziennych.</div>'}
    </div>

    <h2 class="sec">Reklamy</h2>
    <div class="card">
      ${table(['Reklama', 'Status', 'Wydane', 'Leady', 'Koszt leada', 'CTR', 'CPM'], d.reklamy, (a) => `<tr>
        <td>${esc(a.nazwa)}</td><td>${statusMeta(a.status)}</td><td>${zlGr(a.wydane)}</td>
        <td>${fmtNum(a.leady)}</td><td>${zlGr(a.kosztLeada)}</td><td>${a.ctr.toFixed(2)}%</td><td>${zlGr(a.cpm)}</td></tr>`)}
    </div>
    <p class="sub">Dane z Meta, odświeżane co 10 minut · pobrano ${fmtDateTime(d.pobrano)}.</p>`;

  wireKarteczki();
  // Nie odświeżamy w trakcie pisania notatki — przepadłby niezapisany tekst.
  odswiezajCo(600, () => !document.activeElement?.matches?.('.leadCard textarea, .leadCard select'));
};

/* --- Poczta --- */
const MAIL_VIEWS = [
  ['wszystko', 'Wszystko'],
  ['odebrane', 'Odebrane'],
  ['wyslane', 'Wysłane'],
  ['klienci', 'Od ludzi'],
  ['nieprzeczytane', 'Nieprzeczytane'],
  ['wazne', 'Ważne'],
  ['promocje', 'Promocje'],
  ['kosz', 'Kosz i spam'],
];

views['/poczta'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie skrzynki…</div>';
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const q = params.get('q') || '';
  const mailView = params.get('view') || 'wszystko';
  let data;
  try {
    data = await api(`/mail/threads?limit=30&view=${encodeURIComponent(mailView)}${q ? `&q=${encodeURIComponent(q)}` : ''}`);
  } catch (err) {
    view.innerHTML = `<h1 class="page">Poczta</h1>
      <div class="notice warn">${esc(err.message)}</div>
      <a class="btn" href="#/ustawienia">Przejdź do ustawień</a>`;
    return;
  }

  const SUBS = {
    wszystko: 'Całe konto — odebrane, zarchiwizowane, wszystkie etykiety. Bez Twojej własnej korespondencji wychodzącej; rozmowy, w których ktoś odpisał, zostają.',
    odebrane: 'Sama skrzynka odbiorcza, bez archiwum.',
    wyslane: 'Wiadomości wysłane z Twojego konta.',
    klienci: 'Skrzynka odbiorcza bez promocji, powiadomień i automatów — zostaje korespondencja od ludzi.',
    nieprzeczytane: 'Wszystko, czego jeszcze nie otworzyłeś.',
    wazne: 'Wątki oznaczone gwiazdką — Twoja lista rzeczy do załatwienia.',
    promocje: 'To, co Gmail uznał za promocje i newslettery.',
    kosz: 'Spam i kosz — jedyne, czego nie ma w widoku „Wszystko".',
  };

  view.innerHTML = `
    <h1 class="page">Poczta</h1>
    <p class="sub">${q ? `Wyniki wyszukiwania: <strong>${esc(q)}</strong>` : SUBS[mailView] || ''}</p>
    <div class="tabs">
      ${MAIL_VIEWS.map(([key, label]) =>
        `<a href="#/poczta?view=${key}" class="${!q && key === mailView ? 'active' : ''}">${label}</a>`).join('')}
    </div>
    <form class="row" id="mailSearch" style="margin-bottom:18px">
      <input class="inp" name="q" style="max-width:22rem" placeholder="Szukaj (np. from:klient@firma.pl)" value="${esc(q)}">
      <button class="btn sm" type="submit">Szukaj</button>
      ${q ? `<a class="btn ghost sm" href="#/poczta?view=wszystko">Wyczyść</a>` : ''}
      <button class="btn ghost sm" type="button" id="newMail">Nowa wiadomość</button>
      <button class="btn ghost sm" type="button" id="btnRefreshMail">Odśwież</button>
      <span class="small muted" id="mailStamp">sprawdzone ${new Date().toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })}${
        data.ukryte ? ` · ukryto ${data.ukryte} automat(y)` : ''}</span>
    </form>
    <div class="mailLayout">
      ${pickGroup('watki', `<div class="card" style="padding:0">
        <div class="threadList" id="threads">
          ${data.threads.length ? data.threads.map(threadRow).join('') : pustaSkrzynka(data, mailView, q)}
        </div>
      </div>`)}
      <div class="card" id="threadView"><div class="empty">Wybierz wiadomość z listy.</div></div>
    </div>`;

  $('#mailSearch').onsubmit = (e) => {
    e.preventDefault();
    const value = e.target.q.value.trim();
    location.hash = value ? `#/poczta?q=${encodeURIComponent(value)}` : '#/poczta?view=wszystko';
    render();
  };
  $('#newMail').onclick = () => composeModal();
  bulkWire('watki', (id) => api(`/mail/threads/${id}`, { method: 'DELETE' }), { label: 'wątków' });
  $('#btnRefreshMail').onclick = () => render();
  // Nie podmieniamy widoku, gdy czytasz wątek albo masz coś zaznaczone —
  // odświeżenie skasowałoby otwartą wiadomość spod palców.
  odswiezajCo(60, () => !$('#threadView')?.dataset.open && !view.querySelector('[data-pick]:checked'));
  view.querySelectorAll('.threadItem').forEach((el) => {
    el.onclick = (e) => {
      if (e.target.closest('[data-star], .pick')) return;  // gwiazdka i zaznaczanie nie otwierają wątku
      view.querySelectorAll('.threadItem').forEach((x) => x.classList.remove('active'));
      el.classList.add('active');
      openThread(el.dataset.id);
    };
  });

  view.querySelectorAll('[data-star]').forEach((b) => {
    b.onclick = async (e) => {
      e.stopPropagation();
      const on = b.dataset.starred !== '1';
      b.dataset.starred = on ? '1' : '0';
      b.textContent = on ? '★' : '☆';
      b.classList.toggle('on', on);
      try {
        await api(`/mail/threads/${b.dataset.star}/star`, { method: 'POST', body: { starred: on } });
      } catch (err) {
        toast(err.message, true);
      }
    };
  });
};

/** Pusta lista bez wyjaśnienia to najgorszy możliwy komunikat — mówimy, z którego
 *  konta czytamy i co najczęściej jest przyczyną. */
function pustaSkrzynka(data, mailView, q) {
  if (q) return `<div class="empty">Nic nie pasuje do „${esc(q)}".</div>`;
  const konto = data.account ? `<strong>${esc(data.account)}</strong>` : 'nieznanego konta';
  return `<div class="empty" style="text-align:left;padding:18px 16px;line-height:1.6">
    Czytam skrzynkę ${konto} i nic tu nie ma.
    ${mailView === 'wszystko' ? `
      <br><span class="small muted">Jeśli w Gmailu maile są, to znaczy, że panel jest połączony z inną skrzynką
      niż ta, którą oglądasz. Sprawdź adres w <a href="#/ustawienia">Ustawieniach</a>.</span>`
    : `<br><span class="small muted">Widok „Od ludzi" odsiewa promocje, powiadomienia i automaty.
      Zajrzyj do widoku <a href="#/poczta?view=wszystko">Wszystko</a> — jeśli tam są, to kwestia filtra.
      Jeśli i tam pusto, panel czyta inną skrzynkę niż myślisz: adres jest w
      <a href="#/ustawienia">Ustawieniach</a>.</span>`}
  </div>`;
}

function threadRow(t) {
  return `<div class="threadItem pickItem ${t.unread ? 'unread' : ''}" data-id="${t.id}">
    <div class="row" style="justify-content:space-between;flex-wrap:nowrap">
      <span class="row" style="gap:8px;flex-wrap:nowrap">${pick(t.id)}
        <strong class="small">${esc(nameOf(t.from))}</strong></span>
      <span class="row" style="gap:8px;flex-wrap:nowrap">
        <span class="muted small">${relTime(t.internalDate)}</span>
        <button class="star ${t.starred ? 'on' : ''}" data-star="${t.id}" data-starred="${t.starred ? 1 : 0}"
                title="Oznacz jako ważne">${t.starred ? '★' : '☆'}</button>
      </span>
    </div>
    <div class="t"><strong>${esc(t.subject)}</strong></div>
    ${t.known ? `<a class="tag ok" href="#/leady/${t.known.leadId}">${esc(t.known.label)}</a>` : ''}
    <div class="muted small">${esc(String(t.snippet || '').slice(0, 90))}</div>
  </div>`;
}

const nameOf = (from = '') => from.replace(/<.*>/, '').replace(/"/g, '').trim() || from;
const addrOf = (from = '') => (from.match(/<([^>]+)>/) || [null, from])[1];

async function openThread(id) {
  const box = $('#threadView');
  box.dataset.open = id;
  box.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const t = await api(`/mail/threads/${id}`);
  api(`/mail/threads/${id}/read`, { method: 'POST' }).catch(() => {});
  const last = t.messages.at(-1);

  box.innerHTML = `
    <div class="row" style="justify-content:space-between;margin-bottom:.75rem">
      <h3 style="margin:0;text-transform:none;letter-spacing:0;font-size:1rem;color:var(--ink)">${esc(last.subject || '(bez tematu)')}</h3>
      <div class="row">
        <button class="btn ghost sm" id="btnSummary">Streść AI</button>
        <button class="btn ghost sm" id="btnArchive">Archiwizuj</button>
        <button class="btn ghost sm" id="btnLead">Zapisz jako lead</button>
      </div>
    </div>
    <div id="summaryBox"></div>
    ${t.messages.map((m) => `<div class="msg">
      <div class="row" style="justify-content:space-between">
        <strong class="small">${esc(m.from)}</strong><span class="muted small">${fmtDateTime(m.internalDate)}</span>
      </div>
      <pre>${esc(m.body || '(pusta treść)')}</pre>
      ${m.attachments.length ? `<div class="muted small" style="margin-top:8px">Załączniki: ${m.attachments.map((a) => esc(a.filename)).join(', ')}</div>` : ''}
    </div>`).join('')}
    <form id="replyForm">
      <label class="f">Odpowiedz
        <textarea name="body" required placeholder="Twoja odpowiedź…"></textarea>
      </label>
      <div class="row end"><button class="btn" type="submit">Wyślij odpowiedź</button></div>
    </form>`;

  $('#replyForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      await api(`/mail/threads/${id}/reply`, { method: 'POST', body: { body: e.target.body.value } });
      toast('Odpowiedź wysłana.');
      openThread(id);
    } catch (err) { toast(err.message, true); btn.disabled = false; }
  };
  $('#btnArchive').onclick = async () => {
    await api(`/mail/threads/${id}/archive`, { method: 'POST' });
    toast('Zarchiwizowano.');
    render();
  };
  $('#btnSummary').onclick = async (e) => {
    e.target.disabled = true;
    try {
      const { summary } = await api(`/mail/threads/${id}/summary`, { method: 'POST' });
      $('#summaryBox').innerHTML = `<div class="notice info"><pre style="margin:0;white-space:pre-wrap;font:inherit">${esc(summary)}</pre></div>`;
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  };
  $('#btnLead').onclick = async () => {
    const first = t.messages[0];
    try {
      await api('/leads', { method: 'POST', body: {
        source: 'manual', name: nameOf(first.from), email: addrOf(first.from),
        message: String(first.body || '').slice(0, 2000), score: 50,
      }});
      toast('Zapisano jako lead.');
    } catch (err) { toast(err.message, true); }
  };
}

function composeModal(prefill = {}) {
  openModal('Nowa wiadomość', `
    <label class="f">Do<input name="to" required value="${esc(prefill.to || '')}"></label>
    <label class="f">Temat<input name="subject" required value="${esc(prefill.subject || '')}"></label>
    <label class="f">Treść<textarea name="body" required>${esc(prefill.body || '')}</textarea></label>`,
    async (data) => {
      await api('/mail/send', { method: 'POST', body: data });
      toast('Wysłano.');
    });
}

/* --- Kalendarz --- */
views['/kalendarz'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const from = new Date(); from.setHours(0, 0, 0, 0);
  const to = new Date(Date.now() + 45 * 86400000);
  const { events, googleError } = await api(`/calendar?from=${from.toISOString()}&to=${to.toISOString()}`);

  const byDay = {};
  for (const e of events) (byDay[String(e.starts_at).slice(0, 10)] ||= []).push(e);

  view.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h1 class="page">Kalendarz spotkań</h1>
      <p class="sub">Spotkania z panelu i wydarzenia z Google Calendar w jednej osi czasu.</p></div>
      <div class="row">
        <button class="btn ghost sm" id="btnSlots">Wolne terminy</button>
        <button class="btn" id="btnNewMeeting">Nowe spotkanie</button>
      </div>
    </div>
    ${googleError === 'not_connected'
      ? '<div class="notice warn">Google Calendar niepodłączony — widzisz tylko spotkania zapisane w panelu. <a href="#/ustawienia">Połącz</a>.</div>'
      : googleError ? `<div class="notice bad">Google Calendar: ${esc(googleError)}</div>` : ''}
    <div id="slotsBox"></div>
    ${Object.keys(byDay).length
      ? pickGroup('spotkania', Object.entries(byDay).map(([day, list]) => `<div class="day">
          <h4>${dayName(day)}</h4>
          ${list.map((e) => `<div class="event pickItem">
            ${e.id && e.source === 'panel' ? pick(e.id) : '<span class="pick pick--brak" title="Wydarzenie z Google — usuń je w Kalendarzu Google"></span>'}
            <time>${e.allDay ? 'cały dzień' : fmtTime(e.starts_at)}</time>
            <div style="flex:1">
              <strong>${esc(e.title)}</strong>
              <span class="tag">${e.source === 'google' ? 'Google' : 'panel'}</span>
              ${e.location ? `<br><span class="muted small">${esc(e.location)}</span>` : ''}
              ${e.attendee_email ? `<br><span class="muted small">${esc(e.attendee_email)}</span>` : ''}
              ${e.notes ? `<br><span class="muted small">${esc(String(e.notes).slice(0, 160))}</span>` : ''}
            </div>
            ${e.id && e.source === 'panel' ? `<button class="btn ghost sm" data-del="${e.id}">Usuń</button>` : ''}
          </div>`).join('')}
        </div>`).join(''))
      : '<div class="empty">Brak spotkań w najbliższych 45 dniach.</div>'}`;

  $('#btnNewMeeting').onclick = () => meetingModal();
  bulkWire('spotkania', (id) => api(`/calendar/${id}`, { method: 'DELETE' }), { label: 'spotkań' });
  $('#btnSlots').onclick = async () => {
    const { slots } = await api('/calendar/free-slots');
    $('#slotsBox').innerHTML = `<div class="card" style="margin-bottom:18px"><h3>Wolne okna (najbliższe 2 tygodnie, dni robocze 9–17)</h3>
      <div class="row">${slots.slice(0, 18).map((s) =>
        `<span class="tag">${fmtDateTime(s.starts_at)}</span>`).join('') || 'Brak wolnych okien.'}</div></div>`;
  };
  view.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Usunąć to spotkanie?')) return;
      await api(`/calendar/${b.dataset.del}`, { method: 'DELETE' });
      toast('Usunięto.');
      render();
    };
  });
};

function meetingModal(prefill = {}) {
  const start = prefill.starts_at || new Date(Date.now() + 86400000).toISOString().slice(0, 16);
  openModal('Nowe spotkanie', `
    <label class="f">Tytuł<input name="title" required value="${esc(prefill.title || 'Rozmowa o projekcie')}"></label>
    <label class="f">Start<input type="datetime-local" name="starts_at" required value="${start}"></label>
    <label class="f">Czas trwania
      <select name="minutes"><option value="30">30 minut</option><option value="60" selected>1 godzina</option>
      <option value="90">1,5 godziny</option></select></label>
    <label class="f">Miejsce / link<input name="location" placeholder="Google Meet, biuro, telefon"></label>
    <label class="f">E-mail uczestnika (dostanie zaproszenie)<input name="attendee_email" type="email" value="${esc(prefill.attendee_email || '')}"></label>
    <label class="f">Notatki<textarea name="notes" style="min-height:5rem"></textarea></label>`,
    async (data) => {
      const startsAt = new Date(data.starts_at).toISOString();
      await api('/calendar', { method: 'POST', body: {
        title: data.title, starts_at: startsAt,
        ends_at: new Date(new Date(startsAt).getTime() + Number(data.minutes) * 60000).toISOString(),
        location: data.location, attendee_email: data.attendee_email, notes: data.notes,
        lead_id: prefill.lead_id || null, project_id: prefill.project_id || null,
      }});
      toast('Spotkanie dodane.');
      render();
    });
}

/* --- Projekty --- */
views['/projekty'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const [{ projects }, summary] = await Promise.all([api('/projects'), api('/projects/summary')]);

  view.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h1 class="page">Projekty</h1><p class="sub">Wszystkie zlecenia, etapy i terminy.</p></div>
      <button class="btn" id="btnNewProject">Nowy projekt</button>
    </div>
    <div class="grid g4">
      ${kpi(fmtNum(projects.filter((p) => !['live', 'wstrzymany'].includes(p.status)).length), 'w toku')}
      ${kpi(fmtMoney(summary.money.budget), 'wartość zleceń')}
      ${kpi(fmtMoney(summary.money.paid), 'zapłacone')}
      ${kpi(fmtNum(summary.overdue), 'po terminie')}
    </div>
    ${pickGroup('projekty', `<div class="grid g2" style="margin-top:1px">
      ${projects.length ? projects.map((p) => `<div class="card pickItem">
        <div class="row" style="justify-content:space-between">
          <span class="row" style="gap:8px">${pick(p.id)}
            <a href="#/projekty/${p.id}"><strong>${esc(p.name)}</strong></a></span>
          <span class="row" style="gap:6px">${p.newFeedback ? `<a class="tag bad" href="#/projekty/${p.id}">${p.newFeedback} ${p.newFeedback === 1 ? 'nowa poprawka' : 'nowe poprawki'}</a>` : ''}
          <span class="tag ${p.status === 'live' ? 'ok' : p.status === 'wstrzymany' ? 'bad' : ''}">${esc(p.status)}</span></span>
        </div>
        <p class="muted small" style="margin:.35rem 0">${esc(p.client || 'bez klienta')} ·
          ${p.deadline ? `termin ${fmtDate(p.deadline)}` : 'bez terminu'} ·
          ${p.budget ? fmtMoney(p.budget, p.currency) : 'brak budżetu'}</p>
        <div class="bar"><i style="width:${p.progress}%"></i></div>
        <p class="muted small" style="margin:.35rem 0 0">${p.tasksDone}/${p.tasksTotal} zadań · ${p.progress}%</p>
      </div>`).join('') : '<div class="empty">Nie masz jeszcze żadnego projektu.</div>'}
    </div>`)}`;

  $('#btnNewProject').onclick = () => projectModal();
  bulkWire('projekty', (id) => api(`/projects/${id}`, { method: 'DELETE' }), { label: 'projektów' });
};

function projectModal() {
  openModal('Nowy projekt', `
    <label class="f">Nazwa<input name="name" required placeholder="np. Strona dla Kowalski Wnętrza"></label>
    <label class="f">Klient<input name="client"></label>
    <label class="f">Etap<select name="status">
      ${['brief', 'projekt', 'wdrozenie', 'testy', 'live', 'wstrzymany'].map((s) => `<option>${s}</option>`).join('')}
    </select></label>
    <label class="f">Budżet (zł)<input name="budget" type="number" step="100"></label>
    <label class="f">Termin<input name="deadline" type="date"></label>
    <label class="f">Adres strony<input name="url" placeholder="https://"></label>
    <label class="f">Opis<textarea name="description" style="min-height:5rem"></textarea></label>`,
    async (data) => {
      const { project } = await api('/projects', { method: 'POST', body: { ...data, budget: data.budget ? Number(data.budget) : null } });
      toast('Projekt utworzony z listą kroków.');
      location.hash = `#/projekty/${project.id}`;
      render();
    });
}

views['/projekty/:id'] = async (id) => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const { project: p, tasks, notes, meetings } = await api(`/projects/${id}`);

  view.innerHTML = `
    <a class="small muted" href="#/projekty">← wszystkie projekty</a>
    <div class="row" style="justify-content:space-between;align-items:flex-start;margin-top:.5rem">
      <div><h1 class="page">${esc(p.name)}</h1>
        <p class="sub">${esc(p.client || 'bez klienta')} · ${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.url)}</a>` : 'brak adresu'}</p></div>
      <div class="row">
        <select class="inp" id="statusSel" style="width:auto;margin:0">
          ${['brief', 'projekt', 'wdrozenie', 'testy', 'live', 'wstrzymany'].map((s) =>
            `<option ${s === p.status ? 'selected' : ''}>${s}</option>`).join('')}
        </select>
        <button class="btn ghost sm" id="btnMeeting">Spotkanie</button>
        <button class="btn danger sm" id="btnDelete">Usuń</button>
      </div>
    </div>

    <div class="grid g4">
      ${kpi(`${p.progress}%`, `postęp — ${p.tasksDone}/${p.tasksTotal} zadań`)}
      ${kpi(p.budget ? fmtMoney(p.budget, p.currency) : '—', 'budżet')}
      ${kpi(p.paid ? fmtMoney(p.paid, p.currency) : '0 zł', 'zapłacone')}
      ${kpi(p.deadline ? fmtDate(p.deadline) : '—', 'termin')}
    </div>

    <div id="reviewBox"><div class="empty">Wczytywanie strony dla klienta…</div></div>

    <div class="grid g2" style="margin-top:1px">
      <div class="card">
        <h3>Zadania</h3>
        <div id="taskList">${tasks.map((t) => `<label class="row" style="padding:.35rem 0;gap:.6rem">
          <input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}>
          <span style="${t.done ? 'text-decoration:line-through;color:var(--ink-3)' : ''}">${esc(t.title)}</span>
          <button class="btn ghost sm" style="margin-left:auto" data-deltask="${t.id}">×</button>
        </label>`).join('') || '<div class="empty">Brak zadań.</div>'}</div>
        <form class="row" id="taskForm" style="margin-top:14px">
          <input class="inp" name="title" style="flex:1;margin:0" placeholder="Nowe zadanie" required>
          <button class="btn sm">Dodaj</button>
        </form>
      </div>
      <div class="card">
        <h3>Notatki</h3>
        <div>${notes.map((n) => `<div class="msg"><div class="muted small">${fmtDateTime(n.created_at)}</div>
          <pre>${esc(n.body)}</pre></div>`).join('') || '<div class="empty">Brak notatek.</div>'}</div>
        <form id="noteForm" style="margin-top:8px">
          <textarea class="inp" name="body" style="min-height:5rem" placeholder="Ustalenia, hasła, uwagi klienta…" required></textarea>
          <div class="row end" style="margin-top:8px"><button class="btn sm">Zapisz notatkę</button></div>
        </form>
      </div>
    </div>

    ${meetings.length ? `<h2 class="sec">Spotkania</h2><div class="card">
      ${meetings.map((m) => `<div class="event"><time>${fmtDateTime(m.starts_at)}</time>
        <div><strong>${esc(m.title)}</strong></div></div>`).join('')}</div>` : ''}

    ${p.description ? `<h2 class="sec">Opis</h2><div class="card"><pre style="white-space:pre-wrap;font:inherit;margin:0">${esc(p.description)}</pre></div>` : ''}`;

  $('#statusSel').onchange = async (e) => {
    await api(`/projects/${id}`, { method: 'PATCH', body: { status: e.target.value } });
    toast('Etap zmieniony.');
  };
  $('#btnDelete').onclick = async () => {
    if (!confirm(`Usunąć projekt „${p.name}" wraz z zadaniami i notatkami?`)) return;
    await api(`/projects/${id}`, { method: 'DELETE' });
    location.hash = '#/projekty';
    render();
  };
  $('#btnMeeting').onclick = () => meetingModal({ title: `Spotkanie — ${p.name}`, project_id: p.id });
  reviewSection(p);
  $('#taskForm').onsubmit = async (e) => {
    e.preventDefault();
    await api(`/projects/${id}/tasks`, { method: 'POST', body: { title: e.target.title.value } });
    render();
  };
  $('#noteForm').onsubmit = async (e) => {
    e.preventDefault();
    await api(`/projects/${id}/notes`, { method: 'POST', body: { body: e.target.body.value } });
    render();
  };
  view.querySelectorAll('[data-task]').forEach((cb) => {
    cb.onchange = async () => {
      await api(`/projects/${id}/tasks/${cb.dataset.task}`, { method: 'PATCH', body: { done: cb.checked } });
      render();
    };
  });
  view.querySelectorAll('[data-deltask]').forEach((b) => {
    b.onclick = async (e) => {
      e.preventDefault();
      await api(`/projects/${id}/tasks/${b.dataset.deltask}`, { method: 'DELETE' });
      render();
    };
  });
};

/* --- Strona projektu dla klienta: link, zrzuty w rundach, poprawki z rysunkami --- */
function strokeSvg(st, w) {
  const RED = '#ff453a';
  const p = st.pts;
  if (st.tool === 'pen') return `<polyline points="${p.map((q) => q.join(',')).join(' ')}" fill="none" stroke="${RED}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
  const [a, b] = [p[0], p[p.length - 1]];
  if (st.tool === 'rect') return `<rect x="${Math.min(a[0], b[0])}" y="${Math.min(a[1], b[1])}" width="${Math.abs(b[0] - a[0])}" height="${Math.abs(b[1] - a[1])}" fill="none" stroke="${RED}" stroke-width="${w}" rx="${w}"/>`;
  const ang = Math.atan2(b[1] - a[1], b[0] - a[0]); const L = w * 5;
  const h1 = [b[0] - L * Math.cos(ang - 0.5), b[1] - L * Math.sin(ang - 0.5)];
  const h2 = [b[0] - L * Math.cos(ang + 0.5), b[1] - L * Math.sin(ang + 0.5)];
  return `<g stroke="${RED}" stroke-width="${w}" stroke-linecap="round" fill="none"><line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}"/><polyline points="${h1.join(',')} ${b.join(',')} ${h2.join(',')}"/></g>`;
}

async function reviewSection(p) {
  const box = $('#reviewBox');
  if (!box) return;
  const hashNow = location.hash;
  let d;
  try { d = await api(`/projects/${p.id}/review`); } catch (err) { box.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`; return; }
  const latest = d.rounds[0];
  const roundHtml = (r, open) => {
    const nowe = r.feedback.filter((f) => f.status === 'nowa').length;
    const ogolne = r.feedback.filter((f) => !f.shot_id);
    const shotsWith = r.shots.map((s) => ({ s, fb: r.feedback.filter((f) => f.shot_id === s.id) }));
    const fbRow = (f) => `<label class="fbRow ${f.status === 'poprawione' ? 'is-done' : ''}"><input type="checkbox" data-fb="${f.id}" ${f.status === 'poprawione' ? 'checked' : ''}>
      <span>${f.text ? esc(f.text) : '<i class="muted">zaznaczenie na zrzucie</i>'}<br><small class="muted">${fmtDateTime(f.created_at)}</small></span></label>`;
    return `<details class="card rv" ${open ? 'open' : ''}>
      <summary><b>Wersja ${r.no}</b> <span class="muted small">· ${fmtDateTime(r.created_at)} · ${r.status === 'robie' ? 'robię zrzuty…' : r.status === 'blad' ? `błąd: ${esc(r.error || '')}` : `${r.shots.length} zrzutów · ${r.feedback.length} poprawek`}</span>
        ${nowe ? `<span class="tag bad">${nowe} do zrobienia</span>` : ''}</summary>
      ${ogolne.length ? `<div class="rvGeneral"><h3>Uwagi ogólne</h3>${ogolne.map(fbRow).join('')}</div>` : ''}
      <div class="rvShots">${shotsWith.filter(({ s, fb }) => fb.length || r === latest).map(({ s, fb }) => {
        const w = Math.max(3, Math.round(s.width / 260));
        const draw = fb.filter((f) => f.drawing).map((f) => f.drawing.map((x) => strokeSvg(x, w)).join('')).join('');
        return `<div class="rvShot rvShot--${s.device} ${fb.length ? 'has-fb' : ''}">
          <div class="rvShot__head"><b>${esc(s.label || `Sekcja ${s.idx + 1}`)}</b><span class="muted small">${s.device}</span></div>
          <div class="rvStage"><div class="rvStage__in"><img data-shot-src="/projects/${p.id}/review/shots/${s.id}" width="${s.width}" height="${s.height}" alt="">
            ${draw ? `<svg viewBox="0 0 ${s.width} ${s.height}" preserveAspectRatio="none">${draw}</svg>` : ''}</div></div>
          ${fb.map(fbRow).join('')}
        </div>`;
      }).join('') || '<p class="muted small">Brak poprawek do tej wersji.</p>'}</div>
      <div class="row end"><button class="btn ghost sm" data-del-round="${r.id}">Usuń tę wersję</button></div>
    </details>`;
  };
  box.innerHTML = `
    <h2 class="sec">Strona dla klienta ${d.newCount ? `<span class="tag bad">${d.newCount} nowe poprawki</span>` : ''}</h2>
    <div class="grid g2">
      <div class="card">
        <h3>Link dla klienta</h3>
        ${d.sharing.on ? `
          <div class="row"><input class="inp" id="rvLink" readonly value="${esc(d.sharing.url)}" style="flex:1;margin:0;min-width:12rem">
            <button class="btn sm" id="rvCopy">Kopiuj</button><a class="btn ghost sm" href="${esc(d.sharing.url)}" target="_blank" rel="noopener">Otwórz</a></div>
          <p class="small muted">Klient wchodzi bez logowania. Widzi etap, termin, Twoją notkę i ostatnią wersję zrzutów.</p>
          <div class="row"><button class="btn ghost sm" id="rvOff">Wyłącz link</button><button class="btn ghost sm" id="rvReset">Nowy link (stary przestanie działać)</button></div>`
        : `<p class="small muted">Włącz, żeby dostać prywatny link do wysłania klientowi.</p><button class="btn" id="rvOn">Włącz link dla klienta</button>`}
        <label class="f" style="margin:18px 0 0">Notka dla klienta<textarea class="inp" id="rvNote" style="min-height:5rem" placeholder="np. W tym tygodniu kończę sekcję realizacji. Proszę o uwagi do piątku.">${esc(d.client_note)}</textarea></label>
        <div class="row end" style="margin-top:8px"><button class="btn ghost sm" id="rvNoteSave">Zapisz notkę</button></div>
      </div>
      <div class="card">
        <h3>Zrzuty strony</h3>
        <p class="small muted">Panel otwiera stronę i robi zdjęcia każdej sekcji: na komputer i na telefon. Każde kliknięcie to nowa wersja do skomentowania.</p>
        <div class="row"><input class="inp" id="rvUrl" value="${esc(p.url || '')}" placeholder="https://wersja-testowa-klienta.pl" style="flex:1;margin:0;min-width:12rem">
          <button class="btn" id="rvShoot" ${latest?.status === 'robie' ? 'disabled' : ''}>${latest?.status === 'robie' ? 'Robię zrzuty…' : 'Zrób zrzuty'}</button></div>
        ${latest?.status === 'robie' ? '<p class="small muted">Trwa to zwykle 20–60 sekund. Strona odświeży się sama.</p>' : ''}
        ${latest?.status === 'blad' ? `<div class="notice bad" style="margin-top:12px">Ostatnie zrzuty się nie udały: ${esc(latest.error || '')}</div>` : ''}
      </div>
    </div>
    ${d.rounds.map((r, i) => roundHtml(r, i === 0)).join('')}`;

  // Zdjęcia przez fetch z nagłówkiem sesji — tak samo działają pobierania plików w panelu.
  box.querySelectorAll('img[data-shot-src]').forEach(async (img) => {
    try {
      const res = await fetch(`/api/admin${img.dataset.shotSrc}`, { headers: naglowki() });
      if (res.ok) img.src = URL.createObjectURL(await res.blob());
    } catch { /* pominięte zdjęcie */ }
  });
  const again = () => reviewSection(p);
  const act = (fn) => async () => { try { await fn(); again(); } catch (err) { toast(err.message, true); } };
  $('#rvOn') && ($('#rvOn').onclick = act(() => api(`/projects/${p.id}/review/share`, { method: 'POST', body: { on: true } })));
  $('#rvOff') && ($('#rvOff').onclick = act(() => api(`/projects/${p.id}/review/share`, { method: 'POST', body: { on: false } })));
  $('#rvReset') && ($('#rvReset').onclick = act(async () => {
    if (!confirm('Stary link przestanie działać. Utworzyć nowy?')) throw new Error('Anulowano.');
    await api(`/projects/${p.id}/review/reset-link`, { method: 'POST', body: {} });
  }));
  $('#rvCopy') && ($('#rvCopy').onclick = async () => {
    try { await navigator.clipboard.writeText($('#rvLink').value); } catch { $('#rvLink').select(); document.execCommand('copy'); }
    toast('Link skopiowany.');
  });
  $('#rvNoteSave').onclick = async () => {
    await api(`/projects/${p.id}`, { method: 'PATCH', body: { client_note: $('#rvNote').value } });
    toast('Notka zapisana. Klient zobaczy ją od razu.');
  };
  $('#rvShoot').onclick = act(async () => {
    const url = $('#rvUrl').value.trim();
    if (url && url !== p.url) { await api(`/projects/${p.id}`, { method: 'PATCH', body: { url } }); p.url = url; }
    await api(`/projects/${p.id}/review/rounds`, { method: 'POST', body: { url } });
    toast('Robię zrzuty — to potrwa chwilę.');
  });
  box.querySelectorAll('[data-fb]').forEach((cb) => {
    cb.onchange = act(() => api(`/projects/${p.id}/review/feedback/${cb.dataset.fb}`, { method: 'PATCH', body: { status: cb.checked ? 'poprawione' : 'nowa' } }));
  });
  box.querySelectorAll('[data-del-round]').forEach((b) => {
    b.onclick = act(async () => {
      if (!confirm('Usunąć tę wersję razem ze zrzutami i poprawkami?')) throw new Error('Anulowano.');
      await api(`/projects/${p.id}/review/rounds/${b.dataset.delRound}`, { method: 'DELETE' });
    });
  });
  if (latest?.status === 'robie') setTimeout(() => { if (location.hash === hashNow) again(); }, 3000);
}

/* --- Leady --- */
views['/leady'] = async () => {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const status = params.get('status') || '';
  const q = params.get('q') || '';
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const { leads, total } = await api(`/leads?${new URLSearchParams({ status, q, limit: 200 })}`);

  view.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h1 class="page">Leady</h1><p class="sub">${total} kontaktów — z formularza, z poczty i dodanych ręcznie.</p></div>
      <div class="row">
        <button class="btn" id="btnNewLead">Dodaj ręcznie</button>
      </div>
    </div>
    <form class="row" id="leadFilter" style="margin-bottom:18px">
      <input class="inp" name="q" style="max-width:18rem;margin:0" placeholder="Szukaj firmy, domeny, maila" value="${esc(q)}">
      <select class="inp" name="status" style="width:auto;margin:0">
        <option value="">wszystkie statusy</option>
        ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${v}</option>`).join('')}
      </select>
      <button class="btn sm">Filtruj</button>
    </form>
    ${pickGroup('leady', `<div class="card" style="padding:0">
      ${table(['', 'Firma', 'Kontakt', 'Potencjał', 'Status', 'Źródło', 'Dodany', ''], leads, (l) => `<tr>
        <td>${pick(l.id)}</td>
        <td><a href="#/leady/${l.id}"><strong>${esc(l.company || l.name || l.domain || '—')}</strong></a>
          ${l.domain ? `<br><span class="muted small">${esc(l.domain)}</span>` : ''}</td>
        <td class="small">${esc(l.email || '')}${l.phone ? `<br>${esc(l.phone)}` : ''}</td>
        <td>${scoreTag(l.score)}</td>
        <td><span class="tag ${STATUS_CLASS[l.status] || ''}">${STATUS_LABEL[l.status] || l.status}</span></td>
        <td class="small muted">${esc(l.source)}</td>
        <td class="small muted">${fmtDate(l.created_at)}</td>
        <td><button class="btn ghost sm" data-dellead="${l.id}">Usuń</button></td></tr>`)}
    </div>`)}`;

  bulkWire('leady', (id) => api(`/leads/${id}`, { method: 'DELETE' }), { label: 'leadów' });
  view.querySelectorAll('[data-dellead]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Usunąć tego leada?')) return;
      await api(`/leads/${b.dataset.dellead}`, { method: 'DELETE' });
      toast('Usunięto.');
      render();
    };
  });

  $('#leadFilter').onsubmit = (e) => {
    e.preventDefault();
    location.hash = `#/leady?${new URLSearchParams({ q: e.target.q.value, status: e.target.status.value })}`;
    render();
  };
  $('#btnNewLead').onclick = () => openModal('Nowy lead', `
    <label class="f">Firma<input name="company"></label>
    <label class="f">Osoba<input name="name"></label>
    <label class="f">E-mail<input name="email" type="email"></label>
    <label class="f">Telefon<input name="phone"></label>
    <label class="f">Strona<input name="website" placeholder="https://"></label>
    <label class="f">Miasto<input name="city"></label>
    <label class="f">Notatka<textarea name="notes" style="min-height:4rem"></textarea></label>`,
    async (data) => { await api('/leads', { method: 'POST', body: data }); toast('Lead dodany.'); render(); });
};

views['/leady/:id'] = async (id) => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const { lead: l, messages, meetings } = await api(`/leads/${id}`);
  const a = l.audit || {};

  view.innerHTML = `
    <a class="small muted" href="#/leady">← wszystkie leady</a>
    <div class="row" style="justify-content:space-between;align-items:flex-start;margin-top:.5rem">
      <div>
        <h1 class="page">${esc(l.company || l.name || l.domain || 'Lead')}</h1>
        <p class="sub">${l.website ? `<a href="${esc(l.website)}" target="_blank" rel="noopener">${esc(l.website)}</a> · ` : ''}
          ${esc(l.email || 'brak maila')} ${l.phone ? `· ${esc(l.phone)}` : ''}</p>
      </div>
      <div class="row">
        <select class="inp" id="statusSel" style="width:auto;margin:0">
          ${Object.entries(STATUS_LABEL).map(([k, v]) => `<option value="${k}" ${k === l.status ? 'selected' : ''}>${v}</option>`).join('')}
        </select>
        <button class="btn ghost sm" id="btnMeeting">Spotkanie</button>
        <button class="btn ghost sm" id="btnWycena">Wystaw wycenę</button>
        <button class="btn sm" id="btnWrite">Napisz wiadomość</button>
      </div>
    </div>

    ${l.unsubscribed ? '<div class="notice bad">Ten kontakt wypisał się z wiadomości — nie wysyłaj mu nic więcej.</div>' : ''}

    <div class="grid g2">
      <div class="card">
        <h3>Analiza strony — ${l.score}/100 potencjału</h3>
        ${a.reasons?.length
          ? `<ul style="margin:0;padding-left:1.1rem;line-height:1.75;font-size:.87rem">
              ${a.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>`
          : '<div class="empty">Brak automatycznej analizy — dodaj adres strony i uruchom skanowanie.</div>'}
        ${a.tech?.length ? `<p class="muted small" style="margin-top:14px">Technologie: ${a.tech.map((t) => `<span class="tag">${esc(t)}</span>`).join(' ')}</p>` : ''}
        ${a.builtBy ? `<p class="muted small">Stronę robił: <strong>${esc(a.builtBy)}</strong></p>` : ''}
      </div>
      <div class="card">
        <h3>Dane</h3>
        <table><tbody>
          <tr><td class="muted">Źródło</td><td>${esc(l.source)}</td></tr>
          <tr><td class="muted">Dodany</td><td>${fmtDateTime(l.created_at)}</td></tr>
          <tr><td class="muted">Ostatni kontakt</td><td>${l.last_contacted_at ? fmtDateTime(l.last_contacted_at) : 'nigdy'}</td></tr>
          <tr><td class="muted">Miasto</td><td>${esc(l.city || '—')}</td></tr>
          <tr><td class="muted">Branża</td><td>${esc(l.industry || '—')}</td></tr>
        </tbody></table>
        ${l.message ? `<h3 style="margin-top:18px">Wiadomość z formularza</h3><pre style="white-space:pre-wrap;font:inherit;font-size:.87rem">${esc(l.message)}</pre>` : ''}
        <form id="notesForm" style="margin-top:18px">
          <label class="f">Notatki<textarea name="notes" style="min-height:5rem">${esc(l.notes || '')}</textarea></label>
          <div class="row end"><button class="btn sm">Zapisz</button></div>
        </form>
      </div>
    </div>

    <h2 class="sec">Wiadomości do tego leada</h2>
    <div class="card" style="padding:0">
      ${table(['Kiedy', 'Temat', 'Status', ''], messages, (m) => `<tr>
        <td class="small muted">${fmtDateTime(m.created_at)}</td>
        <td>${esc(m.subject)}<br><span class="muted small">${esc(String(m.body).slice(0, 90))}…</span></td>
        <td><span class="tag ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : ''}">${esc(m.status)}</span></td>
        <td>${m.status !== 'sent' ? `<button class="btn sm" data-send="${m.id}">Wyślij</button>` : ''}</td></tr>`)}
    </div>

    ${meetings.length ? `<h2 class="sec">Spotkania</h2><div class="card">
      ${meetings.map((m) => `<div class="event"><time>${fmtDateTime(m.starts_at)}</time><div>${esc(m.title)}</div></div>`).join('')}
    </div>` : ''}`;

  $('#statusSel').onchange = async (e) => {
    await api(`/leads/${id}`, { method: 'PATCH', body: { status: e.target.value } });
    toast('Status zmieniony.');
  };
  $('#notesForm').onsubmit = async (e) => {
    e.preventDefault();
    await api(`/leads/${id}`, { method: 'PATCH', body: { notes: e.target.notes.value } });
    toast('Notatki zapisane.');
  };
  $('#btnWycena').onclick = () => kreatorWyceny(l);
  $('#btnMeeting').onclick = () => meetingModal({
    title: `Rozmowa — ${l.company || l.name || l.domain}`, lead_id: l.id, attendee_email: l.email || '',
  });
  $('#btnWrite').onclick = () => writeModal(l);
  view.querySelectorAll('[data-send]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Wysłać tę wiadomość teraz?')) return;
      try {
        await api(`/outreach/${b.dataset.send}/send`, { method: 'POST' });
        toast('Wysłano.');
        render();
      } catch (err) { toast(err.message, true); }
    };
  });
};

async function writeModal(lead) {
  const { templates } = await api('/outreach/templates/all');
  openModal(`Wiadomość do: ${lead.company || lead.email}`, `
    <label class="f">Sposób
      <select name="mode" id="modeSel">
        <option value="ai">Napisz przez AI na podstawie analizy strony</option>
        ${templates.map((t) => `<option value="${t.id}">Szablon: ${esc(t.name)}</option>`).join('')}
      </select></label>
    <label class="f">Wskazówki dla AI (opcjonalnie)
      <input name="instructions" placeholder="np. wspomnij, że jestem ze Śląska i robię strony dla architektów"></label>
    <div class="row"><button type="button" class="btn ghost sm" id="btnPreview">Pokaż podgląd</button></div>
    <div id="previewBox" style="margin-top:14px"></div>
    <label class="f" style="margin-top:14px">Temat<input name="subject" id="subjInp"></label>
    <label class="f">Treść<textarea name="body" id="bodyInp" style="min-height:11rem"></textarea></label>
    <p class="small muted">Wiadomość zapisuje się jako szkic. Wysyłasz ją dopiero jednym kliknięciem
    na karcie leada albo w zakładce Wysyłka. Stopka z linkiem wypisania dokleja się automatycznie.</p>`,
    async (data) => {
      await api('/outreach/prepare', { method: 'POST', body: {
        lead_id: lead.id, subject: data.subject, body: data.body,
      }});
      toast('Szkic zapisany.');
      render();
    });

  $('#btnPreview').onclick = async (e) => {
    e.target.disabled = true;
    const mode = $('#modeSel').value;
    try {
      const p = await api('/outreach/preview', { method: 'POST', body: {
        lead_id: lead.id,
        use_ai: mode === 'ai',
        template_id: mode === 'ai' ? null : Number(mode),
        instructions: $('#modalForm').instructions.value,
      }});
      $('#subjInp').value = p.subject;
      $('#bodyInp').value = p.body;
      $('#previewBox').innerHTML = '<div class="notice info">Podgląd wstawiony niżej — możesz go poprawić przed zapisaniem.</div>';
    } catch (err) { toast(err.message, true); }
    e.target.disabled = false;
  };
}

/* --- Wysyłka --- */
views['/wysylka'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const [{ messages, quota, mode, inWindow }, { templates }, { suppression }] = await Promise.all([
    api('/outreach'), api('/outreach/templates/all'), api('/outreach/suppression/all'),
  ]);

  const MODE_INFO = {
    draft: 'Tryb <strong>szkic</strong>: wiadomości lądują w Kopiach roboczych Gmaila. Nic nie wychodzi bez Ciebie.',
    approve: 'Tryb <strong>akceptacja</strong>: wiadomość wychodzi dopiero, gdy klikniesz „Wyślij”.',
    auto: 'Tryb <strong>automat</strong>: kolejka sama wysyła w oknie godzinowym, z limitami.',
  };

  view.innerHTML = `
    <h1 class="page">Wysyłka do potencjalnych klientów</h1>
    <p class="sub">Kolejka wiadomości, szablony i lista wykluczeń.</p>

    <div class="notice info">${MODE_INFO[mode] || mode}</div>
    <div class="grid g4">
      ${kpi(`${quota.day}/${quota.dayLimit}`, 'wysłane dziś')}
      ${kpi(`${quota.hour}/${quota.hourLimit}`, 'w tej godzinie')}
      ${kpi(inWindow ? 'tak' : 'nie', 'okno wysyłki otwarte')}
      ${kpi(fmtNum(suppression.length), 'adresów wykluczonych')}
    </div>

    <h2 class="sec">Kolejka i historia</h2>
    ${pickGroup('kolejka', `<div class="card" style="padding:0">
      ${table(['', 'Kiedy', 'Do kogo', 'Temat', 'Status', 'Akcje'], messages, (m) => `<tr>
        <td>${pick(m.id)}</td>
        <td class="small muted">${fmtDateTime(m.created_at)}</td>
        <td class="small">${esc(m.company || m.lead_name || m.to_email)}<br><span class="muted">${esc(m.to_email)}</span></td>
        <td class="small">${esc(m.subject)}</td>
        <td><span class="tag ${m.status === 'sent' ? 'ok' : m.status === 'failed' ? 'bad' : m.status === 'queued' ? 'warn' : ''}">${esc(m.status)}</span>
          ${m.error ? `<br><span class="muted small">${esc(m.error)}</span>` : ''}</td>
        <td class="row">${m.status !== 'sent' ? `
          <button class="btn sm" data-send="${m.id}">Wyślij</button>
          <button class="btn ghost sm" data-del="${m.id}">Usuń</button>` : ''}</td></tr>`)}
    </div>`)}

    <h2 class="sec">Szablony</h2>
    ${pickGroup('szablony', `<div class="grid g2">
      ${templates.map((t) => `<div class="card pickItem">
        <div class="row" style="justify-content:space-between">
          <span class="row" style="gap:8px">${pick(t.id)} <strong>${esc(t.name)}</strong></span>
          <button class="btn ghost sm" data-deltpl="${t.id}">Usuń</button>
        </div>
        <p class="muted small" style="margin:.4rem 0">${esc(t.subject)}</p>
        <pre style="white-space:pre-wrap;font:inherit;font-size:.82rem;color:var(--ink-3);max-height:9rem;overflow:auto">${esc(t.body)}</pre>
      </div>`).join('')}
    </div>`)}
    <div class="row" style="margin-top:14px"><button class="btn ghost" id="btnNewTpl">Nowy szablon</button></div>

    <h2 class="sec">Lista wykluczeń</h2>
    <p class="sub">Adresy i domeny, do których nigdy nie wyślę wiadomości. Wypisanie przez link trafia tu automatycznie.</p>
    ${pickGroup('wykluczenia', `<div class="card" style="padding:0">
      ${table(['', 'Adres / domena', 'Powód', 'Kiedy', ''], suppression, (s) => `<tr>
        <td>${pick(esc(s.value))}</td>
        <td>${esc(s.value)}</td><td class="small muted">${esc(s.reason || '')}</td>
        <td class="small muted">${fmtDate(s.created_at)}</td>
        <td><button class="btn ghost sm" data-unsup="${esc(s.value)}">Usuń</button></td></tr>`)}
    </div>`)}
    <form class="row" id="supForm" style="margin-top:14px">
      <input class="inp" name="value" style="max-width:20rem;margin:0" placeholder="adres@firma.pl albo firma.pl" required>
      <button class="btn sm">Dodaj do wykluczeń</button>
    </form>`;

  bulkWire('kolejka', (id) => api(`/outreach/${id}`, { method: 'DELETE' }), { label: 'wiadomości' });
  bulkWire('szablony', (id) => api(`/outreach/templates/${id}`, { method: 'DELETE' }), { label: 'szablonów' });
  bulkWire('wykluczenia', (v) => api(`/outreach/suppression/${encodeURIComponent(v)}`, { method: 'DELETE' }),
    { label: 'wykluczeń' });
  view.querySelectorAll('[data-send]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Wysłać tę wiadomość teraz?')) return;
      try { await api(`/outreach/${b.dataset.send}/send`, { method: 'POST' }); toast('Wysłano.'); render(); }
      catch (err) { toast(err.message, true); }
    };
  });
  view.querySelectorAll('[data-del]').forEach((b) => {
    b.onclick = async () => { await api(`/outreach/${b.dataset.del}`, { method: 'DELETE' }); render(); };
  });
  view.querySelectorAll('[data-deltpl]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Usunąć szablon?')) return;
      await api(`/outreach/templates/${b.dataset.deltpl}`, { method: 'DELETE' });
      render();
    };
  });
  view.querySelectorAll('[data-unsup]').forEach((b) => {
    b.onclick = async () => {
      await api(`/outreach/suppression/${encodeURIComponent(b.dataset.unsup)}`, { method: 'DELETE' });
      render();
    };
  });
  $('#supForm').onsubmit = async (e) => {
    e.preventDefault();
    await api('/outreach/suppression', { method: 'POST', body: { value: e.target.value.value } });
    toast('Dodano do wykluczeń.');
    render();
  };
  $('#btnNewTpl').onclick = () => openModal('Nowy szablon', `
    <label class="f">Nazwa<input name="name" required></label>
    <label class="f">Temat<input name="subject" required placeholder="Strona {{company}} — trzy rzeczy do poprawy"></label>
    <label class="f">Treść<textarea name="body" required style="min-height:12rem"></textarea></label>
    <p class="small muted">Dostępne pola: {{name}}, {{firstName}}, {{company}}, {{domain}}, {{website}}, {{city}},
    {{observation}}, {{pitch}}, {{score}}. Fragment warunkowy: {{#name}}…{{/name}}.</p>`,
    async (data) => { await api('/outreach/templates', { method: 'POST', body: data }); toast('Szablon zapisany.'); render(); });
};

/* --- Agenci AI: Handlowiec ------------------------------------------------
   Jeden ekran do kontroli agenta: przycisk start/stop, wyniki, odpowiedzi
   z gotowymi szkicami, kolejka maili, strategia (z historią wersji) i ustawienia. */

const OFERTA = { strona: 'Strona (pokaz na Meet)', reklamy: 'Reklamy Google/Meta', panel: 'Panel', pakiet: 'Pakiet: klienci' };
const KAT_ODP = {
  pilne: ['pilne', 'bad'], wazne: ['ważne', 'warn'], zwykle: ['zwykłe', ''], odmowa: ['odmowa', ''],
  automat: ['automat', ''], bounce: ['nie doszedł', 'bad'],
};
const ETAP = {
  found: 'znaleziona', checking: 'sprawdzam', writing: 'piszę', queued: 'mail w kolejce',
  contacted: 'napisano', skipped: 'pominięta', parked: 'czeka na wolną pulę',
};
const STAN_MAILA = { agent_queued: ['w kolejce', 'warn'], sent: ['wysłany', 'ok'], failed: ['błąd', 'bad'], skipped: ['pominięty', ''] };
const proc = (a, b) => (b ? `${Math.round((100 * (a || 0)) / b)}%` : '—');
const gmailLink = (threadId) => (threadId ? `https://mail.google.com/mail/u/0/#all/${threadId}` : null);
const lines = (v) => String(v || '').split('\n').map((x) => x.trim()).filter(Boolean);

views['/agenci/szczegoly'] = async () => {
  const tab = new URLSearchParams(location.hash.split('?')[1] || '').get('tab') || 'przeglad';
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const d = await api('/agents/handlowiec');
  const { status: s, settings: cfg, stats: st } = d;

  const braki = [];
  if (!s.checks.ai) braki.push('brak klucza <code>ANTHROPIC_API_KEY</code> w zmiennych serwera (Railway → Variables)');
  if (!s.checks.google) braki.push('Gmail nie jest połączony (Ustawienia → Połącz Google)');

  const stan = s.enabled
    ? (!s.checks.ai || !s.checks.google ? '<span class="tag bad">włączony, ale zablokowany</span>'
      : s.alive ? '<span class="tag ok">pracuje</span>' : '<span class="tag warn">włączony, ale serwer nie odpowiada</span>')
    : '<span class="tag">zatrzymany</span>';
  const TABS = [['przeglad', 'Przegląd'], ['odpowiedzi', 'Odpowiedzi'], ['maile', 'Maile'], ['firmy', 'Firmy'],
    ['strategia', 'Strategia i nauka'], ['ustawienia', 'Ustawienia'], ['dziennik', 'Dziennik']];

  view.innerHTML = `<div class="agx">
    <p class="small" style="margin:0 0 10px"><a href="#/agenci">← Mapa HQ</a></p>
    <div class="agxHero">
      <canvas id="agxAvatar" width="15" height="17" aria-hidden="true"></canvas>
      <div style="flex:1;min-width:220px"><h1>Handlowiec</h1>
        <p>Szuka firm, pisze i wysyła maile, pilnuje odpowiedzi i co tydzień uczy się na wynikach.</p></div>
      <div class="row" style="gap:10px;flex-wrap:wrap">${stan}
        <button class="btn ghost sm" id="agRun">Przebieg teraz</button>
        ${s.enabled ? '<button class="btn danger" id="agStop">Zatrzymaj</button>' : '<button class="btn" id="agStart">Uruchom</button>'}
      </div>
    </div>
    <p class="small muted" style="margin:10px 0 18px">Ostatni przebieg: ${s.lastTickAt ? relTime(s.lastTickAt) : 'jeszcze nie było'}
      · okno wysyłki: ${cfg.windowStart}:00–${cfg.windowEnd}:00, ${s.inWindow ? 'otwarte' : 'zamknięte'}
      ${s.nextSendAt && s.enabled ? `· następny mail ok. ${fmtTime(s.nextSendAt)}` : ''}
      ${s.checks.googleAccount ? `· wysyła z ${esc(s.checks.googleAccount)}` : ''}</p>
    ${braki.length ? `<div class="notice warn">${braki.map((b) => `• ${b}`).join('<br>')}</div>` : ''}
    <nav class="tabs">${TABS.map(([k, n]) => `<a href="#/agenci/szczegoly?tab=${k}" class="${k === tab ? 'active' : ''}">${n}</a>`).join('')}</nav>
    <div id="agTab"></div></div>`;
  { const c = $('#agxAvatar').getContext('2d'); hqDrawAgent(c, 7, 15, 0, false); }

  const run = async (path, msg) => {
    try { const r = await api(path, { method: 'POST' }); toast(msg(r)); render(); } catch (err) { toast(err.message, true); }
  };
  $('#agStart')?.addEventListener('click', () => run('/agents/handlowiec/start', () => 'Agent pracuje. Zatrzymasz go tym samym przyciskiem.'));
  $('#agStop')?.addEventListener('click', () => { if (confirm('Zatrzymać agenta? Kolejka zostanie, wznowisz go jednym kliknięciem.')) run('/agents/handlowiec/stop', () => 'Agent zatrzymany.'); });
  $('#agRun').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Pracuję…';
    await run('/agents/handlowiec/run', (r) => r.skipped ? `Pominięto: ${r.skipped}` : `Gotowe: napisane ${r.written || 0}, wysłane ${r.sent?.ok ? 1 : 0}, nowe odpowiedzi ${r.replies?.found || 0}.`);
  };

  const box = $('#agTab');
  const T = { przeglad, odpowiedzi, maile, firmy, strategia, ustawienia, dziennik }[tab] || przeglad;
  await T(box, d);
  if (tab === 'przeglad' || tab === 'dziennik') odswiezajCo(60);
};

/* --- Mapa agentów: „21 Project HQ” ----------------------------------------
   Pixel-artowa siedziba rysowana na płótnie 320×180 i powiększana bez wygładzania.
   Agent chodzi do pokoju, który odpowiada temu, co właśnie robi. Kliknięcie w niego
   otwiera krótką kartę: co robi, liczby z dziś, ostatnie czynności i start/stop. */

const HQ_W = 320;
const HQ_H = 180;
const HQ_ROOMS = {
  szukanie:   { x: 12,  y: 14,  w: 94,  h: 62, name: 'Wywiadownia',     glow: '#3ee0d0',
    about: 'Tu Handlowiec szuka nowych firm na Homebooku i sprawdza ich strony: czy działają na telefonie, rok w stopce, tytuł w Google i adres e-mail. Odrzuca firmy, do których już pisałeś.' },
  biuro:      { x: 113, y: 14,  w: 94,  h: 62, name: 'Biuro sprzedaży', glow: '#ff5fa2',
    about: 'Tu pisze maile: problem na stronie firmy, rozwiązanie, Twoje realizacje i haczyk. Pisze też przypomnienia do firm, które nie odpisały.' },
  poczta:     { x: 214, y: 14,  w: 94,  h: 62, name: 'Poczta',          glow: '#ffd166',
    about: 'Tu wysyła maile między 9 a 16, w losowych odstępach, i co 30 minut czyta odpowiedzi. Na każdą odpowiedź szykuje szkic w Gmailu.' },
  sala:       { x: 12,  y: 104, w: 145, h: 62, name: 'Sala spotkań',    glow: '#3ee0d0',
    about: 'W poniedziałek o 6:20 siada tu i analizuje tydzień: które maile dostały odpowiedzi, która oferta i który haczyk działają. Zapisuje nowe wnioski.' },
  odpoczynek: { x: 163, y: 104, w: 145, h: 62, name: 'Pokój socjalny',  glow: '#b98cff',
    about: 'Tu odpoczywa: w nocy, w weekend, po wysłaniu dziennego planu albo gdy go zatrzymasz.' },
};
const HQ_CORRIDOR_Y = 90;

// Co agent robi → gdzie stoi i co mówi.
const HQ_ACT = {
  searching: { room: 'szukanie',   say: 'Szukam nowych firm' },
  writing:   { room: 'biuro',      say: 'Piszę maile' },
  testing:   { room: 'biuro',      say: 'Piszę maile testowe dla Ciebie' },
  sending:   { room: 'poczta',     say: 'Wysyłam maile' },
  replies:   { room: 'poczta',     say: 'Czytam odpowiedzi' },
  learning:  { room: 'sala',       say: 'Analizuję wyniki tygodnia' },
  done:      { room: 'odpoczynek', say: 'Plan na dziś zrobiony' },
  sleeping:  { room: 'odpoczynek', say: 'Odpoczywam do rana' },
  weekend:   { room: 'odpoczynek', say: 'Weekend' },
  stopped:   { room: 'odpoczynek', say: 'Zatrzymany' },
  blocked:   { room: 'odpoczynek', say: 'Coś mnie blokuje' },
};

function hqRoomSpots(r) {
  return [
    { x: r.x + r.w * 0.3, y: r.y + r.h * 0.72 },
    { x: r.x + r.w * 0.55, y: r.y + r.h * 0.62 },
    { x: r.x + r.w * 0.75, y: r.y + r.h * 0.75 },
  ];
}

/** Statyczna plansza: tło, kadłub, pokoje i meble. Rysowana raz. */
function hqDrawBase(ctx) {
  const px = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); };
  // Kosmos
  px(0, 0, HQ_W, HQ_H, '#120a24');
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 90; i++) px(rnd() * HQ_W, rnd() * HQ_H, 1, 1, rnd() > 0.8 ? '#ffd6f0' : '#5b4a8a');
  // Kadłub stacji
  px(4, 6, HQ_W - 8, HQ_H - 12, '#ff4fa0');
  px(6, 8, HQ_W - 12, HQ_H - 16, '#2a2140');
  px(7, 9, HQ_W - 14, HQ_H - 18, '#1c1630');
  // Korytarz
  px(8, HQ_CORRIDOR_Y - 10, HQ_W - 16, 20, '#2e2848');
  for (let x = 10; x < HQ_W - 10; x += 8) px(x, HQ_CORRIDOR_Y - 1, 4, 1, '#3c3560');
  px(8, HQ_CORRIDOR_Y - 10, HQ_W - 16, 1, '#3ee0d0');
  px(8, HQ_CORRIDOR_Y + 9, HQ_W - 16, 1, '#3ee0d0');

  for (const [key, r] of Object.entries(HQ_ROOMS)) {
    // Ściana i podłoga
    px(r.x - 1, r.y - 1, r.w + 2, r.h + 2, r.glow);
    px(r.x, r.y, r.w, r.h, '#d9d3e6');
    px(r.x, r.y, r.w, 20, '#b9b0cc');
    px(r.x, r.y + 20, r.w, 1, '#8f86a6');
    for (let x = r.x; x < r.x + r.w; x += 10) px(x, r.y + 21, 1, r.h - 21, '#cec7dc');
    // Drzwi do korytarza
    const top = r.y < HQ_CORRIDOR_Y;
    px(r.x + r.w / 2 - 6, top ? r.y + r.h : r.y - 2, 12, 2, '#2e2848');
    hqFurniture(px, key, r);
    if (r.soon) {
      ctx.fillStyle = 'rgba(18,10,36,.55)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
  }
}

function hqFurniture(px, key, r) {
  const desk = (x, y, screen = '#3ee0d0') => {
    px(x, y, 18, 6, '#8a5a3c'); px(x, y + 6, 2, 5, '#5e3b27'); px(x + 16, y + 6, 2, 5, '#5e3b27');
    px(x + 5, y - 8, 9, 7, '#2a2140'); px(x + 6, y - 7, 7, 5, screen); px(x + 9, y - 1, 1, 1, '#2a2140');
  };
  const plant = (x, y) => { px(x, y + 5, 5, 4, '#a0522d'); px(x - 1, y, 7, 5, '#3faa5a'); px(x + 1, y - 2, 3, 2, '#5fd17a'); };
  const shelf = (x, y) => {
    px(x, y, 22, 14, '#6b4a34');
    const c = ['#ff5fa2', '#3ee0d0', '#ffd166', '#7aa2ff', '#b98cff'];
    for (let i = 0; i < 7; i++) { px(x + 2 + i * 3, y + 2, 2, 4, c[i % 5]); px(x + 2 + i * 3, y + 8, 2, 4, c[(i + 2) % 5]); }
  };
  if (key === 'szukanie') { shelf(r.x + 68, r.y + 4); }
  if (key === 'szukanie') { shelf(r.x + 5, r.y + 4); desk(r.x + 40, r.y + 34); px(r.x + 34, r.y + 4, 30, 14, '#2a2140'); px(r.x + 35, r.y + 5, 28, 12, '#123a46');
    for (let i = 0; i < 5; i++) px(r.x + 37 + i * 5, r.y + 7 + (i % 3) * 3, 3, 2, '#3ee0d0'); plant(r.x + 6, r.y + 46); }
  if (key === 'biuro') { desk(r.x + 72, r.y + 34, '#ff8fc0'); }
  if (key === 'biuro') { desk(r.x + 6, r.y + 34, '#ff8fc0'); desk(r.x + 42, r.y + 34, '#ff8fc0'); px(r.x + 26, r.y + 4, 18, 12, '#fff'); px(r.x + 28, r.y + 6, 14, 1, '#ff5fa2');
    px(r.x + 28, r.y + 9, 10, 1, '#8f86a6'); px(r.x + 28, r.y + 12, 12, 1, '#8f86a6'); plant(r.x + 60, r.y + 8); }
  if (key === 'poczta') { plant(r.x + 82, r.y + 44); px(r.x + 72, r.y + 6, 16, 12, '#a08a6a'); px(r.x + 74, r.y + 8, 12, 2, '#fff'); px(r.x + 74, r.y + 12, 12, 2, '#fff'); }
  if (key === 'poczta') { for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) { px(r.x + 6 + i * 9, r.y + 4 + j * 5, 8, 4, '#a08a6a'); px(r.x + 8 + i * 9, r.y + 5 + j * 5, 4, 2, '#fff'); }
    px(r.x + 46, r.y + 30, 18, 12, '#ffd166'); px(r.x + 47, r.y + 31, 16, 3, '#e0a93c'); desk(r.x + 8, r.y + 38, '#ffd166');
    px(r.x + 50, r.y + 46, 8, 5, '#fff'); px(r.x + 50, r.y + 46, 8, 1, '#ff5fa2'); }
  if (key === 'odpoczynek') { px(r.x + 80, r.y + 4, 40, 14, '#2a2140'); px(r.x + 82, r.y + 6, 36, 10, '#3b2a6a'); px(r.x + 96, r.y + 9, 8, 4, '#b98cff');
    px(r.x + 88, r.y + 38, 34, 8, '#b98cff'); px(r.x + 88, r.y + 34, 34, 5, '#9a6cf0'); px(r.x + 86, r.y + 34, 3, 12, '#7d55c9'); px(r.x + 121, r.y + 34, 3, 12, '#7d55c9'); plant(r.x + 130, r.y + 44); }
  if (key === 'odpoczynek') { px(r.x + 6, r.y + 36, 30, 8, '#b98cff'); px(r.x + 6, r.y + 32, 30, 5, '#9a6cf0'); px(r.x + 4, r.y + 32, 3, 12, '#7d55c9'); px(r.x + 35, r.y + 32, 3, 12, '#7d55c9');
    px(r.x + 46, r.y + 6, 10, 14, '#e8e8f0'); px(r.x + 48, r.y + 9, 6, 3, '#2a2140'); px(r.x + 44, r.y + 40, 12, 6, '#8a5a3c'); px(r.x + 48, r.y + 37, 3, 3, '#fff'); plant(r.x + 60, r.y + 44); }
  if (key === 'sala') { shelf(r.x + 100, r.y + 4); plant(r.x + 126, r.y + 44); px(r.x + 76, r.y + 30, 18, 14, '#e8e8f0'); px(r.x + 78, r.y + 32, 14, 8, '#3ee0d0'); }
  if (key === 'sala') { px(r.x + 12, r.y + 34, 46, 10, '#8a5a3c'); px(r.x + 13, r.y + 35, 44, 8, '#a46e4b');
    for (let i = 0; i < 4; i++) { px(r.x + 16 + i * 11, r.y + 29, 6, 4, '#3c3560'); px(r.x + 16 + i * 11, r.y + 46, 6, 4, '#3c3560'); }
    px(r.x + 20, r.y + 4, 30, 14, '#fff'); px(r.x + 22, r.y + 14, 4, 3, '#3ee0d0'); px(r.x + 28, r.y + 11, 4, 6, '#ff5fa2'); px(r.x + 34, r.y + 8, 4, 9, '#ffd166'); }
}

/** Postać agenta: 9×13 pikseli, dwie klatki chodu. */
function hqDrawAgent(ctx, x, y, frame, moving, color = '#ff5fa2') {
  const px = (dx, dy, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x - 4 + dx), Math.round(y - 13 + dy), w, h); };
  const bob = !moving && frame % 2 ? 1 : 0;
  px(0, 13, 9, 1, 'rgba(0,0,0,.25)');
  px(2, 0 + bob, 5, 2, '#3a2418');          // włosy
  px(1, 1 + bob, 1, 3, '#3a2418');
  px(2, 2 + bob, 5, 4, '#f2c29b');          // twarz
  px(3, 3 + bob, 1, 1, '#2a2140'); px(5, 3 + bob, 1, 1, '#2a2140');
  px(1, 6 + bob, 7, 4, color);              // koszula
  px(4, 6 + bob, 1, 3, '#fff');             // krawat-akcent
  px(0, 7 + bob, 1, 3, '#f2c29b'); px(8, 7 + bob, 1, 3, '#f2c29b');
  const l = moving ? (frame % 2 ? 1 : -1) : 0;
  px(2, 10, 2, 3 + Math.max(0, l), '#2a2140');   // nogi
  px(5, 10, 2, 3 + Math.max(0, -l), '#2a2140');
}

views['/agenci'] = async () => {
  view.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:12px">
      <div><h1 class="page">21 Project HQ</h1>
        <p class="sub" style="margin-bottom:0">Twoja firma, Twoi agenci. Kliknij w agenta, żeby zobaczyć, co dziś zrobił.</p></div>
      <a class="btn ghost sm" href="#/agenci/szczegoly">Szczegóły i ustawienia</a>
    </div>
    <div class="hq" id="hq">
      <canvas id="hqCanvas" width="${HQ_W}" height="${HQ_H}" aria-label="Mapa siedziby z agentami"></canvas>
      <div id="hqLabels"></div>
      <button class="hqAgent" id="hqAgent" type="button" aria-label="Handlowiec — pokaż kartę">
        <span class="hqTag">Handlowiec</span><span class="hqSay" id="hqSay"></span>
      </button>
      <aside class="hqCard" id="hqCard" hidden></aside>
    </div>
    <div class="hqStats" id="hqStats"></div>`;

  const hq = $('#hq');
  const card = $('#hqCard');
  const canvas = $('#hqCanvas');
  const ctx = canvas.getContext('2d');
  const base = document.createElement('canvas');
  base.width = HQ_W; base.height = HQ_H;
  hqDrawBase(base.getContext('2d'));

  $('#hqLabels').innerHTML = Object.entries(HQ_ROOMS).map(([k, r]) => `
    <button type="button" class="hqRoom" data-room="${k}" style="left:${((r.x + 2) / HQ_W) * 100}%;top:${((r.y + r.h - 1) / HQ_H) * 100}%;--glow:${r.glow}">
      ${esc(r.name)} <span aria-hidden="true">ⓘ</span></button>`).join('');
  hq.querySelectorAll('[data-room]').forEach((b) => {
    b.onclick = () => {
      const r = HQ_ROOMS[b.dataset.room];
      card.hidden = false;
      card.innerHTML = `<div class="row" style="justify-content:space-between;align-items:center">
        <strong>${esc(r.name)}</strong><button class="btn ghost sm" id="hqClose" type="button">Zamknij</button></div>
        <p style="margin:12px 0 0;line-height:1.6">${esc(r.about)}</p>`;
      $('#hqClose').onclick = () => { card.hidden = true; };
    };
  });

  // Stan ruchu postaci
  const me = { x: HQ_ROOMS.odpoczynek.x + 30, y: HQ_ROOMS.odpoczynek.y + 45, path: [], room: 'odpoczynek', idleUntil: 0, frame: 0 };
  let live = null;

  const goTo = (roomKey) => {
    const target = HQ_ROOMS[roomKey];
    const spot = hqRoomSpots(target)[Math.floor(Math.random() * 3)];
    if (roomKey === me.room) { me.path = [spot]; return; }
    const from = HQ_ROOMS[me.room];
    const door = (r) => ({ x: r.x + r.w / 2, y: r.y < HQ_CORRIDOR_Y ? r.y + r.h + 2 : r.y - 2 });
    me.path = [door(from), { x: door(from).x, y: HQ_CORRIDOR_Y + 4 }, { x: door(target).x, y: HQ_CORRIDOR_Y + 4 }, door(target), spot];
    me.room = roomKey;
  };

  const agentBtn = $('#hqAgent');
  let last = performance.now();
  let alive = true;
  const loop = (t) => {
    if (!alive || !document.body.contains(canvas)) { alive = false; return; }
    const dt = Math.min(0.1, (t - last) / 1000); last = t;
    me.frame = Math.floor(t / 220);
    const next = me.path[0];
    let moving = false;
    if (next) {
      const dx = next.x - me.x; const dy = next.y - me.y; const d = Math.hypot(dx, dy);
      const step = 34 * dt;
      if (d <= step) { me.x = next.x; me.y = next.y; me.path.shift(); if (!me.path.length) me.idleUntil = t + 2500 + Math.random() * 4000; }
      else { me.x += (dx / d) * step; me.y += (dy / d) * step; moving = true; }
    } else if (t > me.idleUntil && live) {
      // Spacer po swoim pokoju, żeby nie stał jak posąg (śpiący i zatrzymany stoją).
      if (!['sleeping', 'stopped', 'weekend', 'blocked'].includes(live.status.activity)) goTo(me.room);
      else me.idleUntil = t + 5000;
    }
    ctx.drawImage(base, 0, 0);
    // Migające światełka na ścianach
    for (const r of Object.values(HQ_ROOMS)) {
      if (r.soon) continue;
      ctx.fillStyle = (Math.floor(t / 600) + r.x) % 3 ? r.glow : '#ffffff';
      ctx.fillRect(r.x + r.w - 4, r.y + 2, 2, 2);
    }
    const sleeping = live && ['sleeping', 'stopped', 'weekend'].includes(live.status.activity);
    hqDrawAgent(ctx, me.x, me.y, me.frame, moving);
    if (sleeping && !moving) {
      ctx.fillStyle = '#fff'; const z = Math.floor(t / 500) % 3;
      ctx.fillRect(Math.round(me.x + 5 + z), Math.round(me.y - 17 - z * 2), 3, 1);
    }
    agentBtn.style.left = `${(me.x / HQ_W) * 100}%`;
    agentBtn.style.top = `${(me.y / HQ_H) * 100}%`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);

  const DZIALANIE = { action: '✓', alert: '!', report: '▤', warn: '⚠', error: '✕' };
  const renderCard = () => {
    if (!live) return;
    const s = live.status;
    const a = HQ_ACT[s.activity] || HQ_ACT.sleeping;
    card.innerHTML = `
      <div class="row" style="justify-content:space-between;align-items:center">
        <strong>Handlowiec</strong><button class="btn ghost sm" id="hqClose" type="button">Zamknij</button></div>
      <p class="hqNow"><span class="hqDot ${s.enabled ? 'on' : ''}"></span>${esc(a.say)}</p>
      <div class="hqMini">
        <div><b>${live.today.sentToday}<small>/${live.dailyLimit}</small></b><span>wysłane dziś</span></div>
        <div><b>${live.today.replies}</b><span>odpowiedzi dziś</span></div>
        <div><b>${live.today.checked}</b><span>firm sprawdzonych</span></div>
      </div>
      <p class="small muted" style="margin:14px 0 6px">Ostatnio</p>
      <ul class="hqList">${live.recent.slice(0, 5).map((r) => `<li><span>${DZIALANIE[r.kind] || '·'}</span>${esc(r.message.split('\n')[0])}<em>${relTime(r.ts)}</em></li>`).join('') || '<li>Jeszcze nic dziś nie zrobił.</li>'}</ul>
      <div class="row" style="gap:8px;margin-top:14px;flex-wrap:wrap">
        ${s.enabled ? '<button class="btn danger sm" id="hqStop" type="button">Zatrzymaj</button>' : '<button class="btn sm" id="hqStart" type="button">Uruchom</button>'}
        <a class="btn ghost sm" href="#/agenci/szczegoly">Szczegóły</a></div>`;
    $('#hqClose').onclick = () => { card.hidden = true; };
    const act = async (path, msg) => { try { await api(path, { method: 'POST' }); toast(msg); await refresh(); } catch (e) { toast(e.message, true); } };
    $('#hqStart')?.addEventListener('click', () => act('/agents/handlowiec/start', 'Handlowiec wrócił do pracy.'));
    $('#hqStop')?.addEventListener('click', () => { if (confirm('Zatrzymać Handlowca?')) act('/agents/handlowiec/stop', 'Handlowiec zatrzymany.'); });
  };
  agentBtn.onclick = () => { card.hidden = !card.hidden; renderCard(); };

  const refresh = async () => {
    try { live = await api('/agents/handlowiec/live'); } catch { return; }
    const a = HQ_ACT[live.status.activity] || HQ_ACT.sleeping;
    $('#hqSay').textContent = a.say;
    if (a.room !== me.room || !me.path.length) { if (a.room !== me.room) goTo(a.room); }
    const t = live.today;
    $('#hqStats').innerHTML = `
      <div><b>${t.sentToday}<small>/${live.dailyLimit}</small></b><span>maili wysłanych dziś</span></div>
      <div><b>${t.replies}</b><span>odpowiedzi dziś</span></div>
      <a href="#/agenci/szczegoly?tab=odpowiedzi" class="${t.waiting ? 'hot' : ''}"><b>${t.waiting}</b><span>${t.waiting ? 'czeka na Twoją odpowiedź' : 'nic na Ciebie nie czeka'}</span></a>`;
    if (!card.hidden) renderCard();
  };
  await refresh();
  const timer = setInterval(() => { if (!document.body.contains(canvas)) { clearInterval(timer); return; } if (!document.hidden) refresh(); }, 30000);
};

async function przeglad(box, { stats: st, settings: cfg }) {
  // cfg potrzebne też w podglądzie maila
  const a = st.last30;
  const offers = Object.keys(OFERTA).map((k) => ({ k, ...(st.offers30.find((o) => o.offer === k) || {}), on: cfg.offers[k]?.on, today: (st.offersToday || {})[k] || 0, daily: cfg.offers[k]?.daily ?? 0 }));
  const hooks = Object.entries(cfg.hooks || {}).map(([k, hk]) => ({ k, name: hk.name, on: hk.on, ...((st.hooks30 || []).find((x) => x.hook === k) || {}) }));
  const days = st.daily.length ? st.daily : [{ day: '—', sent: 0, replies: 0 }];
  const { log } = await api('/agents/handlowiec/log?kind=report&limit=1');
  box.innerHTML = `
    <div class="grid g4">
      ${kpi(`${st.today.sentToday}/${cfg.dailyLimit}`, 'wysłane dziś')}
      ${kpi(fmtNum(st.today.queued), 'gotowe w kolejce')}
      ${kpi(fmtNum(a.sent), 'pierwszych maili (30 dni)')}
      ${kpi(proc(a.replies, a.sent), `odpowiedzi (${a.replies || 0})`)}
      ${kpi(fmtNum(a.positive), 'zainteresowanych (pilne + ważne)')}
      ${kpi(fmtNum(a.followups), 'przypomnień wysłanych')}
      ${kpi(`${fmtNum(a.bounces)} / ${fmtNum(a.failed)}`, 'zwroty / błędy wysyłki')}
      ${kpi(`${st.usage.pln} zł`, `koszt AI, 30 dni (${fmtNum(st.usage.calls)} wywołań)`)}
    </div>
    ${log[0] ? `<div class="notice info" style="margin-top:20px">${esc(log[0].message)}</div>` : ''}
    <h2 class="sec">Wysłane dziennie (30 dni)</h2>
    <div class="card">${chart(days, 'sent')}</div>
    <h2 class="sec">Oferty: test A/B/C (30 dni)</h2>
    <div class="card" style="padding:0">${table(['Oferta', 'Dziś', 'Wysłane', 'Odpowiedzi', 'Zainteresowani', 'Odmowy', 'Zwroty', 'Stan'], offers, (o) => `<tr>
      <td><strong>${OFERTA[o.k]}</strong></td><td>${o.today}/${o.daily}</td><td>${fmtNum(o.sent)}</td><td>${fmtNum(o.replies)} <span class="muted small">${proc(o.replies, o.sent)}</span></td>
      <td>${fmtNum(o.positive)} <span class="muted small">${proc(o.positive, o.sent)}</span></td><td>${fmtNum(o.refusals)}</td><td>${fmtNum(o.bounces)}</td>
      <td>${o.on ? '<span class="tag ok">włączona</span>' : '<span class="tag">wyłączona</span>'}</td></tr>`)}</div>
    <h2 class="sec">Haczyki: który działa lepiej (30 dni)</h2>
    <div class="card" style="padding:0">${table(['Haczyk', 'Wysłane', 'Odpowiedzi', 'Zainteresowani'], hooks, (x) => `<tr>
      <td><strong>${esc(x.name)}</strong>${x.on ? '' : ' <span class="tag">wyłączony</span>'}</td><td>${fmtNum(x.sent)}</td>
      <td>${fmtNum(x.replies)} <span class="muted small">${proc(x.replies, x.sent)}</span></td><td>${fmtNum(x.positive)} <span class="muted small">${proc(x.positive, x.sent)}</span></td></tr>`)}</div>
    <div class="grid g2" style="margin-top:20px">
      <div class="card"><h3>Branże</h3>${table(['Branża', 'Wysłane', 'Odp.', 'Zaint.'], st.byIndustry, (r) => `<tr>
        <td class="small">${esc(r.industry)}</td><td>${r.sent}</td><td>${r.replies} <span class="muted small">${proc(r.replies, r.sent)}</span></td><td>${r.positive}</td></tr>`)}</div>
      <div class="card"><h3>Lejek firm i powody pominięcia</h3>
        <p class="small">${st.funnel.map((f) => `${ETAP[f.stage] || esc(f.stage || '—')}: <strong>${fmtNum(f.n)}</strong>`).join(' · ') || 'Agent jeszcze nie szukał firm.'}</p>
        ${table(['Dlaczego pominięta', 'Ile'], st.skipReasons, (r) => `<tr><td class="small">${esc(r.reason || '—')}</td><td>${r.n}</td></tr>`)}</div>
    </div>
    <h2 class="sec">Test: 3 maile na Twoją skrzynkę</h2>
    <p class="sub">Agent napisze po jednym mailu z każdej oferty i wyśle je do Ciebie (temat zaczyna się od [TEST]). Zobaczysz je dokładnie tak, jak klient. Do firmy nic nie wychodzi.</p>
    <form class="card" id="agTest" style="display:grid;gap:12px">
      <div class="row" style="gap:16px;flex-wrap:wrap">
        <label class="small"><input type="radio" name="mode" value="site" checked> firma ze stroną</label>
        <label class="small"><input type="radio" name="mode" value="nosite"> firma bez strony</label></div>
      <div data-mode="site"><input class="inp" name="url" style="max-width:24rem;margin:0" placeholder="adres strony, np. pracownia.pl"></div>
      <div data-mode="nosite" hidden><div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))">
        <input class="inp" name="company" style="margin:0" placeholder="nazwa firmy">
        <input class="inp" name="city" style="margin:0" placeholder="miasto">
        <input class="inp" name="industry" style="margin:0" placeholder="branża, np. stolarstwo">
        <input class="inp" name="note" style="margin:0" placeholder="notatka, np. tylko Facebook, 40 opinii"></div></div>
      <div><button class="btn sm">Wyślij mi 3 testowe maile</button></div>
    </form>
    <div id="agTestOut" style="margin-top:14px"></div>

    <h2 class="sec">Szybki podgląd jednego maila</h2>
    <p class="sub">Bez wysyłania, tylko na ekranie.</p>
    <form class="row" id="agPrev" style="flex-wrap:wrap;gap:10px">
      <input class="inp" name="url" style="max-width:22rem;margin:0" placeholder="np. pracownia.pl" required>
      <select class="inp" name="offer" style="max-width:14rem;margin:0"><option value="">oferta: wybór agenta</option>
        ${Object.entries(OFERTA).map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select>
      <button class="btn sm">Napisz próbny mail</button>
    </form>
    <div id="agPrevOut" style="margin-top:16px"></div>`;
  const tf = $('#agTest');
  tf.querySelectorAll('[name=mode]').forEach((r) => {
    r.onchange = () => tf.querySelectorAll('[data-mode]').forEach((d) => { d.hidden = d.dataset.mode !== tf.mode.value; });
  });
  tf.onsubmit = async (e) => {
    e.preventDefault();
    const out = $('#agTestOut');
    const body = tf.mode.value === 'site' ? { url: tf.url.value.trim() }
      : { company: tf.company.value.trim(), city: tf.city.value.trim(), industry: tf.industry.value.trim(), note: tf.note.value.trim() };
    if (!body.url && !body.company) { toast('Podaj stronę albo nazwę firmy.', true); return; }
    const btn = tf.querySelector('button'); btn.disabled = true; btn.textContent = 'Piszę 3 maile… (do 2 minut)';
    out.innerHTML = '';
    try {
      const r = await api('/agents/handlowiec/test-send', { method: 'POST', body });
      out.innerHTML = `<div class="notice info">Wysłane na ${esc(r.to)}. Sprawdź skrzynkę. Poniżej to samo:</div>`
        + r.mails.map((m, i) => `<div class="agMail" style="margin-bottom:12px"><p class="small muted" style="margin:0 0 6px">${OFERTA[m.offer]} · haczyk: ${esc((cfg.hooks?.[m.hook] || {}).name || '—')}</p>
          <p class="agMailSubj">${esc(m.subject)}</p><div class="agMailBody" data-i="${i}"></div></div>`).join('');
      r.mails.forEach((m, i) => { out.querySelector(`[data-i="${i}"]`).innerHTML = m.html; });
    } catch (err) { out.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`; }
    btn.disabled = false; btn.textContent = 'Wyślij mi 3 testowe maile';
  };
  $('#agPrev').onsubmit = async (e) => {
    e.preventDefault();
    const out = $('#agPrevOut');
    out.innerHTML = '<div class="empty">Audyt strony i pisanie… (do minuty)</div>';
    try {
      const r = await api('/agents/handlowiec/preview', { method: 'POST', body: { url: e.target.url.value, offer: e.target.offer.value } });
      out.innerHTML = `<div class="card">
        <p class="small muted">Strona ${esc(r.audit.host)}: ${r.audit.quality === 'dobra' ? 'porządna' : 'do poprawy'} (${r.audit.score} pkt) · oferta: ${OFERTA[r.offer]} · adres: ${esc(r.audit.email || 'nie znaleziono')}<br>
        Obserwacje: ${r.audit.reasons.map(esc).join('; ') || 'brak'}<br>Haczyk: ${esc(r.angle || '—')}</p>
        <p class="small muted">Haczyk: ${esc((cfg.hooks?.[r.hook] || {}).name || '—')}. Tak zobaczy to firma, linki są klikalne:</p>
        <div class="agMail"><p class="agMailSubj">${esc(r.subject)}</p><div class="agMailBody"></div></div></div>`;
      // HTML maila buduje serwer z naszego tekstu (escapowany), wstawiamy go bez skryptów.
      out.querySelector('.agMailBody').innerHTML = r.html;
    } catch (err) { out.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`; }
  };
}

async function odpowiedzi(box) {
  const all = new URLSearchParams(location.hash.split('?')[1] || '').get('all');
  const { replies } = await api(`/agents/handlowiec/replies${all ? '?all=1' : ''}`);
  box.innerHTML = `
    <p class="sub">Firmy, które odpisały. Agent ocenił, jak pilna jest sprawa, i zapisał szkic odpowiedzi w Gmailu, w tym samym wątku. Nic nie wysyła sam: przeczytaj, popraw i wyślij z Gmaila.
      <a href="#/agenci/szczegoly?tab=odpowiedzi${all ? '' : '&all=1'}">${all ? 'Pokaż tylko nowe' : 'Pokaż też obsłużone'}</a></p>
    ${replies.length ? replies.map((r) => {
      const [nazwa, klasa] = KAT_ODP[r.category] || [r.category, ''];
      const link = gmailLink(r.thread_id);
      return `<div class="card" style="margin-bottom:1px">
        <div class="row" style="justify-content:space-between;flex-wrap:wrap;gap:8px">
          <span><span class="tag ${klasa}">${nazwa}</span> <strong>${esc(r.company || r.domain || r.from_addr)}</strong>
            <span class="muted small">${esc(r.from_addr || '')} · ${fmtDateTime(r.received_at)} · ${OFERTA[r.offer] || ''}</span></span>
          <span class="row" style="gap:8px">${link ? `<a class="btn sm" href="${link}" target="_blank" rel="noopener">Otwórz w Gmailu</a>` : ''}
            ${r.status === 'nowa' ? `<button class="btn ghost sm" data-done="${r.id}">Obsłużone</button>` : '<span class="muted small">obsłużone</span>'}</span>
        </div>
        <p style="margin:.6rem 0 .3rem">${esc(r.summary || r.snippet || '')}</p>
        ${r.draft_body ? `<details><summary class="small muted">Szkic odpowiedzi (jest już w Gmailu)</summary>
          <pre style="white-space:pre-wrap;font:inherit;font-size:.88rem">${esc(r.draft_body)}</pre></details>` : ''}
      </div>`;
    }).join('') : '<div class="empty">Brak nowych odpowiedzi.</div>'}`;
  box.querySelectorAll('[data-done]').forEach((b) => {
    b.onclick = async () => { await api(`/agents/handlowiec/replies/${b.dataset.done}`, { method: 'PATCH', body: { status: 'obsluzona' } }); render(); };
  });
}

async function maile(box) {
  const { messages } = await api('/agents/handlowiec/messages?limit=150');
  box.innerHTML = `<p class="sub">Ostatnie maile agenta: w kolejce, wysłane i pominięte. Kliknij temat, żeby przeczytać treść.</p>
    <div class="card" style="padding:0">${table(['Kiedy', 'Firma', 'Temat', 'Oferta', 'Stan', ''], messages, (m) => {
      const [n, k] = STAN_MAILA[m.status] || [m.status, ''];
      return `<tr>
        <td class="small muted">${fmtDateTime(m.sent_at || m.created_at)}</td>
        <td class="small">${esc(m.company || m.domain || '')}<br><span class="muted">${esc(m.to_email)}</span></td>
        <td class="small"><a href="#" data-show="${m.id}">${esc(m.subject)}</a>${m.kind === 'followup' ? ' <span class="tag">przypomnienie</span>' : ''}</td>
        <td class="small">${OFERTA[m.offer] || ''}</td>
        <td><span class="tag ${k}">${n}</span>${m.reply_category ? ` <span class="tag ${(KAT_ODP[m.reply_category] || [])[1] || ''}">${(KAT_ODP[m.reply_category] || [m.reply_category])[0]}</span>` : ''}
          ${m.error && m.status !== 'sent' ? `<br><span class="muted small">${esc(m.error)}</span>` : ''}</td>
        <td>${m.status === 'agent_queued' ? `<button class="btn ghost sm" data-drop="${m.id}">Nie wysyłaj</button>` : ''}</td></tr>`;
    })}</div>`;
  box.querySelectorAll('[data-show]').forEach((a) => {
    a.onclick = (e) => {
      e.preventDefault();
      const m = messages.find((x) => String(x.id) === a.dataset.show);
      openModal(m.subject, `<p class="small muted">Do: ${esc(m.to_email)} · ${OFERTA[m.offer] || ''}</p>
        <pre style="white-space:pre-wrap;font:inherit">${esc(m.body)}</pre>
        ${gmailLink(m.gmail_thread_id) ? `<p><a href="${gmailLink(m.gmail_thread_id)}" target="_blank" rel="noopener">Otwórz wątek w Gmailu</a></p>` : ''}`, async () => {});
    };
  });
  box.querySelectorAll('[data-drop]').forEach((b) => {
    b.onclick = async () => { await api(`/agents/handlowiec/messages/${b.dataset.drop}`, { method: 'DELETE' }); toast('Usunięte z kolejki.'); render(); };
  });
}

async function firmy(box) {
  const stage = new URLSearchParams(location.hash.split('?')[1] || '').get('stage') || '';
  const { leads } = await api(`/agents/handlowiec/leads${stage ? `?stage=${stage}` : ''}`);
  box.innerHTML = `
    <div class="card" style="margin-bottom:20px"><h3>Import listy firm (np. bez stron)</h3>
      <p class="small" style="margin-top:0">Wklej tabelę z arkusza albo wybierz plik CSV. Kolumny: <strong>Firma, E-mail, Miasto, Branża, Strona, Notatka</strong>.
        Wystarczy firma i e-mail. Puste pole „Strona” albo „brak” oznacza firmę bez strony. Agent sprawdzi każdą w Gmailu i zajmie się nimi przed Homebookiem.</p>
      <textarea class="inp" id="agImpText" style="min-height:9rem" placeholder="Firma;E-mail;Miasto;Branża;Strona;Notatka
Stolarnia Kowalski;kowalski@gmail.com;Gliwice;stolarstwo;brak;tylko Facebook, 40 opinii w Google"></textarea>
      <div class="row" style="gap:10px;flex-wrap:wrap;margin-top:10px">
        <input type="file" id="agImpFile" accept=".csv,.tsv,.txt">
        <button class="btn sm" id="agImp" type="button">Importuj</button>
        <button class="btn ghost sm" id="agImpPrompt" type="button">Skopiuj polecenie dla ChatGPT</button></div>
      <div id="agImpOut" style="margin-top:12px"></div></div>
    <p class="sub">Firmy, które agent znalazł i sprawdził.
    ${['', ...Object.keys(ETAP)].map((k) => `<a href="#/agenci/szczegoly?tab=firmy${k ? `&stage=${k}` : ''}" style="margin-left:10px;${k === stage ? 'font-weight:600' : ''}">${k ? ETAP[k] : 'wszystkie'}</a>`).join('')}</p>
    <div class="card" style="padding:0">${table(['Firma', 'Miasto / branża', 'Ocena strony', 'Etap', 'Uwagi'], leads, (l) => `<tr>
      <td class="small"><a href="#/leady/${l.id}">${esc(l.company || l.domain)}</a><br><span class="muted">${esc(l.domain || '')} ${esc(l.email || '')}</span></td>
      <td class="small">${esc(l.city || '—')}<br><span class="muted">${esc(l.industry || '')}</span></td>
      <td>${l.score ? scoreTag(l.score * 10 > 100 ? 100 : l.score * 10) : '—'}</td>
      <td><span class="tag">${ETAP[l.agent_stage] || esc(l.agent_stage || '')}</span></td>
      <td class="small muted">${esc(l.agent_note || '')}</td></tr>`)}</div>`;
  $('#agImpFile').onchange = async (e) => { const f = e.target.files[0]; if (f) $('#agImpText').value = await f.text(); };
  $('#agImpPrompt').onclick = async () => {
    const txt = `Znajdź 30 firm z branży [BRANŻA] w [MIASTO / WOJEWÓDZTWO], które NIE MAJĄ własnej strony internetowej (mają tylko profil w Google, na Facebooku albo w katalogu), ale podają publicznie adres e-mail. Sprawdź, że strona naprawdę nie istnieje. Wynik podaj jako tabelę z kolumnami oddzielonymi średnikiem, z nagłówkiem: Firma;E-mail;Miasto;Branża;Strona;Notatka. W kolumnie Strona wpisz "brak". W Notatce napisz krótko, co wiesz o firmie (np. liczba opinii w Google, czym się zajmuje). Nie wymyślaj adresów e-mail: tylko takie, które firma sama podaje.`;
    try { await navigator.clipboard.writeText(txt); toast('Skopiowano. Wklej w ChatGPT i uzupełnij branżę i miasto.'); }
    catch { openModal('Polecenie dla ChatGPT', `<textarea class="inp" style="min-height:12rem">${esc(txt)}</textarea>`, async () => {}); }
  };
  $('#agImp').onclick = async (e) => {
    const out = $('#agImpOut');
    e.target.disabled = true;
    try {
      const r = await api('/agents/handlowiec/import', { method: 'POST', body: { text: $('#agImpText').value } });
      out.innerHTML = `<div class="notice ${r.added ? 'info' : 'warn'}">Dodano ${r.added} firm. ${r.skipped.length ? `Pominięto ${r.skipped.length}:` : ''}
        ${r.skipped.slice(0, 30).map((x) => `<br>• ${esc(x.firma)}: ${esc(x.powod)}`).join('')}</div>`;
      if (r.added) setTimeout(render, 2500);
    } catch (err) { out.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`; }
    e.target.disabled = false;
  };
}

async function strategia(box, { settings: cfg, playbook }) {
  const { playbooks } = await api('/agents/handlowiec/playbooks');
  box.innerHTML = `
    <p class="sub">Strategia to stała instrukcja sprzedażowa, którą ustawiasz sam. Wnioski to to, czego agent nauczył się na wynikach:
      co poniedziałek o 6:20 analizuje odpowiedzi z 4 tygodni i zapisuje nową wersję. Możesz ją poprawić albo wrócić do starszej.</p>
    <div class="grid g2">
      <div class="card"><h3>Strategia sprzedażowa (od Ciebie)</h3>
        <textarea class="inp" id="agStrategy" style="min-height:22rem">${esc(cfg.strategy)}</textarea>
        <div class="row" style="margin-top:10px;gap:8px"><button class="btn sm" id="agSaveStrategy">Zapisz strategię</button>
          <button class="btn ghost sm" id="agResetStrategy">Przywróć domyślną</button></div></div>
      <div class="card"><h3>Aktualne wnioski agenta ${playbook ? `(wersja #${playbook.id}, ${fmtDate(playbook.created_at)})` : ''}</h3>
        <textarea class="inp" id="agPlaybook" style="min-height:22rem" placeholder="Jeszcze nie ma wniosków. Pojawią się po pierwszym tygodniu wysyłki (min. 20 maili).">${esc(playbook?.content || '')}</textarea>
        <div class="row" style="margin-top:10px;gap:8px"><button class="btn sm" id="agSavePlaybook">Zapisz jako nową wersję</button>
          <button class="btn ghost sm" id="agLearn">Ucz się teraz</button></div></div>
    </div>
    <div class="card" style="margin-top:12px"><h3>Kim jestem: fakty do akapitu przed realizacjami</h3>
      <p class="small muted" style="margin-top:0">Agent pisze z tego 2–3 zdania własnymi słowami, dopasowane do firmy. Wpisz tylko prawdę: to, co naprawdę robisz.</p>
      <textarea class="inp" id="agPos" style="min-height:10rem">${esc(cfg.positioning || '')}</textarea>
      <div class="row" style="margin-top:10px;gap:8px"><button class="btn sm" id="agSavePos">Zapisz</button>
        <button class="btn ghost sm" id="agResetPos">Przywróć domyślne</button></div></div>
    <div class="card" style="margin-top:12px"><h3>Wzór stylu: tak mają brzmieć maile</h3>
      <p class="small muted" style="margin-top:0">Agent pisze w tym tonie i tej długości, ale nie kopiuje treści. <code>[REALIZACJE]</code> to miejsce na listę realizacji. Wklej tu maila, który najbardziej Ci się podoba.</p>
      <textarea class="inp" id="agStyle" style="min-height:16rem">${esc(cfg.styleExample || '')}</textarea>
      <div class="row" style="margin-top:10px;gap:8px"><button class="btn sm" id="agSaveStyle">Zapisz wzór</button>
        <button class="btn ghost sm" id="agResetStyle">Przywróć domyślny</button></div></div>
    <h2 class="sec">Historia wersji</h2>
    ${playbooks.length ? playbooks.map((p) => `<div class="card" style="margin-bottom:1px">
      <div class="row" style="justify-content:space-between"><span><strong>#${p.id}</strong> <span class="muted small">${fmtDateTime(p.created_at)} · ${p.source === 'auto' ? 'nauka agenta' : 'Twoja zmiana'}</span>
        ${p.active ? ' <span class="tag ok">aktywna</span>' : ''}</span>
        ${p.active ? '' : `<button class="btn ghost sm" data-act="${p.id}">Włącz tę wersję</button>`}</div>
      ${p.summary ? `<p class="small" style="white-space:pre-wrap">${esc(p.summary)}</p>` : ''}
      <details><summary class="small muted">Treść</summary><pre style="white-space:pre-wrap;font:inherit;font-size:.88rem">${esc(p.content)}</pre></details>
    </div>`).join('') : '<div class="empty">Brak wersji.</div>'}`;
  const patch = (body, msg) => api('/agents/handlowiec/settings', { method: 'PATCH', body }).then(() => { toast(msg); render(); }).catch((e) => toast(e.message, true));
  $('#agSavePos').onclick = () => patch({ positioning: $('#agPos').value }, 'Zapisane. Działa od następnego maila.');
  $('#agResetPos').onclick = async () => { await api('/agents/handlowiec/settings/reset', { method: 'POST', body: { fields: ['positioning'] } }); render(); };
  $('#agSaveStyle').onclick = () => patch({ styleExample: $('#agStyle').value }, 'Wzór stylu zapisany.');
  $('#agResetStyle').onclick = async () => { await api('/agents/handlowiec/settings/reset', { method: 'POST', body: { fields: ['styleExample'] } }); render(); };
  $('#agSaveStrategy').onclick = () => patch({ strategy: $('#agStrategy').value }, 'Strategia zapisana. Działa od następnego maila.');
  $('#agResetStrategy').onclick = async () => {
    if (!confirm('Przywrócić domyślną strategię?')) return;
    await api('/agents/handlowiec/settings/reset', { method: 'POST', body: { fields: ['strategy'] } }); render();
  };
  $('#agSavePlaybook').onclick = async () => {
    try { await api('/agents/handlowiec/playbooks', { method: 'POST', body: { content: $('#agPlaybook').value } }); toast('Zapisano nową wersję wniosków.'); render(); }
    catch (err) { toast(err.message, true); }
  };
  $('#agLearn').onclick = async (e) => {
    e.target.disabled = true; e.target.textContent = 'Analizuję…';
    try { await api('/agents/handlowiec/learn', { method: 'POST' }); toast('Nowe wnioski zapisane.'); } catch (err) { toast(err.message, true); }
    render();
  };
  box.querySelectorAll('[data-act]').forEach((b) => {
    b.onclick = async () => { await api(`/agents/handlowiec/playbooks/${b.dataset.act}/activate`, { method: 'POST' }); toast('Włączono.'); render(); };
  });
}

async function ustawienia(box, { settings: cfg }) {
  const DNI = [[1, 'pn'], [2, 'wt'], [3, 'śr'], [4, 'cz'], [5, 'pt'], [6, 'sb'], [7, 'nd']];
  const num = (name, label, hint = '') => `<label class="f">${label}<input type="number" min="0" name="${name}" value="${esc(cfg[name])}">${hint ? `<span class="small muted">${hint}</span>` : ''}</label>`;
  const hb = cfg.sources.homebook;
  const gg = cfg.sources.google;
  box.innerHTML = `<form id="agCfg">
    <div class="grid g2">
      <div class="card"><h3>Tempo wysyłki</h3>
        ${num('dailyLimit', 'Maili dziennie (z przypomnieniami)', 'Bezpiecznie dla zwykłego Gmaila: do 30–40.')}
        ${num('hourlyLimit', 'Maks. na godzinę')}
        <div class="row" style="gap:12px">${num('windowStart', 'Wysyłka od godziny')}${num('windowEnd', 'do godziny')}</div>
        <label class="f">Dni wysyłki<span class="row" style="gap:12px;margin-top:8px">${DNI.map(([n, l]) => `<label class="small"><input type="checkbox" name="day" value="${n}" ${cfg.workdays.includes(n) ? 'checked' : ''}> ${l}</label>`).join('')}</span></label>
        <div class="row" style="gap:12px">${num('followUpAfterDays', 'Przypomnienie po (dniach)')}${num('maxFollowUps', 'Ile przypomnień (0 = bez)')}</div>
        ${num('maxWords', 'Maks. słów w mailu')}
        <label class="f">Rezygnacja z wiadomości<select name="unsubscribe">
          <option value="none" ${cfg.unsubscribe === 'none' ? 'selected' : ''}>bez dopisku</option>
          <option value="reply" ${cfg.unsubscribe === 'reply' ? 'selected' : ''}>dopisek „wystarczy odpisać nie”</option>
          <option value="link" ${cfg.unsubscribe === 'link' ? 'selected' : ''}>link do wypisania</option></select></label>
        <label class="f"><input type="checkbox" name="autoLearn" ${cfg.autoLearn ? 'checked' : ''} style="display:inline;width:auto"> Nowe wnioski z nauki włączają się same (bez tego czekają na Twoją akceptację)</label>
        <label class="f">Model AI<input name="model" value="${esc(cfg.model || '')}"></label>
      </div>
      <div class="card"><h3>Podział na oferty (maili dziennie)</h3>
        <p class="small muted" style="margin-top:0">Suma pierwszych maili: <strong id="agSum">${Object.values(cfg.offers).filter((o) => o.on).reduce((a, o) => a + (Number(o.daily) || 0), 0)}</strong> dziennie (plus przypomnienia, razem maks. ${cfg.dailyLimit}).</p>
        ${Object.entries(cfg.offers).map(([k, o]) => `<div style="margin-bottom:18px">
          <div class="row" style="gap:12px;align-items:center"><label class="small"><input type="checkbox" name="on_${k}" ${o.on ? 'checked' : ''}> <strong>${esc(o.name)}</strong></label>
            <label class="small">dziennie <input type="number" min="0" max="100" name="w_${k}" value="${esc(o.daily ?? 10)}" style="width:4.5rem;display:inline"></label>
            <label class="small"><input type="checkbox" name="m_${k}" ${o.meeting ? 'checked' : ''}> proponuj spotkanie na Meet</label></div>
          <p class="small muted" style="margin:.3rem 0">Dla: ${esc(o.for)}</p>
          <textarea class="inp" name="d_${k}" style="min-height:8rem">${esc(o.desc)}</textarea></div>`).join('')}
      </div>
      <div class="card"><h3>Realizacje w mailach</h3>
        <p class="small muted" style="margin-top:0">Agent wstawia je zawsze w tej samej formie, maks. 3, a na końcu „Więcej realizacji: 21project.pl/realizacje/”. Zaznacz, przy których ofertach pokazywać daną stronę.</p>
        ${[...(cfg.portfolio || []), { url: '', offers: ['strona', 'reklamy', 'panel', 'pakiet'] }].map((p) => `<div data-pf class="row" style="gap:10px;flex-wrap:wrap;margin-bottom:10px">
          <input class="inp" name="pfUrl" value="${esc(p.url)}" placeholder="dodaj: domena.pl" style="max-width:14rem;margin:0">
          ${Object.entries(OFERTA).map(([k, n]) => `<label class="small"><input type="checkbox" name="pfOffer" value="${k}" ${(p.offers || []).includes(k) ? 'checked' : ''}> ${n}</label>`).join('')}
        </div>`).join('')}
        <h3 style="margin-top:26px">Haczyki (test A/B)</h3>
        <p class="small muted" style="margin-top:0">Agent daje je po równo. W „Przeglądzie” widać, który ma więcej odpowiedzi.</p>
        ${Object.entries(cfg.hooks || {}).map(([k, hk]) => `<label class="small" style="display:block;margin-bottom:6px"><input type="checkbox" name="hk_on_${k}" ${hk.on ? 'checked' : ''}> <strong>${esc(hk.name)}</strong></label>
          <textarea class="inp" name="hk_${k}" style="min-height:5rem;margin-bottom:14px">${esc(hk.text)}</textarea>`).join('')}
      </div>
      <div class="card"><h3>Kalendarz spotkań (Google Meet)</h3>
        <p class="small muted" style="margin-top:0">Klient wybiera wolny termin na stronie, a wydarzenie z linkiem Meet pojawia się w Twoim Kalendarzu Google. Zajęte godziny z kalendarza są ukryte.</p>
        <label class="f">Link w mailach<input name="bookingUrl" value="${esc(cfg.bookingUrl || '21project.pl/spotkanie/')}"></label>
        <div id="agBooking"><p class="small muted">Wczytywanie ustawień kalendarza…</p></div>
      </div>
      <div class="card"><h3>Źródła firm</h3>
        <label class="small"><input type="checkbox" name="hbOn" ${hb.on ? 'checked' : ''}> Homebook</label>
        <label class="f">Kategorie (po jednej w linii)<textarea class="inp" name="hbCat" style="min-height:7rem">${esc(hb.categories.join('\n'))}</textarea></label>
        <label class="f">Województwa<textarea class="inp" name="hbReg" style="min-height:7rem">${esc(hb.regions.join('\n'))}</textarea></label>
        <label class="small"><input type="checkbox" name="ggOn" ${gg.on ? 'checked' : ''}> Wyszukiwanie Google</label>
        <label class="f">Zapytania ({city} = miasto)<textarea class="inp" name="ggQ" style="min-height:7rem">${esc(gg.queries.join('\n'))}</textarea></label>
        <label class="f">Miasta<textarea class="inp" name="ggC" style="min-height:7rem">${esc(gg.cities.join('\n'))}</textarea></label>
      </div>
      <div class="card"><h3>Zakazane zwroty (brzmią jak AI)</h3>
        <textarea class="inp" name="forbidden" style="min-height:22rem">${esc(cfg.forbidden.join('\n'))}</textarea>
        <p class="small muted">Mail z takim zwrotem, długim myślnikiem albo wykrzyknikiem wraca do poprawki, a jeśli dalej nie przejdzie kontroli, nie zostaje wysłany.</p>
      </div>
    </div>
    <div class="row" style="margin-top:18px;gap:10px"><button class="btn">Zapisz ustawienia</button>
      <button type="button" class="btn ghost" id="agReset">Przywróć domyślne oferty, realizacje, haczyki, źródła i zwroty</button></div>
  </form>`;
  // Ustawienia kalendarza mają osobny zapis (to funkcja panelu, nie tylko agenta).
  api('/calendar/booking').then(({ settings: b }) => {
    const DN = [[1, 'pn'], [2, 'wt'], [3, 'śr'], [4, 'cz'], [5, 'pt'], [6, 'sb'], [7, 'nd']];
    const n = (k, l) => `<label class="f">${l}<input type="number" min="0" data-b="${k}" value="${esc(b[k])}"></label>`;
    $('#agBooking').innerHTML = `
      <label class="small"><input type="checkbox" data-b="enabled" ${b.enabled ? 'checked' : ''}> rezerwacje włączone</label>
      <label class="f" style="margin-top:12px">Tytuł spotkania<input data-b="title" value="${esc(b.title)}"></label>
      <div class="row" style="gap:12px">${n('dayStart', 'Od godziny')}${n('dayEnd', 'Do godziny')}</div>
      <div class="row" style="gap:12px">${n('slotMinutes', 'Długość (min)')}${n('bufferMinutes', 'Przerwa (min)')}</div>
      <div class="row" style="gap:12px">${n('minNoticeHours', 'Najwcześniej za (godz.)')}${n('horizonDays', 'Na ile dni do przodu')}</div>
      <label class="f">Dni<span class="row" style="gap:12px;margin-top:8px">${DN.map(([d, l]) => `<label class="small"><input type="checkbox" data-bday="${d}" ${b.workdays.includes(d) ? 'checked' : ''}> ${l}</label>`).join('')}</span></label>
      <button type="button" class="btn sm" id="agBookSave">Zapisz kalendarz</button>
      <a class="btn ghost sm" href="https://21project.pl/spotkanie/" target="_blank" rel="noopener">Otwórz stronę rezerwacji</a>`;
    $('#agBookSave').onclick = async () => {
      const body = { workdays: [...document.querySelectorAll('[data-bday]:checked')].map((x) => Number(x.dataset.bday)) };
      document.querySelectorAll('[data-b]').forEach((x) => { body[x.dataset.b] = x.type === 'checkbox' ? x.checked : x.type === 'number' ? Number(x.value) : x.value; });
      try { await api('/calendar/booking', { method: 'PATCH', body }); toast('Kalendarz zapisany.'); } catch (err) { toast(err.message, true); }
    };
  }).catch((err) => { $('#agBooking').innerHTML = `<p class="small" style="color:var(--bad)">${esc(err.message)}</p>`; });
  $('#agCfg').onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    const body = {
      dailyLimit: f.dailyLimit.value, hourlyLimit: f.hourlyLimit.value, windowStart: f.windowStart.value, windowEnd: f.windowEnd.value,
      followUpAfterDays: f.followUpAfterDays.value, maxFollowUps: f.maxFollowUps.value, maxWords: f.maxWords.value,
      workdays: [...f.querySelectorAll('[name=day]:checked')].map((x) => Number(x.value)),
      unsubscribe: f.unsubscribe.value, autoLearn: f.autoLearn.checked, model: f.model.value.trim(),
      forbidden: lines(f.forbidden.value),
      offers: Object.fromEntries(Object.keys(cfg.offers).map((k) => [k, { on: f[`on_${k}`].checked, daily: f[`w_${k}`].value, meeting: f[`m_${k}`].checked, desc: f[`d_${k}`].value }])),
      bookingUrl: f.bookingUrl.value,
      portfolio: [...f.querySelectorAll('[data-pf]')].map((row) => ({
        url: row.querySelector('[name=pfUrl]').value,
        offers: [...row.querySelectorAll('[name=pfOffer]:checked')].map((x) => x.value),
      })).filter((p) => p.url.trim()),
      hooks: Object.fromEntries(Object.keys(cfg.hooks || {}).map((k) => [k, { on: f[`hk_on_${k}`].checked, text: f[`hk_${k}`].value }])),
      sources: {
        homebook: { on: f.hbOn.checked, categories: lines(f.hbCat.value), regions: lines(f.hbReg.value) },
        google: { on: f.ggOn.checked, queries: lines(f.ggQ.value), cities: lines(f.ggC.value) },
      },
    };
    try { await api('/agents/handlowiec/settings', { method: 'PATCH', body }); toast('Ustawienia zapisane.'); render(); }
    catch (err) { toast(err.message, true); }
  };
  $('#agReset').onclick = async () => {
    if (!confirm('Przywrócić domyślne oferty, źródła i listę zwrotów?')) return;
    await api('/agents/handlowiec/settings/reset', { method: 'POST', body: { fields: ['offers', 'sources', 'forbidden', 'portfolio', 'hooks'] } });
    toast('Przywrócono.'); render();
  };
}

async function dziennik(box) {
  const { log } = await api('/agents/handlowiec/log?limit=200');
  const KL = { error: 'bad', warn: 'warn', alert: 'bad', report: 'ok', action: '', info: '' };
  const NAZWA = { error: 'błąd', warn: 'uwaga', alert: 'pilne', report: 'raport', action: 'zrobione', info: 'info' };
  box.innerHTML = `<p class="sub">Wszystko, co agent zrobił, po kolei. Odświeża się co minutę.</p>
    <div class="card" style="padding:0">${table(['Kiedy', 'Co', ''], log, (r) => `<tr>
      <td class="small muted" style="white-space:nowrap">${fmtDateTime(r.ts)}</td>
      <td><span class="tag ${KL[r.kind] || ''}">${NAZWA[r.kind] || esc(r.kind)}</span></td>
      <td class="small" style="white-space:pre-wrap">${esc(r.message)}</td></tr>`)}</div>`;
}

/* --- Tablica: kartki i pliki --- */

const KOLORY = [
  ['zolta', 'żółta'], ['biala', 'biała'], ['zielona', 'zielona'],
  ['rozowa', 'różowa'], ['niebieska', 'niebieska'],
];

/* Kolejność decyduje o kolejności na liście statusów. */
const STATUSY = [
  ['do-zrobienia', 'Do zrobienia'],
  ['czekam-na-materialy', 'Czekam na materiały'],
  ['w-trakcie', 'W trakcie'],
  ['do-poprawek', 'Do poprawek'],
  ['wycena-wyslana', 'Wycena wysłana'],
  ['czeka-na-odpowiedz', 'Czeka na odpowiedź'],
  ['wstrzymane', 'Wstrzymane'],
  ['zrobione', 'Zrobione'],
];
/* Statusy, w których piłka jest po stronie klienta — plakietka na bursztynowo. */
const CZEKA_NA_KLIENTA = ['czekam-na-materialy', 'wycena-wyslana', 'czeka-na-odpowiedz'];
const nazwaStatusu = (k) => (STATUSY.find(([key]) => key === k) || [, k])[1];


/* --- Briefy od klientów ----------------------------------------------------
   Zamiast wyciągać kontekst przez trzy telefony i pięć maili, klient dostaje link
   do formularza. Komplet odpowiedzi ląduje tutaj, przy kartkach i plikach — czyli
   tam, gdzie i tak zaglądasz, zaczynając projekt. */

const STAN_BRIEFU = { wyslany: 'wysłany', otwarty: 'otwarty przez klienta', wypelniony: 'wypełniony' };
const KLASA_BRIEFU = { wypelniony: 'ok', otwarty: 'warn' };

function sekcjaBriefow(dane) {
  const b = dane?.briefy || [];
  return `
    <h2 class="sec">Briefy od klientów${dane?.nowe ? ` <span class="tag ok">${dane.nowe} nowe</span>` : ''}</h2>
    <p class="sub">Wysyłasz link, klient opisuje styl, kolory, inspiracje i priorytety. Wypełniony brief wraca tutaj.</p>
    <div class="row" style="margin-bottom:14px"><button class="btn sm" id="btnNowyBrief">Nowy brief</button></div>
    ${b.length ? `<div class="card">${table(['Klient', 'Stan', 'Kiedy', 'Akcje'], b, (x) => `<tr${
        x.status === 'wypelniony' && !x.przeczytany ? ' style="font-weight:600"' : ''}>
      <td>${x.firma
          ? `<a href="#" data-brief="${x.id}">${esc(x.firma)}</a><br><span class="muted small">${esc(x.email || '')}</span>`
          : `${esc(x.etykieta || 'bez nazwy')}<br><span class="muted small">czeka na wypełnienie</span>`}</td>
      <td><span class="tag ${KLASA_BRIEFU[x.status] || ''}">${STAN_BRIEFU[x.status] || x.status}</span>
        ${x.otwarcia ? `<br><span class="muted small">otwarty ${x.otwarcia}×</span>` : ''}</td>
      <td class="small">${fmtDate(x.wypelniony_at || x.created_at)}</td>
      <td>${x.status === 'wypelniony'
          ? `<button class="btn ghost sm" data-brief="${x.id}">Zobacz odpowiedzi</button>
             <button class="btn ghost sm" data-plik="${x.id}" data-firma="${esc(x.firma || '')}">Pobierz</button>`
          : `<button class="btn ghost sm" data-linkbrief="${esc(x.token)}">Kopiuj link</button>`}
        <button class="btn ghost sm" data-delbrief="${x.id}">Usuń</button></td></tr>`)}</div>`
      : '<div class="empty">Nie ma jeszcze żadnego briefu. Kliknij „Nowy brief", a dostaniesz link do wysłania klientowi.</div>'}
  `;
}

function wireBriefy() {
  const nowy = $('#btnNowyBrief');
  if (nowy) nowy.onclick = () => openModal('Nowy brief',
    `<label class="f">Dla kogo? <span class="muted small">(tylko dla Ciebie, klient tego nie widzi)</span>
      <input class="inp" name="etykieta" placeholder="np. Pracownia Kowalska" autofocus></label>`,
    async (d) => {
      const { brief } = await api('/briefs', { method: 'POST', body: { etykieta: d.etykieta } });
      const adres = `${location.origin}/brief/${brief.token}`;
      try { await navigator.clipboard.writeText(adres); toast('Link skopiowany — wyślij go klientowi.'); }
      catch { toast('Brief utworzony.'); }
      render();
    });

  view.querySelectorAll('[data-linkbrief]').forEach((el) => {
    el.onclick = async () => {
      const adres = `${location.origin}/brief/${el.dataset.linkbrief}`;
      try { await navigator.clipboard.writeText(adres); toast('Link skopiowany.'); }
      catch { openModal('Link do briefu', `<label class="f">Skopiuj i wyślij<input class="inp" value="${esc(adres)}"></label>`, () => {}); }
    };
  });

  view.querySelectorAll('[data-brief]').forEach((el) => {
    el.onclick = async (e) => {
      e.preventDefault();
      const { brief } = await api(`/briefs/${el.dataset.brief}`);
      pokazBrief(brief);
      if (!brief.przeczytany) {
        await api(`/briefs/${brief.id}/przeczytany`, { method: 'POST' }).catch(() => {});
      }
    };
  });

  view.querySelectorAll('[data-plik]').forEach((el) => {
    el.onclick = async () => {
      // Zwykły odnośnik nie dołożyłby nagłówka z sesją, więc pobieramy przez fetch
      // i dopiero gotowy plik podsuwamy przeglądarce.
      try {
        const res = await fetch(`/api/admin/briefs/${el.dataset.plik}/plik`, { headers: naglowki() });
        if (!res.ok) throw new Error('Nie udało się pobrać pliku.');
        const tekst = await res.text();
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([tekst], { type: 'text/markdown;charset=utf-8' }));
        a.download = `brief-${(el.dataset.firma || 'klient').toLowerCase()
          .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.md`;
        document.body.append(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast('Ściąga pobrana.');
      } catch (err) { toast(err.message, true); }
    };
  });

  view.querySelectorAll('[data-delbrief]').forEach((el) => {
    el.onclick = async () => {
      if (!confirm('Usunąć ten brief razem z odpowiedziami?')) return;
      await api(`/briefs/${el.dataset.delbrief}`, { method: 'DELETE' });
      toast('Usunięte.'); render();
    };
  });
}

/** Odpowiedzi grupujemy sekcjami tak samo jak w formularzu — czyta się je wtedy jak dokument, nie jak zrzut bazy. */
function pokazBrief(b) {
  const sekcje = [];
  for (const p of b.pola) {
    if (!sekcje.length || sekcje[sekcje.length - 1].tytul !== p.sekcja) sekcje.push({ tytul: p.sekcja, pola: [] });
    sekcje[sekcje.length - 1].pola.push(p);
  }
  const wartosc = (p) => {
    if (p.typ === 'ocena') {
      const n = Number(p.wartosc) || 0;
      return `<span style="letter-spacing:2px">${'●'.repeat(n)}${'○'.repeat(5 - n)}</span> <span class="muted small">${n}/5</span>`;
    }
    if (Array.isArray(p.wartosc)) return p.wartosc.map((v) => `<span class="tag">${esc(v)}</span>`).join(' ');
    const t = String(p.wartosc);
    if (/^https?:\/\//i.test(t)) return `<a href="${esc(t)}" target="_blank" rel="noopener">${esc(t)}</a>`;
    return esc(t).replace(/\n/g, '<br>');
  };
  modal.innerHTML = `<h3>${esc(b.firma || 'Brief')}</h3>
    <p class="muted small" style="margin:-6px 0 18px">${esc(b.email || '')}${
      b.wypelniony_at ? ' · wypełniony ' + fmtDateTime(b.wypelniony_at) : ''}</p>
    <div style="max-height:62vh;overflow:auto;padding-right:6px">
      ${sekcje.map((s) => `<h4 class="sec" style="margin:18px 0 8px">${esc(s.tytul)}</h4>
        ${s.pola.map((p) => `<div style="margin:0 0 12px">
          <div class="muted small">${esc(p.etykieta)}</div>
          <div>${wartosc(p)}</div></div>`).join('')}`).join('')}
    </div>
    <div class="row end" style="margin-top:18px"><button class="btn" id="zamknijBrief">Zamknij</button></div>`;
  modal.showModal();
  $('#zamknijBrief').onclick = () => modal.close();
}

views['/notatnik'] = async () => {
  const params = new URLSearchParams(location.hash.split('?')[1] || '');
  const showDone = params.get('done') === '1';
  const folder = params.get('folder') || '';
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';

  const [{ notes, doneCount, licznik }, filesData, briefy] = await Promise.all([
    api(`/board/notes${showDone ? '?done=1' : ''}`),
    api(`/board/files${folder ? `?folder=${encodeURIComponent(folder)}` : ''}`),
    api('/briefs').catch(() => ({ briefy: [], nowe: 0 })),
  ]);
  const { files, folders } = filesData;

  view.innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div>
        <h1 class="page">Tablica</h1>
        <p class="sub">Kartki z tym, co do zrobienia, i pliki pod ręką. Wszystko zapisuje się od razu.</p>
        ${podsumowanieStatusow(licznik, showDone)}
      </div>
      <div class="row">
        <a class="btn ghost sm" href="#/notatnik${showDone ? '' : '?done=1'}">
          ${showDone ? 'Ukryj zrobione' : `Pokaż zrobione (${doneCount})`}</a>
        <button class="btn" id="btnNewNote">Nowa kartka</button>
        <button class="btn ghost sm" id="btnRefreshBoard">Wczytaj zapisane zmiany</button>
        <button class="btn ghost sm" id="btnBoardBackups">Kopie i przywracanie</button>
      </div>
    </div>

    <div class="boardTools">
      <label>Szukaj klienta<input class="inp" id="boardSearch" placeholder="Nazwa, e-mail lub treść"></label>
      <label for="boardFilter">Pokaż<select class="inp" id="boardFilter" aria-label="Pokaż">
        <option value="all">Wszystkie kartki</option><option value="mine">Ruch po mojej stronie</option>
        <option value="waiting">Czekam na klienta</option><option value="review">Do sprawdzenia / brak adresu</option>
        <option value="due">Z terminem</option>
      </select></label>
    </div>
    <p class="small muted">Aktualizacja z Gmaila: napisz w czacie „zaktualizuj tablicę”. Asystent przeczyta wątki i zapisze ustalenia tutaj. „Wczytaj zapisane zmiany” odświeża widok, nie analizuje poczty.</p>
    ${notes.length ? pickGroup('notatki', `
      <div class="notes" id="boardCards">${notes.map(noteCard).join('')}</div>`) : `
      <div class="empty">
        Tablica jest pusta. Pierwsza kartka to zwykle lista rzeczy, o których łatwo zapomnieć.
      </div>`}

    ${sekcjaBriefow(briefy)}

    <h2 class="sec">Pliki</h2>
    <p class="sub">Umowy, logotypy, materiały od klientów. Do 25 MB na plik.</p>

    <div class="row" style="margin-bottom:14px">
      <a class="btn ${folder ? 'ghost' : ''} sm" href="#/notatnik">Wszystkie (${folders.reduce((n, f) => n + f.n, 0)})</a>
      ${folders.map((f) => `<a class="btn ${folder === f.folder ? '' : 'ghost'} sm"
        href="#/notatnik?folder=${encodeURIComponent(f.folder)}">${esc(f.folder)} (${f.n})</a>`).join('')}
    </div>

    <form class="card" id="uploadForm" style="margin-bottom:14px">
      <div class="row">
        <input class="inp" name="folder" style="max-width:14rem;margin:0" placeholder="Folder (np. nazwa klienta)"
               value="${esc(folder)}" list="folderList">
        <datalist id="folderList">${folders.map((f) => `<option value="${esc(f.folder)}">`).join('')}</datalist>
        <label class="filePick">
          <input type="file" name="files" id="filePicker" multiple required>
          <span id="filePickLabel">Wybierz pliki</span>
        </label>
        <button class="btn sm" type="submit">Wgraj</button>
      </div>
      <p class="small muted" style="margin:10px 0 0">Pusty folder trafi do „Ogólne".</p>
    </form>

    ${pickGroup('pliki', `<div class="card" style="padding:0">
      ${table(['', 'Nazwa', 'Folder', 'Rozmiar', 'Dodany', ''], files, (f) => `<tr>
        <td>${pick(f.id)}</td>
        <td><a href="/api/admin/board/files/${f.id}/download">${esc(f.original_name)}</a></td>
        <td class="small muted">${esc(f.folder)}</td>
        <td class="small muted">${fmtBytes(f.size)}</td>
        <td class="small muted">${fmtDate(f.created_at)}</td>
        <td><button class="btn ghost sm" data-delfile="${f.id}">Usuń</button></td></tr>`)}
    </div>`)}`;

  const refreshSelection = bulkWire('notatki', (id) => api(`/board/notes/${id}`, { method: 'DELETE' }), { label: 'kartek', visibleOnly: true });
  wireBriefy();
  bulkWire('pliki', (id) => api(`/board/files/${id}`, { method: 'DELETE' }), { label: 'plików' });

  $('#btnNewNote').onclick = () => noteModal();
  $('#btnBoardBackups').onclick = boardBackups;
  $('#btnRefreshBoard').onclick = () => render();
  const filterCards = () => {
    const query = $('#boardSearch').value.toLocaleLowerCase('pl');
    const filter = $('#boardFilter').value;
    for (const n of notes) {
      const card = view.querySelector(`[data-card-id="${n.id}"]`);
      const a = n.mail_summary;
      const searchable = [n.title, n.body, n.contact_emails, a?.summary, a?.next_step].join(' ').toLocaleLowerCase('pl');
      const match = filter === 'all' || (filter === 'mine' && (a?.owner === 'Jakub' || ['do-zrobienia','do-poprawek','w-trakcie'].includes(n.status)))
        || (filter === 'waiting' && (a?.owner === 'Klient' || CZEKA_NA_KLIENTA.includes(n.status)))
        || (filter === 'review' && (!n.contact_emails || !a || a.needs_review))
        || (filter === 'due' && (n.due_date || a?.due_date));
      if (card) card.hidden = !match || !searchable.includes(query);
    }
    refreshSelection?.();
  };
  $('#boardSearch').oninput = filterCards;
  $('#boardFilter').onchange = filterCards;


  view.querySelectorAll('[data-note-edit]').forEach((b) => {
    b.onclick = async () => {
      const n = notes.find((x) => String(x.id) === b.dataset.noteEdit);
      noteModal(n);
    };
  });
  view.querySelectorAll('[data-note-status]').forEach((sel) => {
    sel.onchange = async () => {
      await api(`/board/notes/${sel.dataset.noteStatus}`, { method: 'PATCH', body: { status: sel.value } });
      toast(`Przeniesione: ${nazwaStatusu(sel.value)}`);
      render();
    };
  });
  view.querySelectorAll('[data-note-pin]').forEach((b) => {
    b.onclick = async () => {
      await api(`/board/notes/${b.dataset.notePin}`, { method: 'PATCH', body: { pinned: b.dataset.pinned !== '1' } });
      render();
    };
  });
  view.querySelectorAll('[data-note-del]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Usunąć tę kartkę?')) return;
      await api(`/board/notes/${b.dataset.noteDel}`, { method: 'DELETE' });
      render();
    };
  });
  wireNoteDrag($('#boardCards'));
  view.querySelectorAll('[data-delfile]').forEach((b) => {
    b.onclick = async () => {
      if (!confirm('Usunąć plik na stałe?')) return;
      await api(`/board/files/${b.dataset.delfile}`, { method: 'DELETE' });
      render();
    };
  });

  // Natywna kontrolka pliku pisze po angielsku i nie da się jej przetłumaczyć —
  // chowamy ją i pokazujemy własną etykietę z liczbą wybranych plików.
  $('#filePicker').onchange = (e) => {
    const n = e.target.files.length;
    $('#filePickLabel').textContent = n === 0 ? 'Wybierz pliki'
      : n === 1 ? e.target.files[0].name
      : `wybrano ${n} plików`;
  };

  $('#uploadForm').onsubmit = async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Wgrywam…';
    try {
      // Pliki idą formularzem, nie JSON-em — dlatego z pominięciem api().
      const res = await fetch('/api/admin/board/files', { method: 'POST', body: new FormData(e.target) });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Błąd ${res.status}`);
      toast(`Wgrano ${data.files.length} plik(ów).`);
      render();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = 'Wgraj';
    }
  };
};

/** Jedna linijka nad tablicą: ile kartek w jakim statusie, bez dzielenia listy. */
function podsumowanieStatusow(licznik, showDone) {
  const czesci = STATUSY
    .filter(([k]) => (licznik[k] || 0) > 0 && (showDone || k !== 'zrobione'))
    .map(([k, l]) => `<span class="statusSum ${CZEKA_NA_KLIENTA.includes(k) ? 'statusSum--czeka' : ''}">
      <b>${licznik[k]}</b> ${l.toLowerCase()}</span>`);
  return czesci.length ? `<p class="statusSums">${czesci.join('')}</p>` : '';
}

function noteMailSummary(a) {
  if (!a) return '<div class="note__mail small">Jeszcze nie sprawdzono korespondencji.</div>';
  return `<section class="note__mail" aria-label="Ustalenia z Gmaila">
    <div class="note__eyebrow">Z Gmaila ${a.needs_review ? '· DO SPRAWDZENIA' : ''}</div>
    <p>${esc(a.summary)}</p>
    <div class="note__next"><b>Ruch: ${esc(a.owner)}</b><br>${esc(a.next_step)}</div>
    ${a.due_date ? `<p><b>Termin z maila: ${esc(fmtDate(a.due_date))}</b></p>` : ''}
    <details><summary>Dowody i zakres sprawdzenia</summary>
      <p class="small">${a.manual ? 'Ustalenia zapisane po przeglądzie korespondencji.' : `Sprawdzono ${a.message_count} wiadomości / ${a.thread_count} wątków.`}
      Ostatni kontakt: ${esc(fmtDateTime(a.last_contact))}. Aktualizacja: ${esc(fmtDateTime(a.checked_at))}.</p>
      ${a.manual ? '' : '<p class="small">Treści wiadomości odczytane w całości. Załączniki: sprawdzono nazwy, bez analizy zawartości.</p>'}
      ${(a.sources || []).map((url,i) => `<p><a target="_blank" rel="noopener" href="${esc(url)}">Wątek Gmail ${i+1}</a></p>`).join('')}
      ${(a.evidence || []).map(e => `<blockquote><a target="_blank" rel="noopener"
        href="https://mail.google.com/mail/u/0/#all/${encodeURIComponent(e.thread_id)}">${esc(e.date)}</a><br>${esc(e.quote)}</blockquote>`).join('')}
    </details>
  </section>`;
}

async function downloadBoardBackup(id) {
  const res = await fetch(`/api/admin/board/backups/${id}/download`, { headers: naglowki() });
  if (!res.ok) throw new Error('Nie udało się pobrać kopii.');
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement('a'); link.href = url; link.download = `tablica-${id}.json`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function boardBackups() {
  const { backups } = await api('/board/backups');
  modal.innerHTML = `<h3>Kopie tablicy</h3>
    <p class="small muted">Każda edycja kartki zapisuje wcześniej kopię wszystkich kartek. Kopie zostają na serwerze; możesz też pobrać JSON na swój dysk.
    Przywracanie cofa treść i ustawienia istniejących kartek. Nie usuwa nowych kartek i nie odtwarza usuniętych. Pliki i briefy są poza tą kopią.</p>
    <button class="btn sm" id="newBoardBackup">Utwórz i pobierz kopię</button>
    <div class="backupList">${backups.map(b => `<div class="backupRow"><div><b>${esc(fmtDateTime(b.created_at))}</b>
      <br><span class="small">${esc(b.reason)}</span></div><div class="row">
      <button class="btn ghost sm" data-backup-download="${b.id}">Pobierz</button>
      <button class="btn ghost sm" data-backup-restore="${b.id}">Przywróć</button></div></div>`).join('') || '<p>Nie ma jeszcze kopii.</p>'}</div>
    <div class="row end"><button class="btn" id="closeBoardBackups">Zamknij</button></div>`;
  if (!modal.open) modal.showModal();
  $('#closeBoardBackups').onclick = () => modal.close();
  $('#newBoardBackup').onclick = async () => {
    try { const { id } = await api('/board/backups', { method: 'POST', body: {} }); await downloadBoardBackup(id); await boardBackups(); }
    catch (err) { toast(err.message, true); }
  };
  modal.querySelectorAll('[data-backup-download]').forEach(b => { b.onclick = () => downloadBoardBackup(b.dataset.backupDownload).catch(err => toast(err.message, true)); });
  modal.querySelectorAll('[data-backup-restore]').forEach(b => { b.onclick = async () => {
    if (!confirm('Przywrócić istniejące kartki do tej wersji? Bieżący stan zostanie najpierw zapisany jako nowa kopia.')) return;
    b.disabled = true;
    try {
      const { restored } = await api(`/board/backups/${b.dataset.backupRestore}/restore`, { method: 'POST', body: {} });
      modal.close(); toast(`Przywrócono ${restored} kartek.`); render();
    } catch (err) { toast(err.message, true); b.disabled = false; }
  }; });
}

function noteCard(n) {
  const status = n.status || 'do-zrobienia';
  const zrobiona = status === 'zrobione';
  const czeka = CZEKA_NA_KLIENTA.includes(status);
  const przeterminowana = n.due_date && !zrobiona && n.due_date < new Date().toISOString().slice(0, 10);
  return `<article data-card-id="${n.id}" class="note pickItem note--${esc(n.color)} ${zrobiona ? 'note--done' : ''}">
    <div class="note__top">
      <span class="note__drag" data-note-drag title="Przeciągnij, żeby zmienić kolejność" aria-label="Przeciągnij">⠿</span>
      ${pick(n.id)}
      <select class="note__status ${czeka ? 'note__status--czeka' : ''} ${zrobiona ? 'note__status--zrobione' : ''}"
              data-note-status="${n.id}" title="Zmień status">
        ${STATUSY.map(([k, l]) => `<option value="${k}" ${k === status ? 'selected' : ''}>${l}</option>`).join('')}
      </select>
      <button class="note__pin ${n.pinned ? 'on' : ''}" data-note-pin="${n.id}" data-pinned="${n.pinned}"
              title="Przypnij na górze">${n.pinned ? '📌' : '📍'}</button>
    </div>
    ${n.title ? `<h3 class="note__title">${esc(n.title)}</h3>` : ''}
    ${n.contact_emails ? `<div class="note__contact">${esc(n.contact_emails)}</div>` : '<div class="note__contact">E-mail klienta można dodać w edycji</div>'}
    ${noteMailSummary(n.mail_summary)}
    ${n.body ? `<div class="note__manual"><b>Moje notatki</b><pre class="note__body">${esc(n.body)}</pre></div>` : ''}
    ${noteLinks(n.links)}
    <div class="note__foot">
      ${n.source === 'poczta' ? '<span class="tag">z poczty</span>' : ''}
      ${n.due_date ? `<span class="tag ${przeterminowana ? 'bad' : ''}">${fmtDate(n.due_date)}</span>` : ''}
      ${n.project_name ? `<span class="tag">${esc(n.project_name)}</span>` : ''}
      ${n.files ? `<span class="tag">${n.files} plik(ów)</span>` : ''}
      <span class="note__actions">
        <button data-note-edit="${n.id}" title="Edytuj">edytuj</button>
        <button data-note-del="${n.id}" title="Usuń">usuń</button>
      </span>
    </div>
  </article>`;
}

/**
 * Przeciąganie kartek za uchwyt ⠿ — myszką i palcem (zdarzenia pointer, nie HTML5 drag,
 * który nie działa na telefonie). Po puszczeniu zapisuje nową kolejność.
 */
function wireNoteDrag(grid) {
  if (!grid) return;
  grid.querySelectorAll('[data-note-drag]').forEach((handle) => {
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const card = handle.closest('.note');
      const startOrder = [...grid.children].map((c) => c.dataset.cardId).join(',');
      card.classList.add('note--dragging');
      const move = (ev) => {
        const under = document.elementFromPoint(ev.clientX, ev.clientY)?.closest('.note');
        if (!under || under === card || under.parentElement !== grid) return;
        const kids = [...grid.children];
        const after = kids.indexOf(under) > kids.indexOf(card);
        const first = [...grid.children].map((c) => c.getBoundingClientRect());
        under[after ? 'after' : 'before'](card);
        // Płynne przesunięcie pozostałych kartek (FLIP).
        [...grid.children].forEach((c, i) => {
          const was = first[i]; const now = c.getBoundingClientRect();
          if (!was || c === card) return;
          const dx = was.left - now.left; const dy = was.top - now.top;
          if (dx || dy) c.animate([{ transform: `translate(${dx}px,${dy}px)` }, { transform: 'none' }], { duration: 220, easing: 'cubic-bezier(.2,.8,.2,1)' });
        });
      };
      const up = async () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
        card.classList.remove('note--dragging');
        const ids = [...grid.children].map((c) => Number(c.dataset.cardId));
        if (ids.join(',') === startOrder) return;
        try { await api('/board/notes/reorder', { method: 'POST', body: { ids } }); toast('Kolejność zapisana.'); }
        catch (err) { toast(err.message, true); render(); }
      };
      // Nasłuch na oknie, nie na uchwycie: przeniesienie kartki w drzewie strony zrywa
      // przechwycenie wskaźnika, więc uchwyt przestałby dostawać ruchy.
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
  });
}

/** Odnośniki dopisane przez skanowanie poczty: wątek, strona, social media. */
function noteLinks(links) {
  if (!links) return '';
  const ETYKIETY = {
    gmail: ['Wątek w Gmailu', '✉'], website: ['Strona', '🌐'],
    facebook: ['Facebook', 'f'], instagram: ['Instagram', 'ig'], linkedin: ['LinkedIn', 'in'],
  };
  const items = Object.entries(links)
    .filter(([k, v]) => v && ETYKIETY[k])
    .map(([k, v]) => `<a class="noteLink" href="${esc(v)}" target="_blank" rel="noopener"
      title="${ETYKIETY[k][0]}"><span>${ETYKIETY[k][1]}</span>${ETYKIETY[k][0]}</a>`);
  return items.length ? `<div class="note__links">${items.join('')}</div>` : '';
}

async function noteModal(note) {
  const { projects } = await api('/projects');
  const isEdit = Boolean(note);
  openModal(isEdit ? 'Edytuj kartkę' : 'Nowa kartka', `
    <label class="f">Tytuł<input name="title" value="${esc(note?.title || '')}" placeholder="np. Strona dla Meblarni"></label>
    <label class="f">Moje notatki — odświeżanie ich nie nadpisuje<textarea name="body" placeholder="Twoje ustalenia, pomysły, zadania…">${esc(note?.body || '')}</textarea></label>
    <label class="f">Potwierdzone adresy klienta (przecinki oddzielają adresy)<input name="contact_emails"
      value="${esc(note?.contact_emails || '')}" placeholder="np. studio@firma.pl"></label>
    <p class="small muted">Dodaj również starszy adres klienta, jeśli korespondencja była prowadzona na kilku skrzynkach.</p>
    ${isEdit ? `<details open><summary>Ustalenia z korespondencji</summary>
      <p class="small muted">Wypełniane po przeczytaniu maili. Twoje notatki pozostają osobno.</p>
      <label class="f">Na czym stanęło<textarea name="mail_summary_text">${esc(note?.mail_summary?.summary || '')}</textarea></label>
      <label class="f">Następny krok<textarea name="mail_next_step">${esc(note?.mail_summary?.next_step || '')}</textarea></label>
      <label class="f">Ruch po stronie<select name="mail_owner">${['Jakub','Klient','Do ustalenia'].map(x => `<option ${note?.mail_summary?.owner === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
      <label class="f">Ostatni kontakt<input type="date" name="mail_last_contact" value="${esc(note?.mail_summary?.last_contact?.slice(0,10) || '')}"></label>
      <label class="f">Termin wynikający z maila<input type="date" name="mail_due_date" value="${esc(note?.mail_summary?.due_date || '')}"></label>
      <label class="f">Linki do wątków Gmaila — każdy w osobnej linii<textarea name="mail_sources">${esc((note?.mail_summary?.sources || []).join('\n'))}</textarea></label>
      <label class="f">Pewność ustaleń<select name="mail_needs_review"><option value="0">Potwierdzone w korespondencji</option><option value="1" ${note?.mail_summary?.needs_review ? 'selected' : ''}>Do sprawdzenia</option></select></label>
    </details>` : ''}
    <label class="f">Status<select name="status">
      ${STATUSY.map(([k, l]) => `<option value="${k}" ${(note?.status || 'do-zrobienia') === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select></label>
    <label class="f">Kolor kartki<select name="color">
      ${KOLORY.map(([k, l]) => `<option value="${k}" ${note?.color === k ? 'selected' : ''}>${l}</option>`).join('')}
    </select></label>
    <label class="f">Termin<input type="date" name="due_date" value="${esc(note?.due_date || '')}"></label>
    <label class="f">Powiązany projekt<select name="project_id">
      <option value="">— brak —</option>
      ${projects.map((p) => `<option value="${p.id}" ${String(note?.project_id) === String(p.id) ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
    </select></label>`,
    async (data) => {
      const body = { ...data, project_id: data.project_id || null, due_date: data.due_date || null };
      if (isEdit) {
        body.expected_updated_at = note.updated_at;
        if (data.mail_summary_text?.trim()) body.mail_summary = {
          summary: data.mail_summary_text, next_step: data.mail_next_step, owner: data.mail_owner,
          due_date: data.mail_due_date || null, last_contact: data.mail_last_contact || null,
          needs_review: data.mail_needs_review === '1', sources: data.mail_sources.split(/\r?\n/).map(x => x.trim()).filter(Boolean)
        };
      }
      if (isEdit) await api(`/board/notes/${note.id}`, { method: 'PATCH', body });
      else await api('/board/notes', { method: 'POST', body });
      toast(isEdit ? 'Zapisane.' : 'Kartka dodana.');
      render();
    });
}

const fmtBytes = (b) => {
  if (!b) return '—';
  if (b < 1024) return b + ' B';
  if (b < 1024 * 1024) return Math.round(b / 1024) + ' kB';
  return (b / 1024 / 1024).toFixed(1).replace('.', ',') + ' MB';
};


/* --- Wyceny ---------------------------------------------------------------
   Każde „bezpłatna wycena" ze strony kończyło się pisaniem oferty od zera w mailu.
   Tutaj składasz ją z pozycji, a klient dostaje link do strony z ofertą — więc
   widać też, czy w ogóle ją otworzył, zamiast wnioskować z ciszy. */

const STAN_WYCENY = { robocza: 'robocza', wyslana: 'wysłana', otwarta: 'otwarta przez klienta', przyjeta: 'przyjęta', odrzucona: 'odrzucona' };
const KLASA_WYCENY = { otwarta: 'ok', przyjeta: 'ok', odrzucona: 'bad', wyslana: 'warn' };
const zl = (n) => new Intl.NumberFormat('pl-PL').format(Math.round(Number(n) || 0)) + ' zł';

async function kreatorWyceny(lead) {
  const { pakiety } = await api('/quotes/pakiety');
  const wiersze = pakiety.map((p, i) => `
    <label class="f" style="display:flex;gap:10px;align-items:flex-start;margin:0 0 10px">
      <input type="checkbox" name="poz${i}" value="1" style="margin-top:5px">
      <span style="flex:1">
        <strong>${esc(p.nazwa)}</strong>
        <small class="muted" style="display:block">${esc(p.opis)}</small>
      </span>
      <input class="inp" name="cena${i}" type="number" min="0" step="50" value="${p.cena}" style="width:100px">
    </label>`).join('');

  openModal(`Wycena${lead ? ' dla ' + (lead.company || lead.name || '') : ''}`, `
    <p class="muted small" style="margin:0 0 14px">Zaznacz pozycje i popraw ceny, jeśli trzeba. Klient dostanie link do strony z ofertą.</p>
    ${wiersze}
    <label class="f">Własna pozycja (opcjonalnie)
      <input class="inp" name="wlasnaNazwa" placeholder="np. Integracja z kalendarzem rezerwacji"></label>
    <div class="row" style="gap:10px">
      <label class="f" style="flex:1">Cena własnej pozycji
        <input class="inp" name="wlasnaCena" type="number" min="0" step="50" placeholder="0"></label>
      <label class="f" style="flex:1">Ważna przez (dni)
        <input class="inp" name="wazneDni" type="number" min="1" max="90" value="14"></label>
    </div>
    <label class="f">Proponowany termin
      <input class="inp" name="termin" placeholder="np. wrzesień, 10 dni roboczych"></label>
    <label class="f">Uwagi dla klienta
      <textarea class="inp" name="notatka" style="min-height:5rem" placeholder="Co jest po Twojej stronie, co po jego."></textarea></label>
  `, async (d) => {
    const pozycje = pakiety
      .map((p, i) => (d[`poz${i}`] ? { nazwa: p.nazwa, opis: p.opis, cena: Number(d[`cena${i}`]) || 0 } : null))
      .filter(Boolean);
    if (d.wlasnaNazwa?.trim()) {
      pozycje.push({ nazwa: d.wlasnaNazwa.trim(), opis: '', cena: Number(d.wlasnaCena) || 0 });
    }
    if (!pozycje.length) throw new Error('Zaznacz przynajmniej jedną pozycję.');
    const { wycena } = await api('/quotes', { method: 'POST', body: {
      leadId: lead?.id || null, klient: lead?.name || null, firma: lead?.company || null,
      pozycje, termin: d.termin, notatka: d.notatka, wazneDni: Number(d.wazneDni) || 14,
    } });
    toast(`Wycena na ${zl(wycena.suma)} gotowa.`);
    location.hash = '#/wyceny';
    render();
  });
}

views['/wyceny'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const { wyceny } = await api('/quotes');

  view.innerHTML = `
    <h1 class="page">Wyceny</h1>
    <p class="sub">Oferty wysłane klientom. Widać, którą otworzyli.</p>
    <div class="row" style="margin-bottom:18px"><button class="btn" id="nowaWycena">Nowa wycena</button></div>
    ${wyceny.length ? pickGroup('wyceny', `<div class="card">${
      table(['', 'Klient', 'Zakres', 'Kwota', 'Stan', 'Akcje'], wyceny, (w) => `<tr>
        <td>${pick(w.id)}</td>
        <td><strong>${esc(w.firma || w.klient || '—')}</strong><br>
          <span class="muted small">${fmtDate(w.created_at)}${w.wazna_do ? ' · ważna do ' + fmtDate(w.wazna_do) : ''}</span></td>
        <td class="small">${w.pozycje.map((p) => esc(p.nazwa)).join('<br>')}</td>
        <td><strong>${zl(w.suma)}</strong></td>
        <td><span class="tag ${KLASA_WYCENY[w.status] || ''}">${STAN_WYCENY[w.status] || w.status}</span>
          ${w.otwarcia ? `<br><span class="muted small">otwarta ${w.otwarcia}×</span>` : ''}</td>
        <td><button class="btn ghost sm" data-link="${esc(w.token)}" data-id="${w.id}" data-stan="${esc(w.status)}">Kopiuj link</button>
          <button class="btn ghost sm" data-wyslana="${w.id}">Wysłana</button>
          <button class="btn ghost sm" data-przyjeta="${w.id}">Przyjęta</button></td></tr>`)
    }</div>`) : '<div class="empty">Nie ma jeszcze żadnej wyceny. Zacznij od „Nowa wycena" albo od karty leada.</div>'}
  `;

  $('#nowaWycena').onclick = () => kreatorWyceny(null);

  view.querySelectorAll('[data-link]').forEach((b) => {
    b.onclick = async () => {
      const adres = `${location.origin}/wycena/${b.dataset.link}`;
      try { await navigator.clipboard.writeText(adres); toast('Link skopiowany — wyślij go klientowi.'); }
      catch { openModal('Link do wyceny', `<label class="f">Skopiuj i wyślij<input class="inp" value="${esc(adres)}"></label>`, () => {}); }
      // Skopiowanie linku jest w praktyce wysłaniem. Bez tego wycena zostawała
      // „robocza" i nigdy nie przeskakiwała na „otwarta", więc śledzenie nie działało.
      if (b.dataset.stan === 'robocza') {
        await api(`/quotes/${b.dataset.id}`, { method: 'PATCH', body: { status: 'wyslana' } }).catch(() => {});
        render();
      }
    };
  });
  for (const [atrybut, stan] of [['data-wyslana', 'wyslana'], ['data-przyjeta', 'przyjeta']]) {
    view.querySelectorAll(`[${atrybut}]`).forEach((b) => {
      b.onclick = async () => {
        await api(`/quotes/${b.getAttribute(atrybut)}`, { method: 'PATCH', body: { status: stan } });
        toast('Zapisane.'); render();
      };
    });
  }
  bulkWire('wyceny', (id) => api(`/quotes/${id}`, { method: 'DELETE' }), { label: 'wycen' });
};

/* --- Ustawienia --- */
views['/ustawienia'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const [g, opinieUst] = await Promise.all([
    api('/mail/google/status'),
    api('/projects/ustawienia/link-opinii').catch(() => ({ link: '' })),
  ]);
  const linkOpinii = opinieUst.link || '';
  const snippet = `<script defer src="${location.origin}/t.js"><\/script>`;

  view.innerHTML = `
    <h1 class="page">Ustawienia</h1>
    <p class="sub">Integracje i wdrożenie licznika na stronie.</p>

    ${g.ostatniBlad?.error ? `<div class="notice bad">
      <strong>Powiadomienie z formularza nie doszło.</strong>
      Ostatnia nieudana próba: ${fmtDateTime(g.ostatniBlad.ts)} — ${esc(g.ostatniBlad.error)}<br>
      Zapytanie samo w sobie jest zapisane w <a href="#/leady">Leadach</a>, więc nic nie przepadło.
      Najczęstsza przyczyna to wygasłe połączenie z Google — połącz konto ponownie i wyślij próbną wiadomość.
    </div>` : ''}

    <div class="card">
      <h3>Opinie w wizytówce Google</h3>
      <p class="small muted">Adres, pod którym klient wystawia opinię. Znajdziesz go w profilu firmy w Google:
        <strong>Poproś o opinie</strong> — Google wygeneruje krótki link. Panel wkleja go potem
        w gotową wiadomość do klienta.</p>
      <form id="formLinkOpinii" class="row" style="margin-top:12px;gap:8px;flex-wrap:wrap">
        <input class="inp" name="link" type="url" placeholder="https://g.page/r/..." style="flex:1;min-width:260px"
          value="${esc(linkOpinii)}">
        <button class="btn sm" type="submit">Zapisz</button>
      </form>
    </div>

    <div class="card">
      <h3>Konto Google (poczta i kalendarz)</h3>
      ${g.wygasl ? `<div class="notice bad">
        <strong>Połączenie wygasło.</strong>
        ${g.account ? `Konto <strong>${esc(g.account)}</strong> było połączone, ale Google odrzuca zapisany klucz` : 'Google odrzuca zapisany klucz'}
        ${g.wygaslOd ? `(od ${fmtDateTime(g.wygaslOd)})` : ''}. Poczta, kalendarz i powiadomienia z formularza są nieczynne,
        dopóki nie połączysz konta ponownie.<br><br>
        <strong>Jeśli powtarza się to mniej więcej co tydzień</strong>, przyczyna jest jedna: w Google Cloud
        ekran zgody stoi w trybie <em>Testing</em>, a w nim klucze odświeżające tracą ważność po 7 dniach.
        Wejdź w Google Cloud Console → <em>APIs &amp; Services</em> → <em>OAuth consent screen</em>
        i opublikuj aplikację (<em>Publish app</em>). Ostrzeżenie o niezweryfikowanej aplikacji przy logowaniu
        jest w porządku — to Twoja własna aplikacja i Twoje własne konto.
      </div>
      <button class="btn" id="btnConnect">Połącz konto Google ponownie</button>`
      : g.connected
        ? `<p>Połączone jako <strong>${esc(g.account || 'nieznane konto')}</strong>
             <span class="muted small">· ostatnia aktualizacja ${fmtDateTime(g.updatedAt)}</span></p>
           <div class="row" style="margin-top:10px">
             <button class="btn sm" id="btnTestMail">Wyślij próbną wiadomość</button>
             <button class="btn ghost sm" id="btnDisconnect">Odłącz konto</button>
           </div>
           <p class="small muted" style="margin:10px 0 0">Próbna wiadomość idzie na Twój własny adres tą samą drogą,
             co powiadomienia z formularza — jeśli dojdzie, formularz też działa.</p>`
        : g.configured
          ? `<p class="muted small">Poczta, kalendarz i wysyłka wymagają połączenia z Twoim kontem Google.</p>
             <button class="btn" id="btnConnect">Połącz konto Google</button>`
          : `<div class="notice warn">Uzupełnij w pliku <code>.env</code>: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
             i GOOGLE_REDIRECT_URI, potem zrestartuj serwer. Instrukcja krok po kroku jest w README backendu.</div>`}
    </div>

    <div class="card" style="margin-top:1px">
      <h3>Generowanie treści przez AI</h3>
      <p>${g.ai ? '<span class="tag ok">włączone</span> — panel może pisać spersonalizowane wiadomości i streszczać wątki.'
        : '<span class="tag warn">wyłączone</span> — dodaj ANTHROPIC_API_KEY w pliku .env, żeby włączyć.'}</p>
    </div>

    <div class="card" style="margin-top:1px">
      <h3>Licznik ruchu — wklej na stronie</h3>
      <p class="muted small">Jedna linia przed <code>&lt;/body&gt;</code> na każdej podstronie 21project.pl.
      Licznik nie używa ciasteczek i respektuje ustawienie „Do Not Track”.</p>
      <pre class="inp" style="overflow:auto">${esc(snippet)}</pre>
      <button class="btn ghost sm" id="btnCopy">Kopiuj</button>
    </div>

    <div class="card" style="margin-top:1px">
      <h3>Formularz kontaktowy</h3>
      <p class="muted small">Żeby zapytania ze strony trafiały prosto tutaj, formularz ma wysyłać dane na
      <code>POST ${location.origin}/api/contact</code>. Gotowy skrypt znajdziesz w pliku
      <code>backend/public/form-hook.js</code> — wystarczy go podpiąć na stronie.</p>
    </div>`;

  const btnConnect = $('#btnConnect');
  if (btnConnect) btnConnect.onclick = async () => {
    const { url } = await fetch('/api/google/connect').then((r) => r.json());
    if (url) location.href = url; else toast('Brak konfiguracji Google w .env', true);
  };
  const btnDisconnect = $('#btnDisconnect');
  if (btnDisconnect) btnDisconnect.onclick = async () => {
    if (!confirm('Odłączyć konto Google? Poczta i kalendarz przestaną działać.')) return;
    await api('/mail/google/disconnect', { method: 'POST' });
    render();
  };
  const formLink = $('#formLinkOpinii');
  if (formLink) formLink.onsubmit = async (e) => {
    e.preventDefault();
    try {
      const { link } = await api('/projects/ustawienia/link-opinii', { method: 'POST', body: { link: e.target.link.value.trim() } });
      toast(link ? 'Adres do opinii zapisany.' : 'Adres do opinii wyczyszczony.');
    } catch (err) { toast(err.message, true); }
  };

  const btnTest = $('#btnTestMail');
  if (btnTest) btnTest.onclick = async () => {
    btnTest.disabled = true;
    btnTest.textContent = 'Wysyłam…';
    try {
      const r = await api('/mail/test', { method: 'POST' });
      toast(`Wysłane na ${r.account}. Sprawdź skrzynkę.`);
      render();
    } catch (err) {
      toast(err.message, true);
      render();
    }
  };
  $('#btnCopy').onclick = () => {
    navigator.clipboard.writeText(snippet).then(() => toast('Skopiowano.'));
  };
};

/* --- Socjale: jeden post na Facebook, Instagram i TikTok naraz -------------
   Wrzucasz plik, nagłówek, opis i hashtagi, zaznaczasz kanały i klikasz.
   Publikacja idzie w tle na serwerze — widok sam się odświeża, dopóki trwa. */

const SOC_KANALY = [['facebook', 'Facebook'], ['instagram', 'Instagram'], ['tiktok', 'TikTok']];
const SOC_STATUS = {
  zaplanowany: ['zaplanowany', ''], w_trakcie: ['publikuje się…', 'warn'], opublikowany: ['opublikowany', 'ok'],
  czesciowo: ['częściowo', 'warn'], blad: ['błąd', 'bad'],
};
const socHashtagi = (t) => {
  const widziane = new Set();
  return String(t || '').split(/[\s,;]+/).map((x) => x.replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter((x) => x && !widziane.has(x.toLowerCase()) && widziane.add(x.toLowerCase())).map((x) => `#${x}`);
};
const socOpis = (n, o, h) => [String(n || '').trim(), String(o || '').trim(), socHashtagi(h).join(' ')].filter(Boolean).join('\n\n');

/* Podgląd pliku dla podpowiedzi opisu: pomniejszone zdjęcie albo cztery kadry z filmu.
   Robi to przeglądarka, żeby nie wgrywać dużego filmu dwa razy. */
async function socKadry(plik) {
  const film = /^video\//.test(plik.type);
  const url = URL.createObjectURL(plik);
  const el = document.createElement(film ? 'video' : 'img');
  const zdarzenie = (nazwa, start) => new Promise((ok, zle) => {
    const koniec = (fn, x) => { clearTimeout(t); el.removeEventListener(nazwa, dobrze); el.removeEventListener('error', blad); fn(x); };
    const dobrze = () => koniec(ok);
    const blad = () => koniec(zle, new Error('Przeglądarka nie potrafi odczytać tego pliku.'));
    const t = setTimeout(blad, 15000);
    el.addEventListener(nazwa, dobrze);
    el.addEventListener('error', blad);
    start();
  });
  const rysuj = (bok, jakosc) => {
    const w = film ? el.videoWidth : el.naturalWidth;
    const h = film ? el.videoHeight : el.naturalHeight;
    if (!w || !h) throw new Error('Przeglądarka nie potrafi odczytać tego pliku.');
    const skala = Math.min(1, bok / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * skala));
    c.height = Math.max(1, Math.round(h * skala));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; // przezroczysty PNG w JPG byłby czarny
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(el, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', jakosc);
  };
  // Serwer przyjmuje razem do 900 KB — szczegółowy obraz schodzi z jakością, aż się zmieści.
  const wLimicie = (bok, limit) => {
    for (const [b, j] of [[bok, 0.8], [bok, 0.6], [bok * 0.7, 0.6]]) {
      const k = rysuj(b, j);
      if (k.length <= limit) return k;
    }
    return rysuj(bok / 2, 0.5);
  };
  try {
    if (!film) {
      await zdarzenie('load', () => { el.src = url; });
      return [wLimicie(1280, 850000)];
    }
    el.muted = true;
    el.playsInline = true;
    el.preload = 'auto';
    await zdarzenie('loadeddata', () => { el.src = url; });
    const czas = Number.isFinite(el.duration) ? el.duration : 0;
    const kadry = [];
    for (const czesc of czas ? [0.1, 0.35, 0.6, 0.85] : [0]) {
      if (czas) await zdarzenie('seeked', () => { el.currentTime = czas * czesc; });
      kadry.push(wLimicie(768, 210000));
    }
    return kadry;
  } finally {
    el.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function socKartaPolaczen(st) {
  const m = st.meta;
  const t = st.tiktok;
  const meta = !m.skonfigurowane
    ? `<div class="notice warn small">Brakuje aplikacji Meta. W Railway dodaj <b>META_APP_ID</b> i <b>META_APP_SECRET</b>,
        a w aplikacji Meta wpisz adres powrotu:<br><code style="word-break:break-all">${esc(m.redirect)}</code></div>`
    : m.polaczone
      ? `<p>Strona: <strong>${esc(m.strona)}</strong><br>Instagram: ${m.instagram ? `<strong>@${esc(m.instagram)}</strong>`
          : '<span class="tag warn">brak konta firmowego podpiętego do strony</span>'}</p>
         ${m.doWyboru.length > 1 ? `<label class="f">Zmień stronę<select id="socStrona">${m.doWyboru.map((s) =>
            `<option value="${esc(s.id)}" ${s.name === m.strona ? 'selected' : ''}>${esc(s.name)}${s.instagram ? ` · @${esc(s.instagram)}` : ''}</option>`).join('')}</select></label>` : ''}
         <div class="row"><button class="btn ghost sm" id="socMetaPolacz">Połącz ponownie</button>
           <button class="btn ghost sm" id="socMetaOdlacz">Odłącz</button></div>`
      : m.doWyboru.length
        ? `<label class="f">Wybierz stronę firmową<select id="socStrona"><option value="">—</option>${m.doWyboru.map((s) =>
            `<option value="${esc(s.id)}">${esc(s.name)}${s.instagram ? ` · @${esc(s.instagram)}` : ''}</option>`).join('')}</select></label>`
        : `<p class="small muted">Zaloguj się na Facebooka i zaznacz stronę 21project oraz jej konto Instagram.</p>
           <button class="btn sm" id="socMetaPolacz">Połącz Facebook + Instagram</button>`;

  const tiktok = !t.skonfigurowane
    ? `<div class="notice warn small">Brakuje aplikacji TikTok. W Railway dodaj <b>TIKTOK_CLIENT_KEY</b> i <b>TIKTOK_CLIENT_SECRET</b>,
        a w aplikacji TikTok (Login Kit) wpisz adres powrotu:<br><code style="word-break:break-all">${esc(t.redirect)}</code></div>`
    : t.polaczone && !t.wygaslo
      ? `<p>Konto: <strong>${esc(t.nazwa || 'połączone')}</strong></p>
         <label class="f">Jak publikować<select id="socTtTryb">
           <option value="inbox" ${t.tryb === 'inbox' ? 'selected' : ''}>Szkic w aplikacji TikTok (klikasz „Opublikuj” w telefonie)</option>
           <option value="direct" ${t.tryb === 'direct' ? 'selected' : ''}>Od razu na profil (wymaga zatwierdzonej aplikacji)</option>
         </select></label>
         <div class="row"><button class="btn ghost sm" id="socTtPolacz">Połącz ponownie</button>
           <button class="btn ghost sm" id="socTtOdlacz">Odłącz</button></div>`
      : `${t.wygaslo ? '<div class="notice bad small">Połączenie z TikTokiem wygasło.</div>' : ''}
         <button class="btn sm" id="socTtPolacz">Połącz TikTok</button>`;

  return `<div class="grid g2" style="margin-bottom:18px">
    <div class="card"><h3>Facebook + Instagram</h3>${meta}</div>
    <div class="card"><h3>TikTok</h3>${tiktok}</div>
  </div>`;
}

function socWiersz(p) {
  const [nazwa, klasa] = SOC_STATUS[p.status] || [p.status, ''];
  const kanaly = p.kanaly.map((k) => {
    const w = p.wyniki[k];
    const etykieta = SOC_KANALY.find(([id]) => id === k)?.[1] || k;
    if (!w) return `<span class="tag">${etykieta}</span>`;
    if (w.ok) {
      return `<span class="tag ok">${w.link ? `<a href="${esc(w.link)}" target="_blank" rel="noopener">${etykieta} ↗</a>` : `${etykieta} ✓`}</span>
        ${w.uwaga ? `<div class="small muted" style="margin:4px 0">${esc(w.uwaga)}</div>` : ''}`;
    }
    return `<span class="tag bad">${etykieta}</span><div class="small" style="color:var(--bad);margin:4px 0">${esc(w.blad)}</div>`;
  }).join(' ');
  const podglad = p.adres
    ? (/^video/.test(p.mime) ? `<video src="${esc(p.adres)}" muted preload="metadata" style="width:84px;height:84px;object-fit:cover;border-radius:6px"></video>`
      : `<img src="${esc(p.adres)}" alt="" style="width:84px;height:84px;object-fit:cover;border-radius:6px">`)
    : '';
  const ttSzkic = p.kanaly.includes('tiktok') && p.wyniki.tiktok?.ok && p.wyniki.tiktok.uwaga && p.opisPelny;
  return `<div class="card" style="display:flex;gap:16px;align-items:flex-start">
    ${podglad}
    <div style="flex:1;min-width:0">
      <div class="row" style="justify-content:space-between">
        <strong>${esc(p.naglowek || p.plik_nazwa || 'Post bez nagłówka')}</strong>
        <span class="tag ${klasa}">${nazwa}</span>
      </div>
      <p class="small muted" style="margin:4px 0 8px">${p.status === 'zaplanowany' ? `zaplanowany na ${fmtDateTime(p.zaplanowano)}`
        : p.opublikowano ? `opublikowany ${fmtDateTime(p.opublikowano)}` : `dodany ${fmtDateTime(p.created_at)}`}</p>
      ${p.opis ? `<p class="small" style="white-space:pre-line;margin:0 0 8px">${esc(p.opis.length > 220 ? p.opis.slice(0, 220) + '…' : p.opis)}</p>` : ''}
      <div>${kanaly}</div>
      <div class="row" style="margin-top:10px">
        ${['blad', 'czesciowo'].includes(p.status) ? `<button class="btn sm" data-soc-ponow="${p.id}">Ponów nieudane</button>` : ''}
        ${ttSzkic ? `<button class="btn ghost sm" data-soc-kopiuj="${p.id}">Kopiuj opis do TikToka</button>` : ''}
        ${p.status !== 'w_trakcie' ? `<button class="btn ghost sm" data-soc-usun="${p.id}">${p.status === 'zaplanowany' ? 'Anuluj' : 'Usuń z listy'}</button>` : ''}
      </div>
    </div>
  </div>`;
}

views['/socjale'] = async () => {
  view.innerHTML = '<div class="empty">Wczytywanie…</div>';
  const q = new URLSearchParams(location.hash.split('?')[1] || '');
  if (q.get('polaczenie') === 'ok') toast(q.get('kanal') === 'tiktok' ? 'TikTok połączony.' : 'Facebook połączony.');
  if (q.get('polaczenie') === 'blad') toast(`Nie udało się połączyć: ${q.get('powod') || 'nieznany powód'}`, true);
  if (q.get('polaczenie')) history.replaceState(null, '', '#/socjale');

  const [st, { posty }] = await Promise.all([api('/socjale/status'), api('/socjale/posty')]);
  const dostepne = {
    facebook: st.meta.polaczone,
    instagram: st.meta.polaczone && st.meta.maInstagram,
    tiktok: st.tiktok.polaczone && !st.tiktok.wygaslo,
  };
  const teraz = new Date(Date.now() - new Date().getTimezoneOffset() * 60000 + 3600000).toISOString().slice(0, 16);

  view.innerHTML = `
    <h1 class="page">Socjale</h1>
    <p class="sub">Jeden post naraz na Facebook, Instagram i TikTok.</p>
    ${socKartaPolaczen(st)}

    <div class="card" style="margin-bottom:18px">
      <h3>Nowy post</h3>
      <form id="socForm">
        <label class="f">Zdjęcie albo film<input type="file" name="plik" id="socPlik" accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime"></label>
        <div id="socPodglad" style="margin:-8px 0 16px"></div>
        <div class="row" style="margin-bottom:16px">
          <button class="btn ghost sm" type="button" id="socPodpowiedz">Zaproponuj opis</button>
          <span class="small muted" id="socPodpowiedzStan" role="status">Po dodaniu pliku nagłówek, opis i hashtagi uzupełnią się same.</span>
        </div>
        <label class="f">Nagłówek<input name="naglowek" maxlength="300" placeholder="np. Nowa realizacja: strona dla pracowni wnętrz"></label>
        <label class="f">Opis<textarea name="opis" maxlength="5000" style="min-height:8rem" placeholder="Co pokazujesz, dla kogo, jak się skontaktować…"></textarea></label>
        <label class="f">Hashtagi<input name="hashtagi" placeholder="strony internetowe, webdesign, architekt"></label>
        <div class="small muted" id="socLicznik" style="margin:-8px 0 16px"></div>
        <div class="row" style="margin-bottom:16px">
          ${SOC_KANALY.map(([id, nazwa]) => `<label class="row" style="gap:6px;${dostepne[id] ? '' : 'opacity:.45'}">
            <input type="checkbox" name="kanaly" value="${id}" ${dostepne[id] ? 'checked' : 'disabled'}> ${nazwa}
            ${dostepne[id] ? '' : '<span class="small muted">(niepołączony)</span>'}</label>`).join('')}
        </div>
        <div class="row" style="margin-bottom:16px">
          <label class="row" style="gap:6px"><input type="radio" name="tryb" value="teraz" checked> Opublikuj teraz</label>
          <label class="row" style="gap:6px"><input type="radio" name="tryb" value="plan"> Zaplanuj</label>
          <input type="datetime-local" class="inp" id="socKiedy" value="${teraz}" style="width:auto;margin:0" disabled>
        </div>
        <div id="socUwagi"></div>
        <button class="btn" type="submit">Opublikuj</button>
      </form>
    </div>

    <h3 style="margin:24px 0 10px">Posty</h3>
    ${posty.length ? `<div class="grid">${posty.map(socWiersz).join('')}</div>` : '<div class="empty">Nie ma jeszcze żadnych postów.</div>'}`;

  // Połączenia
  const naAdres = async (sciezka) => {
    try { const { url } = await api(sciezka); location.href = url; } catch (err) { toast(err.message, true); }
  };
  const po = (id, fn) => { const el = $(id); if (el) el.onclick = fn; };
  po('#socMetaPolacz', () => naAdres('/socjale/meta/connect'));
  po('#socTtPolacz', () => naAdres('/socjale/tiktok/connect'));
  po('#socMetaOdlacz', async () => {
    if (!confirm('Odłączyć Facebooka i Instagrama od panelu?')) return;
    await api('/socjale/meta/odlacz', { method: 'POST' }); render();
  });
  po('#socTtOdlacz', async () => {
    if (!confirm('Odłączyć TikToka od panelu?')) return;
    await api('/socjale/tiktok/odlacz', { method: 'POST' }); render();
  });
  const strona = $('#socStrona');
  if (strona) strona.onchange = async () => {
    if (!strona.value) return;
    try { await api('/socjale/meta/strona', { method: 'POST', body: { pageId: strona.value } }); toast('Strona wybrana.'); render(); }
    catch (err) { toast(err.message, true); }
  };
  const tryb = $('#socTtTryb');
  if (tryb) tryb.onchange = async () => {
    try { await api('/socjale/tiktok/tryb', { method: 'POST', body: { tryb: tryb.value } }); toast('Zapisano.'); }
    catch (err) { toast(err.message, true); }
  };

  // Formularz: podgląd, licznik znaków i ostrzeżenia, zanim cokolwiek poleci
  const form = $('#socForm');
  const uwagi = () => {
    const plik = $('#socPlik').files[0];
    const kanaly = [...form.querySelectorAll('[name=kanaly]:checked')].map((x) => x.value);
    const tekst = socOpis(form.naglowek.value, form.opis.value, form.hashtagi.value);
    const tagi = socHashtagi(form.hashtagi.value).length;
    $('#socLicznik').textContent = `${tekst.length} / 2200 znaków · ${tagi} hashtag${tagi === 1 ? '' : 'ów'}`;
    const lista = [];
    const film = plik && /^video\//.test(plik.type);
    if (kanaly.includes('instagram') && !plik) lista.push('Instagram wymaga zdjęcia albo filmu.');
    if (kanaly.includes('instagram') && plik && !film && !/jpe?g$/.test(plik.type)) lista.push('Instagram przyjmuje zdjęcia tylko w JPG.');
    if (kanaly.includes('tiktok') && !film) lista.push('TikTok przyjmuje tylko filmy.');
    if (tekst.length > 2200 && (kanaly.includes('instagram') || kanaly.includes('tiktok'))) lista.push('Opis jest za długi na Instagram i TikToka (limit 2200 znaków).');
    if (tagi > 30 && kanaly.includes('instagram')) lista.push('Instagram przyjmuje najwyżej 30 hashtagów.');
    if (plik && plik.size > 300 * 1024 * 1024) lista.push('Plik może mieć najwyżej 300 MB.');
    $('#socUwagi').innerHTML = lista.length ? `<div class="notice warn small">${lista.map(esc).join('<br>')}</div>` : '';
    return lista;
  };
  form.oninput = uwagi;

  // Podpowiedź z pliku. Sama wypełnia tylko puste pola i własne wcześniejsze propozycje —
  // tego, co wpisałeś ręcznie, nie rusza, a do modelu wysyła jako notatki.
  const POLA = ['naglowek', 'opis', 'hashtagi'];
  const zAI = {};
  let numerPodpowiedzi = 0;
  const podpowiedz = async () => {
    const numer = ++numerPodpowiedzi;
    const stan = $('#socPodpowiedzStan');
    const btn = $('#socPodpowiedz');
    const plik = $('#socPlik').files[0];
    const wlasne = (p) => form[p].value.trim() && form[p].value !== zAI[p];
    const wskazowki = POLA.filter(wlasne).map((p) => form[p].value.trim()).join('\n');
    if (!plik && !wskazowki) { stan.textContent = 'Dodaj plik albo wpisz kilka słów, o czym ma być post.'; return; }
    if (POLA.every(wlasne)) { stan.textContent = 'Wszystkie pola są już wypełnione. Wyczyść to, które mam zaproponować.'; return; }
    btn.disabled = true;
    stan.textContent = 'Oglądam plik i piszę propozycję…';
    let komunikat;
    try {
      let kadry = [];
      if (plik) {
        try { kadry = await socKadry(plik); } catch (err) {
          if (!wskazowki) throw new Error(`${err.message} Wpisz w opisie kilka słów o poście i kliknij „Zaproponuj opis”.`);
        }
      }
      if (numer !== numerPodpowiedzi) return;
      const d = await api('/socjale/opis', { method: 'POST', body: {
        kadry, wskazowki, nazwa: plik?.name, rodzaj: plik && /^video\//.test(plik.type) ? 'film' : 'zdjecie',
      } });
      if (numer !== numerPodpowiedzi || !form.isConnected) return;
      POLA.forEach((p) => { if (!wlasne(p)) { form[p].value = d[p]; zAI[p] = form[p].value; } });
      komunikat = 'Gotowe. Przeczytaj i popraw przed publikacją.';
      uwagi();
    } catch (err) {
      komunikat = err.message;
    } finally {
      // Nowszy plik ma już własną podpowiedź — stara nie nadpisuje jej stanu.
      if (numer === numerPodpowiedzi) { btn.disabled = false; if (komunikat) stan.textContent = komunikat; }
    }
  };
  $('#socPodpowiedz').onclick = podpowiedz;
  form.querySelectorAll('[name=tryb]').forEach((r) => { r.onchange = () => { $('#socKiedy').disabled = form.tryb.value !== 'plan'; }; });
  $('#socPlik').onchange = () => {
    const plik = $('#socPlik').files[0];
    const podglad = $('#socPodglad');
    podglad.innerHTML = '';
    if (plik) {
      const url = URL.createObjectURL(plik);
      podglad.innerHTML = /^video\//.test(plik.type)
        ? `<video src="${url}" controls muted style="max-width:260px;max-height:260px;border-radius:8px"></video>`
        : `<img src="${url}" alt="" style="max-width:260px;max-height:260px;border-radius:8px">`;
      podpowiedz();
    } else {
      numerPodpowiedzi += 1; // plik usunięty — spóźniona odpowiedź ma nic nie wpisać
      $('#socPodpowiedz').disabled = false;
      $('#socPodpowiedzStan').textContent = '';
    }
    uwagi();
  };
  uwagi();

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (uwagi().length) return toast('Popraw najpierw uwagi nad przyciskiem.', true);
    const kanaly = [...form.querySelectorAll('[name=kanaly]:checked')].map((x) => x.value);
    if (!kanaly.length) return toast('Zaznacz co najmniej jeden kanał.', true);
    const dane = new FormData();
    const plik = $('#socPlik').files[0];
    if (plik) dane.append('plik', plik);
    dane.append('naglowek', form.naglowek.value);
    dane.append('opis', form.opis.value);
    dane.append('hashtagi', form.hashtagi.value);
    kanaly.forEach((k) => dane.append('kanaly', k));
    if (form.tryb.value === 'plan') {
      const kiedy = new Date($('#socKiedy').value);
      if (Number.isNaN(kiedy.getTime())) return toast('Wybierz datę i godzinę.', true);
      dane.append('kiedy', kiedy.toISOString());
    } else dane.append('kiedy', 'teraz');

    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    btn.textContent = plik ? 'Wgrywam plik…' : 'Wysyłam…';
    try {
      // Plik idzie formularzem, nie JSON-em — dlatego z pominięciem api(), ale z tym samym tokenem sesji.
      const t = czytajToken();
      const res = await fetch('/api/admin/socjale/posty', { method: 'POST', body: dane, headers: t ? { Authorization: `Bearer ${t}` } : {} });
      przyjmijOdnowienie(res);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Błąd ${res.status}`);
      toast(form.tryb.value === 'plan' ? 'Post zaplanowany.' : 'Publikuję — wynik pojawi się na liście.');
      render();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = 'Opublikuj';
    }
  };

  // Lista postów
  view.querySelectorAll('[data-soc-ponow]').forEach((b) => { b.onclick = async () => {
    try { await api(`/socjale/posty/${b.dataset.socPonow}/ponow`, { method: 'POST' }); toast('Ponawiam nieudane kanały.'); render(); }
    catch (err) { toast(err.message, true); }
  }; });
  view.querySelectorAll('[data-soc-usun]').forEach((b) => { b.onclick = async () => {
    if (!confirm('Usunąć post z listy w panelu? Na Facebooku, Instagramie i TikToku zostanie, jeśli już tam jest.')) return;
    try { await api(`/socjale/posty/${b.dataset.socUsun}`, { method: 'DELETE' }); render(); }
    catch (err) { toast(err.message, true); }
  }; });
  view.querySelectorAll('[data-soc-kopiuj]').forEach((b) => { b.onclick = async () => {
    const p = posty.find((x) => String(x.id) === b.dataset.socKopiuj);
    try { await navigator.clipboard.writeText(p.opisPelny); toast('Opis skopiowany — wklej go w TikToku.'); }
    catch { toast('Nie udało się skopiować.', true); }
  }; });

  // Dopóki coś się publikuje albo czeka na swoją godzinę — odświeżaj, ale nie w trakcie pisania posta.
  const pisze = () => !form.naglowek.value && !form.opis.value && !form.hashtagi.value && !$('#socPlik').files.length;
  if (posty.some((p) => ['w_trakcie', 'zaplanowany'].includes(p.status))) odswiezajCo(10, pisze);
};

/* ------------------------------- router ------------------------------- */

/* Widok renderuje się tylko przy zmianie adresu, więc panel zostawiony otwarty
   pokazywał stan sprzed godzin. Widoki, które żyją własnym życiem — poczta,
   ruch, pulpit — zamawiają odświeżanie co kilkadziesiąt sekund. */
let timerOdswiezania = null;

function odswiezajCo(sekundy, wolno = () => true) {
  clearInterval(timerOdswiezania);
  timerOdswiezania = setInterval(() => {
    if (document.hidden) return;    // karta w tle — szkoda łącza
    if (modal.open) return;         // otwarte okienko
    if (!wolno()) return;           // widok mówi, że akurat nie pora
    render();
  }, sekundy * 1000);
}

async function render() {
  clearInterval(timerOdswiezania);
  timerOdswiezania = null;
  const raw = (location.hash || '#/pulpit').slice(1).split('?')[0];
  const parts = raw.split('/').filter(Boolean);
  let handler = views[`/${parts.join('/')}`];
  let arg;
  if (!handler && parts.length === 2) {
    handler = views[`/${parts[0]}/:id`];
    arg = parts[1];
  }
  if (!handler) handler = views['/pulpit'];

  document.querySelectorAll('#nav a').forEach((a) => {
    a.classList.toggle('active', a.getAttribute('href').startsWith(`#/${parts[0] || 'pulpit'}`));
  });

  try {
    await handler(arg);
  } catch (err) {
    view.innerHTML = `<div class="notice bad">${esc(err.message)}</div>`;
  }
}

addEventListener('hashchange', render);

$('#logout').onclick = async () => {
  await fetch('/api/auth/logout', { method: 'POST', headers: naglowki() });
  zapiszToken('');
  location.href = '/admin/login';
};

/* Domyślnie panel wygląda jak strona — jasno. Wybór zapamiętuje przeglądarka. */
const themeBtn = $('#themeToggle');
function applyTheme(mode) {
  if (mode === 'dark') document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
  themeBtn.textContent = mode === 'dark' ? 'Jasny' : 'Ciemny';
  try { localStorage.setItem('p21theme', mode); } catch { /* tryb prywatny */ }
}
themeBtn.onclick = () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
applyTheme(document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light');

(async function boot() {
  try {
    const res = await fetch('/api/auth/me', { headers: naglowki() });
    przyjmijOdnowienie(res);
    if (!res.ok) {
      const powod = await res.json().then((d) => d.powod).catch(() => '');
      zapiszToken('');
      location.href = '/admin/login' + (powod ? `?powod=${encodeURIComponent(powod)}` : '');
      return;
    }
    $('#whoami').textContent = (await res.json()).email;
  } catch {
    location.href = '/admin/login';
    return;
  }
  // Aplikacja z ekranu początkowego startuje od planu dnia.
  if (!location.hash && czyAplikacja()) location.hash = '#/plan';
  render();
  // Service worker odbiera powiadomienia push; kliknięte otwiera właściwy widok.
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin/' }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.typ === 'otworz' && e.data.url) {
        const u = new URL(e.data.url);
        if (u.hash && u.hash !== location.hash) location.hash = u.hash; else render();
      }
    });
  }
})();
