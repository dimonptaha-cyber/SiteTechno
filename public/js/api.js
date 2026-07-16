// Shared API client + auth helpers.
const API = {
  async req(method, url, body) {
    const opts = {
      method,
      headers: { 'Content-Type': 'application/json' },
      credentials: 'include'
    };
    const token = localStorage.getItem('token');
    if (token) opts.headers.Authorization = 'Bearer ' + token;
    if (body !== undefined) opts.body = JSON.stringify(body);
    const r = await fetch(url, opts);
    const ct = r.headers.get('content-type') || '';
    const data = ct.includes('application/json') ? await r.json() : await r.text();
    if (!r.ok) throw new Error((data && data.error) || `HTTP ${r.status}`);
    return data;
  },
  get(u)         { return this.req('GET', u); },
  post(u, b)     { return this.req('POST', u, b); },
  put(u, b)      { return this.req('PUT', u, b); },
  del(u)         { return this.req('DELETE', u); }
};

const Auth = {
  user: null,
  async load() {
    try {
      this.user = await API.get('/api/auth/me');
      return this.user;
    } catch {
      this.user = null;
      return null;
    }
  },
  has(perm) {
    return this.user && this.user.permissions.includes(perm);
  },
  async logout() {
    try { await API.post('/api/auth/logout'); } catch {}
    localStorage.removeItem('token');
    location.href = '/';
  }
};

function toast(msg, kind = '') {
  let host = document.getElementById('toast');
  if (!host) {
    host = document.createElement('div');
    host.id = 'toast';
    document.body.appendChild(host);
  }
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  host.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity 0.3s'; }, 3500);
  setTimeout(() => t.remove(), 4000);
}

function el(html) {
  const d = document.createElement('div');
  d.innerHTML = html.trim();
  return d.firstElementChild;
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

async function renderTopbar(activeKey) {
  const user = await Auth.load();
  const tb = document.getElementById('topbar');
  if (!tb) return user;
  const links = [
    { k: 'home',        href: '/',           label: 'Главная' },
    { k: 'cutting',     href: '/cutting',     label: 'Режимы резания' },
    { k: 'calculators', href: '/calculators', label: 'Калькуляторы' },
    { k: 'processes',   href: '/processes',   label: 'Техпроцессы' },
    { k: 'machines',    href: '/machines',    label: 'Станки' },
    { k: 'materials',   href: '/materials',   label: 'Материалы' },
    { k: 'references',  href: '/references',  label: 'Справочники' }
  ];
  if (user && (user.permissions.includes('admin.panel') ||
               user.permissions.includes('users.read') ||
               user.permissions.includes('roles.read'))) {
    links.push({ k: 'admin', href: '/admin', label: 'Администрирование' });
  }
  const navHtml = links.map(l =>
    `<a href="${l.href}" class="${l.k === activeKey ? 'active' : ''}">${l.label}</a>`
  ).join('');
  let userHtml = '';
  if (user) {
    userHtml = `
      <span class="user">
        <span>${escapeHtml(user.username)}</span>
        <span class="role-tag">${escapeHtml(user.role.display)}</span>
        <button class="btn sm ghost" onclick="Auth.logout()">Выход</button>
      </span>`;
  } else {
    userHtml = `
      <span class="user">
        <a href="/login" class="btn sm">Войти</a>
        <a href="/register" class="btn sm primary">Регистрация</a>
      </span>`;
  }
  tb.innerHTML = `
    <a href="/" class="logo">SITE//TECHNO</a>
    <nav>${navHtml}</nav>
    <span class="spacer"></span>
    ${userHtml}
  `;
  return user;
}

function requireAuth(redirect = '/login') {
  if (!Auth.user) { location.href = redirect; return false; }
  return true;
}

function fmt(n, p = 4) {
  if (n === null || n === undefined || isNaN(n)) return '—';
  return Number(n).toFixed(p);
}
