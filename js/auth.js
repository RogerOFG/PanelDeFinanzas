// Autenticación con Google (Sign-In con Gmail) usando Google Identity Services.
// El backend valida el token de Google y devuelve la sesión propia (JWT de 30 días);
// ALLOWED_EMAILS aquí solo sirve para mostrar el error antes de llamarlo.
//
// CONFIGURACIÓN NECESARIA (hazlo antes de usar la app):
// 1. Ve a https://console.cloud.google.com/apis/credentials
// 2. Crea (o usa) un proyecto y crea credenciales "ID de cliente de OAuth" tipo "Aplicación web".
// 3. En "Orígenes de JavaScript autorizados" agrega la URL desde donde abrirás la app
//    (ej: http://localhost:5500, https://tuusuario.github.io, etc).
// 4. Copia el "Client ID" (termina en .apps.googleusercontent.com) y pégalo abajo en CLIENT_ID.
// 5. En ALLOWED_EMAILS agrega tu(s) correo(s) de Gmail permitidos para entrar.

const AUTH_CONFIG = {
  CLIENT_ID: '829352713763-4e538a8e08p6rlgdvks9tp35qo7qjem9.apps.googleusercontent.com',
  ALLOWED_EMAILS: [
    'gamesalpha1@gmail.com',
  ],
  SESSION_KEY: 'finbot_session_v1'
};

const Auth = {
  currentUser: null,

  isConfigured() {
    return AUTH_CONFIG.CLIENT_ID && !AUTH_CONFIG.CLIENT_ID.startsWith('PON_AQUI');
  },

  init(onAuthenticated) {
    this.onAuthenticated = onAuthenticated;

    const saved = this.loadSession();
    if (saved && this.isSessionValid(saved)) {
      this.currentUser = saved;
      this.showApp();
      onAuthenticated();
      return;
    }

    this.showLogin();
  },

  loadSession() {
    try {
      const raw = localStorage.getItem(AUTH_CONFIG.SESSION_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) {
      return null;
    }
  },

  isSessionValid(session) {
    return session && session.exp && (Date.now() / 1000) < session.exp;
  },

  getToken() {
    return this.currentUser ? this.currentUser.token : null;
  },

  showLogin() {
    document.getElementById('login-screen').style.display = 'flex';
    document.getElementById('app-root').style.display = 'none';

    if (!this.isConfigured()) {
      document.getElementById('login-status').innerHTML =
        `⚠️ Falta configurar el inicio de sesión con Google.<br>
         Edita <code>js/auth.js</code> y coloca tu <b>Client ID</b> de Google Cloud Console.`;
      return;
    }

    if (!window.google || !window.google.accounts) {
      this.intentosGoogle = (this.intentosGoogle || 0) + 1;
      document.getElementById('login-status').textContent = this.intentosGoogle < 30
        ? 'Cargando servicio de inicio de sesión de Google...'
        : 'No se pudo cargar el inicio de sesión de Google. Revisa tu conexión o si un bloqueador de anuncios lo impide.';
      setTimeout(() => this.showLogin(), 300);
      return;
    }

    document.getElementById('login-status').textContent = this.avisoLogin || '';

    google.accounts.id.initialize({
      client_id: AUTH_CONFIG.CLIENT_ID,
      callback: (response) => this.handleCredentialResponse(response)
    });

    google.accounts.id.renderButton(
      document.getElementById('google-signin-button'),
      { theme: 'filled_black', size: 'large', shape: 'pill', text: 'signin_with', width: 260 }
    );

    google.accounts.id.prompt();
  },

  async handleCredentialResponse(response) {
    let payload;
    try {
      payload = this.decodeJwt(response.credential);
    } catch (e) {
      UI.toast('No se pudo procesar la sesión de Google', 'danger');
      return;
    }

    const email = payload.email;

    if (AUTH_CONFIG.ALLOWED_EMAILS.length > 0 && !AUTH_CONFIG.ALLOWED_EMAILS.includes(email)) {
      document.getElementById('login-status').innerHTML =
        `🚫 La cuenta <b>${escapeHtml(email)}</b> no tiene acceso a esta app.<br>Agrega tu correo en <code>ALLOWED_EMAILS</code> dentro de <code>js/auth.js</code>.`;
      google.accounts.id.disableAutoSelect();
      return;
    }

    document.getElementById('login-status').textContent = 'Iniciando sesión...';

    let data;
    try {
      const res = await fetch(`${window.FINBOT_API_BASE}/auth/google`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ credential: response.credential })
      });
      if (!res.ok) throw new Error((await res.json()).error || 'Error de autenticación');
      data = await res.json();
    } catch (e) {
      document.getElementById('login-status').textContent = `No se pudo iniciar sesión: ${e.message}`;
      return;
    }

    const session = {
      email: data.usuario.email,
      name: data.usuario.nombre,
      picture: data.usuario.picture,
      exp: data.exp,
      token: data.token
    };

    localStorage.setItem(AUTH_CONFIG.SESSION_KEY, JSON.stringify(session));
    this.currentUser = session;
    this.showApp();
    if (this.onAuthenticated) this.onAuthenticated();
  },

  decodeJwt(token) {
    const base64Url = token.split('.')[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const json = decodeURIComponent(
      atob(base64)
        .split('')
        .map(c => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(json);
  },

  showApp() {
    document.getElementById('login-screen').style.display = 'none';
    document.getElementById('app-root').style.display = '';
    this.renderUserBadge();
  },

  renderUserBadge() {
    const el = document.getElementById('user-badge');
    if (!el || !this.currentUser) return;
    const inicial = (this.currentUser.name || this.currentUser.email || '?')[0].toUpperCase();
    el.textContent = inicial;
    if (this.currentUser.picture) {
      el.innerHTML = `<img src="${escapeHtml(this.currentUser.picture)}" alt="" class="user-avatar" referrerpolicy="no-referrer">`;
      el.firstElementChild.onerror = () => { el.textContent = inicial; };
    }
    el.onclick = () => this.openAccountMenu();
  },

  // El servidor rechazó el token (venció o ya no es válido): vuelve al login en vez de dejar la app a medias.
  sesionVencida() {
    if (!this.currentUser) return;
    localStorage.removeItem(AUTH_CONFIG.SESSION_KEY);
    this.currentUser = null;
    this.avisoLogin = 'Tu sesión venció. Vuelve a iniciar sesión.';
    UI.closeModal();
    this.showLogin();
  },

  openAccountMenu() {
    UI.openModal('Cuenta', `
      <div class="account-menu">
        ${this.currentUser.picture ? `<img src="${escapeHtml(this.currentUser.picture)}" alt="" class="account-menu-avatar" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
        <div class="account-menu-name">${escapeHtml(this.currentUser.name || '')}</div>
        <div class="account-menu-email">${escapeHtml(this.currentUser.email || '')}</div>
      </div>
      <div class="account-menu-divider"></div>
      <button class="btn danger account-menu-logout" id="logout-btn">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/></svg>
        Cerrar sesión
      </button>
    `, {
      onMount: (root) => {
        root.querySelector('#logout-btn').onclick = () => Auth.logout();
      }
    });
  },

  logout() {
    localStorage.removeItem(AUTH_CONFIG.SESSION_KEY);
    this.currentUser = null;
    if (window.google && google.accounts) google.accounts.id.disableAutoSelect();
    UI.closeModal();
    location.reload();
  }
};
