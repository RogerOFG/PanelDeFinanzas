const CuentasView = {
  icono(c) {
    const color = ACCOUNT_TIPO_COLOR[c.tipo] || 'var(--accent)';
    return `<div class="account-mini-icon" style="background:color-mix(in srgb, ${color} 15%, transparent);color:${color};">${ICON_ACCOUNT_TIPO[c.tipo] || ICON_ACCOUNT_TIPO.banco}</div>`;
  },

  etiquetas(c) {
    return `<span class="pill ${c.moneda === 'USD' ? 'usd' : 'cop'}">${c.moneda}</span> <span class="pill tipo">${TIPO_CUENTA_LABELS[c.tipo] || escapeHtml(c.tipo)}</span>`;
  },

  lista(el) {
    const cuentas = Storage.get('cuentas');
    if (!cuentas.length) {
      el.innerHTML = `
        <div class="empty-state card">
          <p>Aún no tienes cuentas registradas.</p>
          <button class="btn" data-nueva>+ Crear primera cuenta</button>
        </div>`;
    } else {
      el.innerHTML = `
        <div class="section-header">
          <div class="text-dim">${plural(cuentas.length, 'cuenta registrada', 'cuentas registradas')}</div>
          <button class="btn" data-nueva>+ Nueva cuenta</button>
        </div>
        <div class="grid cols-1">${cuentas.map(c => `
          <a class="account-card" href="#/cuentas/${c.id}">
            <div class="account-card-top">
              ${this.icono(c)}
              <div class="account-card-nombre">${escapeHtml(c.nombre)}</div>
              <span class="fila-chevron">${ICON_CHEVRON}</span>
            </div>
            <div class="balance">${contador(c.saldo, c.moneda)}</div>
            <div>${this.etiquetas(c)}</div>
            ${c.titular ? `<div class="stat-sub">Titular: ${escapeHtml(c.titular)}</div>` : ''}
          </a>`).join('')}</div>`;
    }
    el.querySelector('[data-nueva]').onclick = () => this.openForm();
  },

  detalle(el, id) {
    const c = Storage.find('cuentas', id);
    if (!c) return false;
    const suyos = TransaccionesView.recientes().filter(t => TransaccionesView.esDeCuenta(t, c.id));

    el.innerHTML = `
      <div class="detail-header-card">
        <div style="flex:1;min-width:0;">
          <div class="detail-header-name">${escapeHtml(c.nombre)}</div>
          <div class="detail-header-price">${contador(c.saldo, c.moneda)}</div>
          <div>${this.etiquetas(c)}</div>
          ${c.titular ? `<div class="stat-sub">Titular: ${escapeHtml(c.titular)}</div>` : ''}
        </div>
        <button class="icon-btn" data-editar aria-label="Editar cuenta">${ICON_EDIT}</button>
      </div>

      <div class="quick-actions seccion">
        <button class="quick-action send" data-nuevo="gasto">${ICON_TIPO.gasto}Gasto</button>
        <button class="quick-action add" data-nuevo="ingreso">${ICON_TIPO.ingreso}Ingreso</button>
        <button class="quick-action" data-nuevo="transferencia">${ICON_TIPO.transferencia}Transferir</button>
      </div>

      ${UI.notas(c.notas)}

      <div class="section-header">
        <span class="section-title">Movimientos de esta cuenta</span>
        ${suyos.length > 15 ? `<button class="link-btn" data-todos>Ver los ${FMT_ENTERO.format(suyos.length)}</button>` : ''}
      </div>
      <div class="tx-list seccion">${suyos.slice(0, 15).map(t => UI.filaTx(t, c.id)).join('') || '<div class="empty-state">Sin movimientos aún.</div>'}</div>

      <button class="btn secondary ancho" data-borrar>${ICON_TRASH} Eliminar cuenta</button>
    `;

    el.querySelector('[data-editar]').onclick = () => this.openForm(c.id);
    el.querySelectorAll('[data-nuevo]').forEach(b => { b.onclick = () => TransaccionesView.openForm(null, { tipo: b.dataset.nuevo, cuentaId: c.id }); });
    const todos = el.querySelector('[data-todos]');
    if (todos) todos.onclick = () => { TransaccionesView.filtro = { cuentaId: String(c.id), tipo: '', categoria: '' }; App.ir('/transacciones'); };
    el.querySelector('[data-borrar]').onclick = () => UI.confirmAction(
      `¿Eliminar "${c.nombre}"? Su saldo de ${formatMoney(c.saldo, c.moneda)} deja de contar en tu patrimonio.${suyos.length ? ' Sus movimientos se conservan, marcados como "Cuenta eliminada".' : ''}`,
      async () => {
        await Storage.enviar('DELETE', `/cuentas/${c.id}`);
        return { aviso: 'Cuenta eliminada', volver: true };
      });
  },

  openForm(id) {
    const cuenta = id ? Storage.find('cuentas', id) : null;
    // Con movimientos, cambiar de moneda convertiría pesos en dólares sin cambiar la cifra.
    const usada = !!cuenta && Storage.get('transacciones').some(t => TransaccionesView.esDeCuenta(t, cuenta.id));
    UI.formulario(cuenta ? 'Editar cuenta' : 'Nueva cuenta', `
      <div class="form-row">
        <label>Nombre</label>
        <input type="text" name="nombre" required value="${escapeHtml(cuenta?.nombre || '')}" placeholder="Ej: Nequi, Ahorros Bancolombia, Hapi">
      </div>
      <div class="form-row inline">
        <div>
          <label>Tipo de cuenta</label>
          ${UI.selectHTML('tipo', Object.entries(TIPO_CUENTA_LABELS).map(([value, label]) => ({ value, label })), cuenta?.tipo || 'efectivo')}
        </div>
        <div>
          <label>Moneda</label>
          ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP (Pesos)' }, { value: 'USD', label: 'USD (Dólares)' }], cuenta?.moneda || 'COP', { bloqueado: usada })}
        </div>
      </div>
      ${usada ? '<p class="nota">La moneda no se puede cambiar porque la cuenta ya tiene movimientos.</p>' : ''}
      <div class="form-row">
        <label>Saldo actual</label>
        ${UI.moneyInputHTML('saldo', cuenta?.saldo ?? 0, { moneda: cuenta?.moneda })}
      </div>
      <div class="form-row">
        <label>Titular (si no es a tu nombre)</label>
        <input type="text" name="titular" value="${escapeHtml(cuenta?.titular || '')}" placeholder="Ej: Mamá">
      </div>
      <div class="form-row">
        <label>Notas</label>
        <textarea name="notas" rows="2">${escapeHtml(cuenta?.notas || '')}</textarea>
      </div>
    `, {
      boton: cuenta ? 'Guardar' : 'Crear',
      guardar: async (fd) => {
        const saldo = parseFloat(fd.get('saldo')) || 0;
        const data = {
          nombre: fd.get('nombre').trim(),
          tipo: fd.get('tipo'),
          moneda: fd.get('moneda'),
          saldo,
          titular: fd.get('titular').trim(),
          notas: fd.get('notas').trim()
        };
        if (cuenta) {
          // Solo si lo cambió: el saldo pudo moverse mientras tenía el formulario abierto.
          await Storage.enviar('PUT', `/cuentas/${cuenta.id}`, { ...data, saldoEditado: saldo !== Number(cuenta.saldo) });
          return { aviso: 'Cuenta actualizada' };
        }
        const creada = await Storage.enviar('POST', '/cuentas', data);
        return { aviso: 'Cuenta creada', ir: `/cuentas/${creada.id}` };
      }
    });
  }
};
