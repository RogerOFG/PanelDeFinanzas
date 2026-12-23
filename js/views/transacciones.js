const CATEGORIAS_GASTO = ['comida', 'transporte', 'renta', 'servicios', 'entretenimiento', 'salud', 'educacion', 'ropa', 'tecnologia', 'hogar', 'juegos', 'regalo', 'prestamo_otorgado', 'otros'];
const CATEGORIAS_INGRESO = ['salario', 'freelance', 'inversiones', 'regalos', 'ventas', 'prestamo_recibido', 'devolucion_prestamo', 'otros'];

function capitalizar(str) {
  return formatCategoria(str);
}

function mesLabel(fechaISO) {
  const d = new Date(fechaISO + 'T00:00:00');
  return capitalizar(d.toLocaleDateString('es-CO', { month: 'long', year: 'numeric' }));
}

// Lunes de la semana actual, en fecha local.
function inicioSemanaISO() {
  const hoy = new Date();
  const dia = hoy.getDay(); // 0 = domingo
  const diff = dia === 0 ? 6 : dia - 1;
  const lunes = new Date(hoy);
  lunes.setDate(hoy.getDate() - diff);
  return dateToISOLocal(lunes);
}

function grupoLabel(fechaISO, hoy, ayer, inicioSemana) {
  if (fechaISO > hoy) return 'Próximos días';
  if (fechaISO === hoy) return 'Hoy';
  if (fechaISO === ayer) return 'Ayer';
  if (fechaISO >= inicioSemana) return 'Esta semana';
  return mesLabel(fechaISO);
}

