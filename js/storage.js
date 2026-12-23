// Capa de datos — habla con el backend (FinBot API -> Neon Postgres) y guarda una copia en
// memoria (this._db) para que las páginas se dibujen sin esperar a la red.
//
// Cada cambio se guarda primero en el servidor y después se recarga todo: lo que se ve en
// pantalla es siempre lo que quedó guardado, nunca un cálculo hecho aparte.

const API_BASE = window.FINBOT_API_BASE || 'http://localhost:4000/api';
const PREFS_KEY = 'finbot_prefs_v1'; // solo preferencias locales de la tasa de cambio (no es data financiera)

const COLECCIONES = ['cuentas', 'transacciones', 'metas', 'prestamos', 'deudas', 'miembros', 'tarjetas', 'config'];

async function apiFetch(path, options = {}) {
  const token = Auth.getToken();
  const res = await fetch(API_BASE + path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  }).catch(() => { throw new Error('Sin conexión con el servidor'); });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (res.status === 401) Auth.sesionVencida();
    throw new Error(body.error || `Error de red (${res.status})`);
  }
  if (res.status === 204) return null;
  return res.json();
}

function loadPrefs() {
  try {
    return JSON.parse(localStorage.getItem(PREFS_KEY)) || {};
  } catch (e) {
    return {};
  }
}

function savePrefs(prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

const Storage = {
  _db: { config: { tasaCambio: 4000 } },
  _ready: false,

  // Trae todo del servidor. Si se piden dos recargas a la vez, vale la última.
  recargar() {
    const turno = this._turno = (this._turno || 0) + 1;
    this._carga = Promise.all(COLECCIONES.map(c => apiFetch('/' + c))).then(datos => {
      if (turno !== this._turno) return this._carga;
      const prefs = loadPrefs();
      this._db = Object.fromEntries(COLECCIONES.map((c, i) => [c, datos[i]]));
      this._db.config.tasaCambioAuto = prefs.tasaCambioAuto !== false;
      this._db.config.tasaCambioActualizada = prefs.tasaCambioActualizada || null;
      this._ready = true;
      this._cargado = { dia: todayISO(), hora: Date.now() };
    });
    return this._carga;
  },

  // La app instalada queda abierta días: al volver, "hoy" ya es otro o hubo cambios desde otro equipo.
  desactualizado() {
    return this._ready && (this._cargado.dia !== todayISO() || Date.now() - this._cargado.hora > 10 * 60 * 1000);
  },

  load() {
    return this._db;
  },

  get(collection) {
    return this._db[collection];
  },

  find(collection, id) {
    // Los IDs vienen como número desde el servidor, pero como texto desde la dirección
    // de la página y los data-*: se comparan como texto para que siempre calcen.
    return this._db[collection].find(i => String(i.id) === String(id));
  },

  cuentasEn(moneda) {
    return this._db.cuentas.filter(c => c.moneda === moneda);
  },

  // Guarda un cambio, recarga los datos y devuelve lo que respondió el servidor.
  async enviar(metodo, ruta, datos) {
    const respuesta = await apiFetch(ruta, { method: metodo, body: datos && JSON.stringify(datos) });
    // El cambio ya quedó guardado: si falla la recarga, no hay que hacer creer que toca repetirlo.
    await this.recargar().catch(() => UI.toast('Se guardó, pero no se pudo actualizar la pantalla. Recarga la app.', 'warn'));
    return respuesta;
  },

  setConfig(patch) {
    Object.assign(this._db.config, patch);
    savePrefs({
      tasaCambioAuto: this._db.config.tasaCambioAuto,
      tasaCambioActualizada: this._db.config.tasaCambioActualizada
    });
    if ('tasaCambio' in patch) {
      apiFetch('/config', { method: 'PUT', body: JSON.stringify({ tasaCambio: this._db.config.tasaCambio }) })
        .catch(err => UI.toast('No se pudo guardar la tasa en el servidor: ' + err.message, 'danger'));
    }
  },

  exportJSON() {
    return JSON.stringify(this._db, null, 2);
  }
};
