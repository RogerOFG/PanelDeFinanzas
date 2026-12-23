// Capa de persistencia — habla con el backend (FinBot API -> Neon Postgres).
// Mantiene en memoria una copia (this._db) para que el resto de la app siga
// leyendo/escribiendo de forma síncrona como antes; las escrituras se
// reflejan primero en memoria (optimista) y se sincronizan en segundo plano.

const API_BASE = window.FINBOT_API_BASE || 'http://localhost:4000/api';
const PREFS_KEY = 'finbot_prefs_v1'; // solo preferencias locales de la tasa de cambio (no es data financiera)

const ENDPOINTS = {
  cuentas: '/cuentas',
  transacciones: '/transacciones',
  metas: '/metas',
  prestamos: '/prestamos',
  deudas: '/deudas',
  miembros: '/miembros',
  tarjetas: '/tarjetas'
};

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
  _db: { cuentas: [], transacciones: [], metas: [], prestamos: [], deudas: [], miembros: [], tarjetas: [], config: { tasaCambio: 4000 } },
  _ready: false,

  // Carga todas las colecciones del usuario autenticado desde el backend.
  async initFromServer() {
    const prefs = loadPrefs();
    const [cuentas, transacciones, metas, prestamos, deudas, miembros, tarjetas, config] = await Promise.all([
      apiFetch('/cuentas'),
      apiFetch('/transacciones'),
      apiFetch('/metas'),
      apiFetch('/prestamos'),
      apiFetch('/deudas'),
      apiFetch('/miembros'),
      apiFetch('/tarjetas'),
      apiFetch('/config')
    ]);
    this._db = {
      cuentas, transacciones, metas, prestamos, deudas, miembros, tarjetas,
      config: {
        tasaCambio: config.tasaCambio,
        tasaCambioAuto: prefs.tasaCambioAuto !== false,
        tasaCambioActualizada: prefs.tasaCambioActualizada || null
      }
    };
    this._ready = true;
    App.updateNotifDot();
  },

  // Un registro recién creado aún no tiene su ID real: editarlo o borrarlo fallaría en el servidor.
  _guardando(id) {
    if (!String(id).startsWith('tmp_')) return false;
    UI.toast('Aún se está guardando, intenta de nuevo en un segundo', 'warn');
    return true;
  },

  load() {
    return this._db;
  },

  get(collection) {
    return this._db[collection];
  },

  find(collection, id) {
    // Los IDs vienen como número desde el servidor, pero como string desde
    // atributos data-* del HTML — comparamos como texto para que siempre calcen.
    return this._db[collection].find(i => String(i.id) === String(id));
  },

  // `onError` es opcional: se llama si el servidor rechaza el guardado, para que
  // la vista pueda revertir efectos secundarios optimistas (ej: saldo de una cuenta)
  // que hizo por fuera de este objeto antes de llamar a insert/update.
  // `onSuccess(created)` es opcional: se llama cuando el servidor confirma el registro
  // con su ID real — úsalo antes de mostrar botones de acción sobre el objeto recién
  // creado, para no quedar apuntando al ID temporal.
  insert(collection, obj, onError, onSuccess) {
    const tempId = 'tmp_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
    obj.id = tempId;
    this._db[collection].push(obj);

    apiFetch(ENDPOINTS[collection], { method: 'POST', body: JSON.stringify(obj) })
      .then(created => {
        const idx = this._db[collection].findIndex(i => i.id === tempId);
        // Mismo objeto: un formulario ya abierto sobre él pasa a tener el ID real.
        if (idx !== -1) Object.assign(this._db[collection][idx], created);
        else if (!this.find(collection, created.id)) this._db[collection].push(created); // hubo una recarga mientras se guardaba
        if (onSuccess) onSuccess(created);
        else App.renderCurrentView(); // los botones ya dibujados apuntan al ID temporal
      })
      .catch(err => {
        this._db[collection] = this._db[collection].filter(i => i.id !== tempId);
        if (onError) onError(err);
        UI.toast('No se pudo guardar en el servidor: ' + err.message, 'danger');
      });

    return obj;
  },

  update(collection, id, patch, onError, onSuccess) {
    const item = this.find(collection, id);
    if (!item || this._guardando(id)) return null;
    const before = { ...item };
    Object.assign(item, patch);

    apiFetch(`${ENDPOINTS[collection]}/${id}`, { method: 'PUT', body: JSON.stringify(item) })
      .then(updated => { Object.assign(item, updated); if (onSuccess) onSuccess(updated); })
      .catch(err => {
        Object.assign(item, before);
        if (onError) onError(err);
        UI.toast('No se pudo actualizar en el servidor: ' + err.message, 'danger');
      });

    return item;
  },

  remove(collection, id) {
    if (this._guardando(id)) {
      const rechazo = Promise.reject(new Error('Aún se está guardando'));
      rechazo.catch(() => {});
      return rechazo;
    }
    const removed = this._db[collection].find(i => String(i.id) === String(id));
    this._db[collection] = this._db[collection].filter(i => String(i.id) !== String(id));
    const p = apiFetch(`${ENDPOINTS[collection]}/${id}`, { method: 'DELETE' })
      .catch(err => {
        if (removed) this._db[collection].push(removed);
        App.renderCurrentView();
        UI.toast('No se pudo eliminar: ' + err.message, 'danger');
        throw err;
      });
    p.catch(() => {});
    return p;
  },

  // Ya no hace falta persistir "todo el árbol" como en localStorage — cada insert/update/remove
  // sincroniza su propio cambio. Se mantiene como no-op para no romper vistas que aún la llaman
  // tras una mutación optimista directa sobre un objeto ya cacheado (ej: transferencias).
  save() {},

  // Llamadas a acciones específicas del backend (mueven dinero de forma atómica en el servidor).
  aporteMeta(id, monto) {
    return apiFetch(`/metas/${id}/aporte`, { method: 'POST', body: JSON.stringify({ monto }) });
  },
  pagoPrestamo(id, { monto, cuentaId, fecha, soloRegistro }) {
    return apiFetch(`/prestamos/${id}/pago`, { method: 'POST', body: JSON.stringify({ monto, cuentaId, fecha, soloRegistro }) });
  },
  pagoDeuda(id, { monto, cuentaId, fecha, soloRegistro }) {
    return apiFetch(`/deudas/${id}/pago`, { method: 'POST', body: JSON.stringify({ monto, cuentaId, fecha, soloRegistro }) });
  },
  pagoMiembro(id, { monto, cuentaId, fecha, soloRegistro }) {
    return apiFetch(`/miembros/${id}/pago`, { method: 'POST', body: JSON.stringify({ monto, cuentaId, fecha, soloRegistro }) });
  },
  agregarCompraTarjeta(tarjetaId, compra) {
    return apiFetch(`/tarjetas/${tarjetaId}/compras`, { method: 'POST', body: JSON.stringify(compra) });
  },
  eliminarCompraTarjeta(compraId) {
    return apiFetch(`/tarjetas/compras/${compraId}`, { method: 'DELETE' });
  },
  pagoTarjeta(id, { cuentaId, fecha }) {
    return apiFetch(`/tarjetas/${id}/pago`, { method: 'POST', body: JSON.stringify({ cuentaId, fecha }) });
  },
  editarCompraTarjeta(compraId, data) {
    return apiFetch(`/tarjetas/compras/${compraId}`, { method: 'PUT', body: JSON.stringify(data) });
  },
  devolucionTarjeta(id, { compraId, monto, cuentaId, fecha }) {
    return apiFetch(`/tarjetas/${id}/devolucion`, { method: 'POST', body: JSON.stringify({ compraId, monto, cuentaId, fecha }) });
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