const TransaccionesView = {
  filtro: { cuentaId: '', tipo: '', categoria: '' },
  limite: 100, // filas dibujadas; "Mostrar más" lo amplía

  renderSkeleton() {
    const container = document.getElementById('view-transacciones');
    const item = `
      <div class="tx-item">
        <div class="skeleton" style="width:38px;height:38px;border-radius:11px;flex-shrink:0;"></div>
        <div class="tx-body">
          <div class="skeleton skeleton-line" style="width:55%;margin-bottom:6px;"></div>
          <div class="skeleton skeleton-line" style="width:75%;"></div>
        </div>
        <div class="skeleton skeleton-line" style="width:55px;"></div>
        <div class="skeleton" style="width:26px;height:26px;border-radius:8px;flex-shrink:0;"></div>
        <div class="skeleton" style="width:26px;height:26px;border-radius:8px;flex-shrink:0;"></div>
      </div>`;
    container.innerHTML = `
      <div class="section-header">
        <div class="skeleton skeleton-line" style="width:120px;"></div>
        <div class="skeleton" style="width:170px;height:40px;border-radius:10px;"></div>
      </div>
      <div class="filters">
        <div class="skeleton" style="width:140px;height:40px;border-radius:10px;"></div>
        <div class="skeleton" style="width:120px;height:40px;border-radius:10px;"></div>
        <div class="skeleton" style="width:150px;height:40px;border-radius:10px;"></div>
      </div>
      <div class="skeleton skeleton-line" style="width:70px;margin:14px 0 10px;"></div>
      <div class="tx-list">${item}${item}</div>
      <div class="skeleton skeleton-line" style="width:70px;margin:14px 0 10px;"></div>
      <div class="tx-list">${item}${item}</div>
    `;
  },

  render() {
    const container = document.getElementById('view-transacciones');
    const cuentas = Storage.get('cuentas');

    if (cuentas.length === 0) {
      container.innerHTML = `<div class="empty-state card"><p>Crea al menos una cuenta antes de registrar transacciones.</p></div>`;
      return;
    }

    // Si la cuenta filtrada se eliminó, el filtro quedaría aplicado sin verse en pantalla.
    if (!cuentas.some(c => String(c.id) === String(this.filtro.cuentaId))) this.filtro.cuentaId = '';

    const todas = Storage.get('transacciones');
    const categoriasDisponibles = [...new Set([...CATEGORIAS_GASTO, ...CATEGORIAS_INGRESO, ...todas.map(t => t.categoria).filter(Boolean)])].sort();

    let transacciones = todas.slice().sort((a, b) => b.fecha.localeCompare(a.fecha) || (Number(b.id) || Infinity) - (Number(a.id) || Infinity));
    if (this.filtro.cuentaId) transacciones = transacciones.filter(t => String(t.cuentaId) === String(this.filtro.cuentaId) || String(t.cuentaDestinoId) === String(this.filtro.cuentaId));
    if (this.filtro.tipo) transacciones = transacciones.filter(t => t.tipo === this.filtro.tipo);
    if (this.filtro.categoria) transacciones = transacciones.filter(t => t.categoria === this.filtro.categoria);

    const icons = {
      ingreso: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
      gasto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 2l1.5 12h9L18 2M3 7h18M9 22h6"/></svg>',
      transferencia: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17 2l4 4-4 4M7 8l-4 4 4 4"/><path d="M3 12h18"/></svg>'
    };

    const hoy = todayISO();
    const ayerDate = new Date();
    ayerDate.setDate(ayerDate.getDate() - 1);
    const ayer = dateToISOLocal(ayerDate);
    const inicioSemana = inicioSemanaISO();

    let rows = '';
    let grupoActual = null;
    transacciones.slice(0, this.limite).forEach(t => {
      const grupo = grupoLabel(t.fecha, hoy, ayer, inicioSemana);
      if (grupo !== grupoActual) {
        grupoActual = grupo;
        rows += `<div class="tx-month-divider">${grupo}</div>`;
      }
      const cuenta = Storage.find('cuentas', t.cuentaId);
      const destino = t.cuentaDestinoId ? Storage.find('cuentas', t.cuentaDestinoId) : null;
      const signo = t.tipo === 'gasto' ? '-' : t.tipo === 'ingreso' ? '+' : '';
      const titulo = t.descripcion || (t.categoria ? capitalizar(t.categoria) : TIPO_MOVIMIENTO_LABELS[t.tipo]);
      // Fecha y categoría primero: en el celular la línea se corta y la cuenta es lo menos urgente.
      const categoriaTag = t.categoria ? ` · <span class="tx-categoria">${escapeHtml(capitalizar(t.categoria))}</span>` : '';
      const sub = `${formatDateCorta(t.fecha)}${categoriaTag} · ${escapeHtml(cuenta ? cuenta.nombre : 'Cuenta eliminada')}${destino ? ` → ${escapeHtml(destino.nombre)}` : ''}`;
      rows += `
        <div class="tx-item">
          <div class="tx-icon ${t.tipo}">${icons[t.tipo]}</div>
          <div class="tx-body">
            <div class="tx-title">${escapeHtml(titulo)}</div>
            <div class="tx-sub">${sub}</div>
          </div>
          <div class="tx-amount ${t.tipo}">${signo}${formatMoney(t.monto, cuenta?.moneda)}</div>
          <button class="btn icon small secondary tx-del" data-edit="${t.id}" aria-label="Editar">${ICON_EDIT}</button>
          <button class="btn icon small danger tx-del" data-del="${t.id}" aria-label="Eliminar">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2m3 0-1 14a2 2 0 01-2 2H7a2 2 0 01-2-2L4 6"/></svg>
          </button>
        </div>`;
    });

    container.innerHTML = `
      <div class="section-header">
        <div class="text-dim">${plural(transacciones.length, 'movimiento', 'movimientos')}</div>
        <button class="btn" id="add-tx">+ Nueva transacción</button>
      </div>
      <div class="filters">
        ${UI.selectHTML('filter-cuenta', [{ value: '', label: 'Todas las cuentas' }, ...cuentas.map(c => ({ value: c.id, label: c.nombre }))], this.filtro.cuentaId, { id: 'filter-cuenta' })}
        ${UI.selectHTML('filter-tipo', [
          { value: '', label: 'Todos los tipos' },
          { value: 'ingreso', label: 'Ingresos' },
          { value: 'gasto', label: 'Gastos' },
          { value: 'transferencia', label: 'Transferencias' }
        ], this.filtro.tipo, { id: 'filter-tipo' })}
        ${UI.selectHTML('filter-categoria', [{ value: '', label: 'Todas las categorías' }, ...categoriasDisponibles.map(c => ({ value: c, label: capitalizar(c) }))], this.filtro.categoria, { id: 'filter-categoria' })}
      </div>
      ${transacciones.length === 0 ? '<div class="empty-state card">No hay transacciones con este filtro.</div>' : `<div class="tx-list">${rows}</div>`}
      ${transacciones.length > this.limite ? `<button class="btn secondary" id="mas-tx" style="width:100%;margin-top:12px;">Mostrar más (quedan ${FMT_ENTERO.format(transacciones.length - this.limite)})</button>` : ''}
    `;
    const masBtn = container.querySelector('#mas-tx');
    if (masBtn) masBtn.onclick = () => { this.limite += 200; this.render(); };

    UI.initSelects(container);
    container.querySelector('#filter-cuenta').onchange = (e) => { this.filtro.cuentaId = e.target.value; this.render(); };
    container.querySelector('#filter-tipo').onchange = (e) => { this.filtro.tipo = e.target.value; this.render(); };
    container.querySelector('#filter-categoria').onchange = (e) => { this.filtro.categoria = e.target.value; this.render(); };
    container.querySelector('#add-tx').onclick = () => this.openForm();
    container.querySelectorAll('[data-edit]').forEach(btn => {
      btn.onclick = () => this.openForm(btn.dataset.edit);
    });
    container.querySelectorAll('[data-del]').forEach(btn => {
      btn.onclick = () => {
        UI.confirmAction('¿Eliminar esta transacción? El saldo de la cuenta se revertirá.', () => {
          this.deleteTx(btn.dataset.del);
        });
      };
    });
  },

  deleteTx(id) {
    const tx = Storage.find('transacciones', id);
    if (!tx) return;
    const cuenta = Storage.find('cuentas', tx.cuentaId);
    const destino = tx.tipo === 'transferencia' ? Storage.find('cuentas', tx.cuentaDestinoId) : null;
    const saldoPrev = cuenta ? cuenta.saldo : null;
    const saldoDestPrev = destino ? destino.saldo : null;
    if (cuenta) {
      if (tx.tipo === 'ingreso') cuenta.saldo -= tx.monto;
      if (tx.tipo === 'gasto') cuenta.saldo += tx.monto;
      if (tx.tipo === 'transferencia') {
        cuenta.saldo += tx.monto;
        if (destino) destino.saldo -= tx.monto;
      }
      Storage.save();
    }
    const rerender = () => {
      this.render();
      if (typeof CuentasView !== 'undefined') CuentasView.render();
      if (typeof DeudasView !== 'undefined') DeudasView.render();
      if (typeof PrestamosView !== 'undefined') PrestamosView.render();
      if (typeof TarjetasView !== 'undefined') TarjetasView.render();
      if (typeof DashboardView !== 'undefined') DashboardView.render();
    };
    Storage.remove('transacciones', id)
      .then(() => {
        UI.toast('Transacción eliminada');
        return Storage.initFromServer().then(rerender);
      })
      .catch(() => {
        if (cuenta) cuenta.saldo = saldoPrev;
        if (destino) destino.saldo = saldoDestPrev;
        rerender();
      });
    this.render();
    if (typeof DashboardView !== 'undefined') DashboardView.render();
  },

  openForm(id, tipoDefault) {
    const tx = id ? Storage.find('transacciones', id) : null;
    const cuentas = Storage.get('cuentas');
    if (!cuentas.length) {
      App.navigate('cuentas');
      UI.toast('Primero crea una cuenta para poder registrar movimientos', 'warn');
      return;
    }
    const cuentaOpts = cuentas.map(c => ({ value: c.id, label: accountLabel(c) }));
    // Al editar un movimiento de una cuenta eliminada se conserva sin cuenta: elegir otra movería su saldo.
    const eliminada = { value: '', label: '— (cuenta eliminada)' };
    const origenOpts = tx && !tx.cuentaId ? [eliminada, ...cuentaOpts] : cuentaOpts;
    const destinoOpts = tx?.tipo === 'transferencia' && !tx.cuentaDestinoId ? [eliminada, ...cuentaOpts] : cuentaOpts;
    const origenInicial = tx ? (tx.cuentaId ?? '') : cuentaOpts[0].value;
    const destinoInicial = tx?.tipo === 'transferencia' ? (tx.cuentaDestinoId ?? '') : cuentaOpts.find(c => String(c.value) !== String(origenInicial))?.value;
    const tipoInicial = tx?.tipo || tipoDefault || 'gasto';
    const opcionesCategoria = (tipo) => {
      const lista = tipo === 'ingreso' ? CATEGORIAS_INGRESO : CATEGORIAS_GASTO;
      // Las que asigna la app (tarjeta, préstamos, miembros...) no están en la lista: sin esto, guardar las cambiaba por la primera.
      const propia = tx?.categoria && tx.tipo === tipo && !lista.includes(tx.categoria) ? [tx.categoria] : [];
      return [...propia, ...lista].map(c => ({ value: c, label: formatCategoria(c) }));
    };
    const categoriasIniciales = opcionesCategoria(tipoInicial);

    UI.openModal(tx ? 'Editar transacción' : 'Nueva transacción', `
      <form id="tx-form">
        <div class="form-row">
          <label>Tipo</label>
          ${UI.selectHTML('tipo', [
            { value: 'gasto', label: 'Gasto' },
            { value: 'ingreso', label: 'Ingreso' },
            { value: 'transferencia', label: 'Transferencia entre cuentas' }
          ], tipoInicial, { id: 'tx-tipo' })}
        </div>
        <div class="form-row">
          <label id="cuenta-label">Cuenta</label>
          ${UI.selectHTML('cuentaId', origenOpts, origenInicial, { id: 'tx-cuenta' })}
        </div>
        <div class="form-row" id="cuenta-destino-row" style="display:${tipoInicial === 'transferencia' ? '' : 'none'};">
          <label>Cuenta destino</label>
          ${UI.selectHTML('cuentaDestinoId', destinoOpts, destinoInicial, { id: 'tx-cuenta-destino' })}
        </div>
        <div class="form-row">
          <label>Monto</label>
          ${UI.moneyInputHTML('monto', tx?.monto ?? '', { required: true })}
        </div>
        <div class="form-row" id="categoria-wrap" style="display:${tipoInicial === 'transferencia' ? 'none' : ''};">
          <label>Categoría</label>
          ${UI.selectHTML('categoria', categoriasIniciales, tx?.categoria || categoriasIniciales[0]?.value, { id: 'tx-categoria' })}
        </div>
        <div class="form-row">
          <label>Descripción</label>
          <input type="text" name="descripcion" placeholder="Opcional" value="${escapeHtml(tx?.descripcion || '')}">
        </div>
        <div class="form-row">
          <label>Fecha</label>
          <input type="date" name="fecha" value="${tx?.fecha || todayISO()}">
        </div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="cancel-btn">Cancelar</button>
          <button type="submit" class="btn">Guardar</button>
        </div>
      </form>
    `, {
      onMount: (root) => {
        UI.initSelects(root);
        UI.initMoneyInputs(root);
        const tipoSelect = root.querySelector('#tx-tipo');
        const destinoRow = root.querySelector('#cuenta-destino-row');
        const categoriaWrap = root.querySelector('#categoria-wrap');
        const categoriaSelectWrap = categoriaWrap.querySelector('.custom-select');

        function updateCategorias() {
          const tipo = tipoSelect.value;
          if (tipo === 'transferencia') { categoriaWrap.style.display = 'none'; return; }
          categoriaWrap.style.display = '';
          const opciones = opcionesCategoria(tipo);
          UI.setSelectOptions(categoriaSelectWrap, opciones, opciones[0]?.value);
        }
        function updateDestino() {
          destinoRow.style.display = tipoSelect.value === 'transferencia' ? '' : 'none';
        }
        tipoSelect.addEventListener('change', () => { updateCategorias(); updateDestino(); });

        root.querySelector('#cancel-btn').onclick = () => UI.closeModal();
        root.querySelector('#tx-form').onsubmit = (e) => {
          e.preventDefault();
          if (!UI.guardSubmit(e)) return;
          const fd = new FormData(e.target);
          const tipo = fd.get('tipo');
          const cuentaId = fd.get('cuentaId');
          const monto = parseFloat(fd.get('monto'));
          const cuenta = Storage.find('cuentas', cuentaId);
          const destinoId = fd.get('cuentaDestinoId');

          if (tipo === 'transferencia' && destinoId === cuentaId) {
            UI.formError(e.target, 'La cuenta destino debe ser distinta de la de origen');
            return;
          }

          if (tx) {
            // Revertir el efecto anterior sobre los saldos en caché (optimista)
            const oldCuenta = Storage.find('cuentas', tx.cuentaId);
            if (oldCuenta) {
              if (tx.tipo === 'ingreso') oldCuenta.saldo -= tx.monto;
              else if (tx.tipo === 'gasto') oldCuenta.saldo += tx.monto;
              else if (tx.tipo === 'transferencia') {
                oldCuenta.saldo += tx.monto;
                const oldDestino = Storage.find('cuentas', tx.cuentaDestinoId);
                if (oldDestino) oldDestino.saldo -= tx.monto;
              }
            }
          }

          const destino = tipo === 'transferencia' ? Storage.find('cuentas', destinoId) : null;
          const mover = (signo) => {
            if (cuenta) cuenta.saldo += signo * (tipo === 'ingreso' ? monto : -monto);
            if (destino) destino.saldo += signo * monto;
          };
          mover(1);

          // Si el servidor rechaza el guardado, revierte el efecto optimista sobre
          // los saldos para que la UI no quede mostrando un cambio que no se guardó.
          const revertirSaldos = () => {
            mover(-1);
            if (tx) {
              const oldCuenta = Storage.find('cuentas', tx.cuentaId);
              if (oldCuenta) {
                if (tx.tipo === 'ingreso') oldCuenta.saldo += tx.monto;
                else if (tx.tipo === 'gasto') oldCuenta.saldo -= tx.monto;
                else if (tx.tipo === 'transferencia') {
                  oldCuenta.saldo -= tx.monto;
                  const oldDestino = Storage.find('cuentas', tx.cuentaDestinoId);
                  if (oldDestino) oldDestino.saldo += tx.monto;
                }
              }
            }
            TransaccionesView.render();
            CuentasView.render();
            if (typeof DashboardView !== 'undefined') DashboardView.render();
          };

          const data = {
            cuentaId: cuentaId || null,
            cuentaDestinoId: tipo === 'transferencia' ? (destinoId || null) : null,
            tipo,
            monto,
            categoria: tipo === 'transferencia' ? null : fd.get('categoria'),
            descripcion: fd.get('descripcion').trim(),
            fecha: fd.get('fecha') || todayISO()
          };

          if (tx) Storage.update('transacciones', tx.id, data, revertirSaldos, () => {
            // La transacción puede estar enlazada a un pago de deuda/miembro/préstamo.
            Storage.initFromServer().then(() => App.renderCurrentView());
          });
          else Storage.insert('transacciones', data, revertirSaldos);

          UI.closeModal();
          TransaccionesView.render();
          CuentasView.render();
          if (typeof DashboardView !== 'undefined') DashboardView.render();
          UI.toast(tx ? 'Transacción actualizada' : 'Transacción registrada');
        };
      }
    });
  }
};
