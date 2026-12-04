(() => {
  const app = document.getElementById('app');
  const nav = document.getElementById('nav');
  let csrf = '', user = null, courts = [];

  // Build DOM safely (textContent only, so user input can never inject HTML)
  const h = (tag, attrs = {}, ...kids) => {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat()) e.append(c instanceof Node ? c : document.createTextNode(c ?? ''));
    return e;
  };

  async function api(path, method = 'GET', body) {
    const res = await fetch('/api' + path, {
      method, credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Something went wrong.');
    return data;
  }

  const peso = (n) => '₱' + Number(n).toLocaleString('en-PH');
  const hr = (n) => `${n % 12 || 12} ${n % 24 < 12 ? 'AM' : 'PM'}`;
  const slotLabel = (s) => `${hr(s)} – ${hr(s + 1)}`;
  const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Manila' });
  const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
  const niceDate = (d) => new Date(d + 'T00:00:00Z').toLocaleDateString('en-PH', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });

  let toastTimer;
  function toast(msg, bad = false) {
    const t = document.getElementById('toast');
    t.textContent = msg; t.className = 'show' + (bad ? ' bad' : '');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.className = ''; }, 3200);
  }

  function renderNav() {
    const items = [h('a', { href: '#/' }, 'Courts')];
    if (user) {
      items.push(h('a', { href: '#/bookings' }, 'My bookings'));
      if (user.role === 'admin') items.push(h('a', { href: '#/admin' }, 'Admin'));
      items.push(h('span', { class: 'who' }, user.name));
      items.push(h('button', { type: 'button', onclick: logout }, 'Log out'));
    } else {
      items.push(h('a', { href: '#/login' }, 'Log in'), h('a', { href: '#/register', class: 'cta' }, 'Sign up'));
    }
    nav.replaceChildren(...items);
  }

  async function logout() {
    try { await api('/auth/logout', 'POST'); } catch (e) { /* ignore */ }
    const me = await api('/auth/me');
    csrf = me.csrf; user = null;
    renderNav(); location.hash = '#/'; toast('You are logged out.');
  }

  const courtDiagram = () => {
    const ns = 'http://www.w3.org/2000/svg';
    const wrap = document.createElement('div');
    wrap.innerHTML = `<svg viewBox="0 0 500 470" role="img" aria-label="Basketball half court" xmlns="${ns}">
      <rect x="4" y="4" width="492" height="462" fill="#d99a4e" stroke="#fff8ea" stroke-width="6"/>
      <rect x="170" y="4" width="160" height="190" fill="#16243f" stroke="#fff8ea" stroke-width="5"/>
      <circle cx="250" cy="194" r="60" fill="none" stroke="#fff8ea" stroke-width="5"/>
      <path d="M60 4 V140 A190 190 0 0 0 440 140 V4" fill="none" stroke="#fff8ea" stroke-width="5"/>
      <path d="M205 4 a45 45 0 0 0 90 0" fill="none" stroke="#fff8ea" stroke-width="4"/>
      <line x1="220" y1="22" x2="280" y2="22" stroke="#fff8ea" stroke-width="6"/>
      <circle cx="250" cy="40" r="10" fill="none" stroke="#e8590c" stroke-width="5"/>
    </svg>`;
    return wrap.firstElementChild;
  };

  // ---------- Views ----------
  async function renderHome() {
    const hero = h('section', { class: 'hero' }, h('div', { class: 'wrap' },
      h('div', {},
        h('h1', {}, 'Reserve the court. Just show up and play.'),
        h('p', {}, 'See which hours are open, pick your slots, and your game is booked. No more group-chat back and forth.'),
        h('div', { class: 'actions' },
          h('a', { class: 'btn accent', href: '#courts' , onclick: (e) => { e.preventDefault(); document.getElementById('courts')?.scrollIntoView({ behavior: 'smooth' }); } }, 'Find a court'),
          user ? null : h('a', { class: 'btn ghost', href: '#/register' }, 'Create account'))),
      courtDiagram()));

    const list = h('div', { class: 'grid' });
    const section = h('section', { class: 'wrap', id: 'courts' }, h('h2', {}, 'Courts'), list);
    app.replaceChildren(hero, section);

    try {
      courts = (await api('/courts')).courts;
      list.replaceChildren(...(courts.length ? courts.map((c) => h('article', { class: 'court' },
        h('h3', {}, c.name),
        h('div', { class: 'meta' }, c.location),
        h('div', {}, c.description),
        h('div', { class: 'meta' }, `Open ${hr(c.open_hour)} to ${hr(c.close_hour)}`),
        h('div', { class: 'price' }, peso(c.price_per_hour), h('small', {}, ' / hour')),
        h('a', { class: 'btn accent', href: '#/court/' + c.id }, 'Check open hours')))
        : [h('p', { class: 'empty' }, 'No courts are listed yet.')]));
    } catch (e) { list.replaceChildren(h('p', { class: 'empty' }, e.message)); }
  }

  async function renderCourt(id) {
    if (!courts.length) courts = (await api('/courts')).courts;
    const c = courts.find((x) => String(x.id) === String(id));
    if (!c) { app.replaceChildren(h('div', { class: 'wrap' }, h('p', {}, 'Court not found.'), h('a', { href: '#/' }, 'Back to courts'))); return; }

    let date = today();
    const sel = new Set();
    const grid = h('div', { class: 'slots' });
    const summary = h('div', { class: 'summary' });
    const dateIn = h('input', { type: 'date', id: 'date', value: date, min: date, max: addDays(date, 30) });

    function update() {
      const n = sel.size;
      const btn = h('button', { class: 'btn accent', type: 'button', disabled: n === 0, onclick: confirm }, user ? 'Confirm booking' : 'Log in to book');
      summary.replaceChildren(
        h('div', {}, n ? `${n} hour${n > 1 ? 's' : ''} on ${niceDate(date)}` : 'Pick up to 4 hourly slots', h('br'), h('strong', {}, peso(n * c.price_per_hour))),
        btn);
    }

    async function load() {
      sel.clear();
      try {
        const a = await api(`/courts/${c.id}/availability?date=${date}`);
        grid.replaceChildren(...a.slots.map((s) => {
          const b = h('button', { type: 'button', class: 'slot' + (s.taken ? ' taken' : ''), disabled: s.taken }, slotLabel(s.hour));
          b.addEventListener('click', () => {
            if (sel.has(s.hour)) sel.delete(s.hour); else if (sel.size < 4) sel.add(s.hour);
            b.classList.toggle('sel', sel.has(s.hour)); update();
          });
          return b;
        }));
      } catch (e) { grid.replaceChildren(h('p', { class: 'err' }, e.message)); }
      update();
    }

    async function confirm() {
      if (!user) { location.hash = '#/login'; return; }
      try {
        await api('/reservations', 'POST', { court_id: c.id, date, hours: [...sel] });
        toast('Booked! See you on the court.'); location.hash = '#/bookings';
      } catch (e) { toast(e.message, true); load(); }
    }

    dateIn.addEventListener('change', () => { if (dateIn.value) { date = dateIn.value; load(); } });

    app.replaceChildren(h('div', { class: 'wrap' },
      h('a', { class: 'back', href: '#/' }, '← All courts'),
      h('div', { class: 'panel' },
        h('h2', {}, c.name),
        h('p', { class: 'meta' }, `${c.location} · ${peso(c.price_per_hour)} per hour · pay at the court`),
        h('label', { for: 'date' }, 'Date'), dateIn,
        h('div', { class: 'legend' }, h('span', {}, 'Open slots are tan.'), h('span', {}, 'Crossed-out slots are taken or already past.')),
        grid, summary)));
    load();
  }

  function renderAuth(mode) {
    const reg = mode === 'register';
    const err = h('p', { class: 'err', role: 'alert' });
    const f = (id, label, type, extra = {}) => [h('label', { for: id }, label), h('input', { id, name: id, type, required: true, ...extra })];
    const form = h('form', { novalidate: true, onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      const body = Object.fromEntries(new FormData(form));
      try {
        const r = await api(reg ? '/auth/register' : '/auth/login', 'POST', body);
        csrf = r.csrf; user = r.user; renderNav(); location.hash = '#/';
        toast(reg ? 'Account created. Welcome to BALLHOG!' : 'Welcome back, ' + user.name + '.');
      } catch (ex) { err.textContent = ex.message; }
    } },
      reg ? f('name', 'Full name', 'text', { autocomplete: 'name', maxlength: 80 }) : null,
      f('email', 'Email', 'email', { autocomplete: 'email' }),
      reg ? f('phone', 'Mobile number', 'tel', { placeholder: '09171234567', autocomplete: 'tel' }) : null,
      f('password', 'Password', 'password', { autocomplete: reg ? 'new-password' : 'current-password' }),
      reg ? h('p', { class: 'hint' }, 'At least 8 characters, with a letter and a number.') : null,
      err,
      h('p', {}, h('button', { class: 'btn accent', type: 'submit' }, reg ? 'Create account' : 'Log in')),
      h('p', { class: 'hint' }, reg ? 'Already have an account? ' : 'New here? ',
        h('a', { href: reg ? '#/login' : '#/register' }, reg ? 'Log in' : 'Create an account')));
    app.replaceChildren(h('div', { class: 'wrap' }, h('div', { class: 'panel auth' }, h('h2', {}, reg ? 'Create account' : 'Log in'), form)));
  }

  const statusTag = (s) => h('span', { class: 'tag ' + s }, s === 'confirmed' ? 'Confirmed' : 'Cancelled');

  async function cancel(id, reload) {
    if (!window.confirm('Cancel this reservation?')) return;
    try { await api('/reservations/' + id, 'DELETE'); toast('Reservation cancelled.'); reload(); }
    catch (e) { toast(e.message, true); }
  }

  async function renderBookings() {
    if (!user) { location.hash = '#/login'; return; }
    const box = h('div', { class: 'table-wrap panel' });
    app.replaceChildren(h('div', { class: 'wrap' }, h('h2', {}, 'My bookings'), box));
    const { reservations } = await api('/reservations/mine');
    if (!reservations.length) { box.replaceChildren(h('p', { class: 'empty' }, 'No bookings yet. Pick a court and grab a slot.'), h('p', { class: 'empty' }, h('a', { class: 'btn accent', href: '#/' }, 'Browse courts'))); return; }
    box.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Court', 'Date', 'Time', 'Price', 'Status', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, reservations.map((r) => h('tr', {},
        h('td', {}, r.court_name), h('td', {}, niceDate(r.reservation_date)), h('td', {}, slotLabel(r.start_hour)),
        h('td', {}, peso(r.price)), h('td', {}, statusTag(r.status)),
        h('td', {}, r.status === 'confirmed' ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => cancel(r.id, renderBookings) }, 'Cancel') : ''))))));
  }

  async function renderAdmin() {
    if (!user || user.role !== 'admin') { location.hash = '#/'; return; }
    const resBox = h('div', { class: 'table-wrap panel' }), courtBox = h('div', { class: 'table-wrap panel' });
    const err = h('p', { class: 'err', role: 'alert' });
    const nf = (id, label, type, extra = {}) => h('div', {}, h('label', { for: id }, label), h('input', { id, name: id, type, required: true, ...extra }));
    const form = h('form', { class: 'panel', onsubmit: async (e) => {
      e.preventDefault(); err.textContent = '';
      try { await api('/admin/courts', 'POST', Object.fromEntries(new FormData(form))); toast('Court added.'); renderAdmin(); }
      catch (ex) { err.textContent = ex.message; }
    } },
      h('h3', {}, 'Add a court'),
      h('div', { class: 'two' }, nf('name', 'Name', 'text'), nf('location', 'Location', 'text')),
      h('div', { class: 'two' }, nf('price_per_hour', 'Price per hour (₱)', 'number', { min: 1, step: '0.01' }), nf('description', 'Short description', 'text', { required: false })),
      h('div', { class: 'two' }, nf('open_hour', 'Opens (0-23)', 'number', { min: 0, max: 23, value: 6 }), nf('close_hour', 'Closes (1-24)', 'number', { min: 1, max: 24, value: 22 })),
      err, h('p', {}, h('button', { class: 'btn accent', type: 'submit' }, 'Add court')));

    app.replaceChildren(h('div', { class: 'wrap stack' },
      h('section', {}, h('h2', {}, 'All reservations'), resBox),
      h('section', {}, h('h2', {}, 'Courts'), courtBox, h('br'), form)));

    const [rs, cs] = await Promise.all([api('/admin/reservations'), api('/admin/courts')]);
    resBox.replaceChildren(rs.reservations.length ? h('table', {},
      h('thead', {}, h('tr', {}, ['Player', 'Phone', 'Court', 'Date', 'Time', 'Status', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, rs.reservations.map((r) => h('tr', {},
        h('td', {}, r.user_name), h('td', {}, r.phone), h('td', {}, r.court_name), h('td', {}, niceDate(r.reservation_date)),
        h('td', {}, slotLabel(r.start_hour)), h('td', {}, statusTag(r.status)),
        h('td', {}, r.status === 'confirmed' ? h('button', { class: 'btn small ghost', type: 'button', onclick: () => cancel(r.id, renderAdmin) }, 'Cancel') : '')))))
      : h('p', { class: 'empty' }, 'No reservations yet.'));
    courtBox.replaceChildren(h('table', {},
      h('thead', {}, h('tr', {}, ['Court', 'Location', 'Price/hr', 'Hours', 'Listed', ''].map((t) => h('th', {}, t)))),
      h('tbody', {}, cs.courts.map((c) => h('tr', {},
        h('td', {}, c.name), h('td', {}, c.location), h('td', {}, peso(c.price_per_hour)), h('td', {}, `${hr(c.open_hour)} – ${hr(c.close_hour)}`),
        h('td', {}, c.is_active ? 'Yes' : 'Hidden'),
        h('td', {}, h('button', { class: 'btn small ghost', type: 'button', onclick: async () => {
          try { await api('/admin/courts/' + c.id, 'PATCH', { is_active: !c.is_active }); courts = []; renderAdmin(); } catch (e) { toast(e.message, true); }
        } }, c.is_active ? 'Hide' : 'Show')))))));
  }

  async function route() {
    const [, page, id] = location.hash.slice(1).split('/');
    window.scrollTo(0, 0);
    try {
      if (page === 'court') await renderCourt(id);
      else if (page === 'login') renderAuth('login');
      else if (page === 'register') renderAuth('register');
      else if (page === 'bookings') await renderBookings();
      else if (page === 'admin') await renderAdmin();
      else await renderHome();
    } catch (e) {
      if (/log in/i.test(e.message)) { user = null; renderNav(); location.hash = '#/login'; }
      toast(e.message, true);
    }
  }

  (async () => {
    try { const me = await api('/auth/me'); csrf = me.csrf; user = me.user; } catch (e) { /* offline */ }
    renderNav(); route();
    window.addEventListener('hashchange', route);
  })();
})();
