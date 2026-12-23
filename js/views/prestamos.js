const PrestamosView = {
  filtro: 'todos',

  renderSkeleton() {
    const container = document.getElementById('view-prestamos');
    const card = `
      <div class="card">
        <div class="section-header" style="margin-bottom:10px;">
          <div class="skeleton skeleton-line" style="width:150px;"></div>
          <div style="display:flex;gap:6px;">
            <div class="skeleton" style="width:60px;height:28px;border-radius:8px;"></div>
            <div class="skeleton" style="width:28px;height:28px;border-radius:8px;"></div>
            <div class="skeleton" style="width:28px;height:28px;border-radius:8px;"></div>
          </div>
        </div>
        <div class="skeleton" style="height:7px;border-radius:99px;margin-bottom:8px;"></div>
        <div class="skeleton skeleton-line" style="width:70%;margin-bottom:6px;"></div>
        <div class="skeleton skeleton-line" style="width:55%;margin-bottom:6px;"></div>
        <div class="skeleton skeleton-line" style="width:45%;"></div>
      </div>`;
    container.innerHTML = `
      <div class="section-header">
        <div class="skeleton skeleton-line" style="width:110px;"></div>
        <div class="skeleton" style="width:150px;height:40px;border-radius:10px;"></div>
      </div>
      <div class="filters"><div class="skeleton" style="width:150px;height:40px;border-radius:10px;"></div></div>
      <div class="grid cols-1">${card}${card}</div>
    `;
  },

  render() {
    const container = document.getElementById('view-prestamos');
    let prestamos = Storage.get('prestamos').slice().sort((a, b) => (a.completado - b.completado) || b.fecha.localeCompare(a.fecha));
    if (this.filtro === 'dado') prestamos = prestamos.filter(p => p.tipo === 'dado');
    if (this.filtro === 'recibido') prestamos = prestamos.filter(p => p.tipo === 'recibido');
    if (this.filtro === 'pendientes') prestamos = prestamos.filter(p => !p.completado);

    const cardHtml = (p) => {
      const pendiente = Math.max(0, p.monto - p.montoPagado);
      const pct = p.monto > 0 ? Math.min(100, Math.round((p.montoPagado / p.monto) * 100)) : 0;
      const esDado = p.tipo === 'dado';
      const atraso = p.fechaLimite && !p.completado ? -daysUntil(p.fechaLimite) : 0;
      return `
        <div class="card">
          <div class="section-header" style="margin-bottom:6px;">
            <div>
              <span class="pill ${esDado ? 'warn' : 'cop'}">${esDado ? 'Prestado a' : 'Recibido de'}</span>
              <strong style="margin-left:6px;">${escapeHtml(p.contraparte)}</strong>
            </div>
            <div style="display:flex;gap:6px;">
              ${!p.completado && !String(p.id).startsWith('tmp_') ? `<button class="btn small secondary" data-pago="${p.id}">+ Pago</button>` : ''}
              ${!String(p.id).startsWith('tmp_') ? `<button class="btn icon small secondary" data-edit="${p.id}">${ICON_EDIT}</button>` : ''}
              ${!String(p.id).startsWith('tmp_') ? `<button class="btn icon small danger" data-del="${p.id}">${ICON_TRASH}</button>` : ''}
            </div>
          </div>
          <div class="progress-bar"><div style="width:${pct}%;"></div></div>
          <div class="stat-sub">Pagado: ${formatMoney(p.montoPagado, p.moneda)} / ${formatMoney(p.monto, p.moneda)}</div>
          <div class="stat-sub">Pendiente: <strong>${formatMoney(pendiente, p.moneda)}</strong></div>
          ${p.fechaLimite ? `<div class="stat-sub">${atraso > 0 ? `<span class="pill neg">Venció hace ${plural(atraso, 'día', 'días')}</span>` : 'Vence:'} ${formatDate(p.fechaLimite)}</div>` : ''}
          ${p.notas ? `<div class="stat-sub stat-sub--desc">${escapeHtml(p.notas)}</div>` : ''}
          ${p.completado ? `<div class="pill pos" style="margin-top:8px;">${ICON_CHECK} Pagado por completo</div>` : ''}
        </div>`;
    };

    container.innerHTML = `
      <div class="section-header">
        <div class="text-dim">${plural(prestamos.length, 'préstamo', 'préstamos')}</div>
        <button class="btn" id="add-prestamo">+ Nuevo préstamo</button>
      </div>
      <div class="filters">
        ${UI.selectHTML('filter-prestamo', [
          { value: 'todos', label: 'Todos' },
          { value: 'dado', label: 'Que yo presté' },
          { value: 'recibido', label: 'Que me prestaron' },
          { value: 'pendientes', label: 'Solo pendientes' }
        ], this.filtro, { id: 'filter-prestamo' })}
      </div>
      <div class="grid cols-1">${prestamos.map(cardHtml).join('') || '<div class="empty-state card">No hay préstamos con este filtro.</div>'}</div>
    `;

    UI.initSelects(container);
    container.querySelector('#filter-prestamo').onchange = (e) => { this.filtro = e.target.value; this.render(); };
    container.querySelector('#add-prestamo').onclick = () => this.openForm();
    container.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => this.openForm(b.dataset.edit));
    container.querySelectorAll('[data-pago]').forEach(b => b.onclick = () => this.openPago(b.dataset.pago));
    container.querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
      UI.confirmAction('¿Eliminar este préstamo? Se revertirá el saldo pendiente a la cuenta original.', () => {
        this.eliminar(b.dataset.del);
      });
    });
  },

  eliminar(id) {
    const p = Storage.remove('prestamos', id);
    this.render();
    return p.then(() => {
      UI.toast('Préstamo eliminado');
      return Storage.initFromServer();
    }).then(() => {
      this.render();
      CuentasView.render();
      TransaccionesView.render();
      if (typeof DashboardView !== 'undefined') DashboardView.render();
    }).catch(() => this.render());
  },

  openForm(id) {
    const prestamo = id ? Storage.find('prestamos', id) : null;
    const tienePagos = !!(prestamo && (prestamo.pagos || []).length);
    const cuentas = Storage.get('cuentas');
    const cuentaOpts = cuentas.map(c => ({ value: c.id, label: accountLabel(c) }));

    UI.openModal(prestamo ? 'Editar préstamo' : 'Nuevo préstamo', `
      <form id="prestamo-form">
        <div class="form-row">
          <label>Tipo</label>
          ${UI.selectHTML('tipo', [
            { value: 'dado', label: 'Yo presté dinero' },
            { value: 'recibido', label: 'Me prestaron dinero' }
          ], prestamo?.tipo || 'dado')}
          ${tienePagos ? '<small class="text-dim">No se puede cambiar el tipo: el préstamo tiene abonos.</small>' : ''}
        </div>
        <div class="form-row">
          <label>Contraparte (nombre)</label>
          <input type="text" name="contraparte" required value="${escapeHtml(prestamo?.contraparte || '')}" placeholder="Ej: Juan, Banco X">
        </div>
        <div class="form-row">
          <label>Moneda</label>
          ${UI.selectHTML('moneda', [{ value: 'COP', label: 'COP' }, { value: 'USD', label: 'USD' }], prestamo?.moneda || 'COP')}
        </div>
        <div class="form-row">
          <label>Monto total</label>
          ${UI.moneyInputHTML('monto', prestamo?.monto ?? '', { required: true })}
        </div>
        ${!prestamo ? `
        <div class="form-row">
          <label>Monto ya pagado</label>
          ${UI.moneyInputHTML('montoPagado', 0)}
        </div>` : `
        <p class="text-dim">Pagado: ${formatMoney(prestamo.montoPagado || 0, prestamo.moneda)}</p>`}
        ${!prestamo ? `
        <div class="form-row checkbox-row">
          <input type="checkbox" name="soloRegistro" id="pf-solo-registro">
          <label for="pf-solo-registro" style="margin:0;">Ya está reflejado en mi saldo (no crear transacción)</label>
        </div>
        <div class="form-row" id="pf-cuenta-row">
          <label id="pf-cuenta-label">¿De qué cuenta salió?</label>
          ${UI.selectHTML('cuentaId', cuentaOpts, cuentaOpts[0]?.value, { id: 'pf-cuenta' })}
        </div>
        ` : ''}
        <div class="form-row inline">
          <div>
            <label>Fecha</label>
            <input type="date" name="fecha" value="${prestamo?.fecha || todayISO()}">
          </div>
          <div>
            <label>Fecha límite (opcional)</label>
            <input type="date" name="fechaLimite" value="${prestamo?.fechaLimite || ''}">
          </div>
        </div>
        <div class="form-row">
          <label>Notas</label>
          <textarea name="notas" rows="2">${escapeHtml(prestamo?.notas || '')}</textarea>
        </div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="cancel-btn">Cancelar</button>
          <button type="submit" class="btn">${prestamo ? 'Guardar' : 'Crear'}</button>
        </div>
      </form>
    `, {
      onMount: (root) => {
        if (tienePagos) root.querySelector('[name="tipo"]').disabled = true;
        UI.initSelects(root);
        UI.initMoneyInputs(root);

        if (!prestamo) {
          const soloRegistroChk = root.querySelector('#pf-solo-registro');
          const cuentaRow = root.querySelector('#pf-cuenta-row');
          const cuentaLabel = root.querySelector('#pf-cuenta-label');
          const tipoSelect = root.querySelector('[name="tipo"]');

          const updateCuentaLabel = () => {
            const tipo = tipoSelect?.value || 'dado';
            cuentaLabel.textContent = tipo === 'dado' ? '¿De qué cuenta salió?' : '¿A qué cuenta ingresó?';
          };
          updateCuentaLabel();
          if (tipoSelect) tipoSelect.addEventListener('change', updateCuentaLabel);

          soloRegistroChk.addEventListener('change', () => {
            cuentaRow.style.display = soloRegistroChk.checked ? 'none' : '';
          });
          UI.fijarSoloRegistro(soloRegistroChk, cuentaRow);
        }

        root.querySelector('#cancel-btn').onclick = () => UI.closeModal();
        root.querySelector('#prestamo-form').onsubmit = (e) => {
          e.preventDefault();
          if (!UI.guardSubmit(e)) return;
          const fd = new FormData(e.target);
          const tipo = tienePagos ? prestamo.tipo : (fd.get('tipo') || prestamo?.tipo);
          const monto = parseFloat(fd.get('monto'));
          const montoPagado = prestamo ? (prestamo.montoPagado || 0) : (parseFloat(fd.get('montoPagado')) || 0);
          const soloRegistro = !prestamo && root.querySelector('#pf-solo-registro').checked;
          const cuentaId = (!prestamo && !soloRegistro) ? fd.get('cuentaId') : null;
          const cuenta = cuentaId ? Storage.find('cuentas', cuentaId) : null;

          const data = {
            tipo,
            contraparte: fd.get('contraparte').trim(),
            monto,
            moneda: fd.get('moneda'),
            montoPagado,
            fecha: fd.get('fecha') || todayISO(),
            fechaLimite: fd.get('fechaLimite') || null,
            notas: fd.get('notas').trim(),
            completado: montoPagado >= monto,
            pagos: prestamo?.pagos || [],
            cuentaId: cuentaId || undefined,
            soloRegistro: soloRegistro || undefined
          };

          // Lo ya abonado también pasó por la cuenta (el servidor lo registra como un abono).
          const efecto = (tipo === 'dado' ? -1 : 1) * (monto - montoPagado);
          if (!prestamo && cuenta) cuenta.saldo += efecto;

          const revertirSaldo = () => {
            if (!prestamo && cuenta) {
              cuenta.saldo -= efecto;
              CuentasView.render();
            }
          };

          if (prestamo) {
            Storage.update('prestamos', prestamo.id, data, () => {}, (updated) => {
              Storage.initFromServer().then(() => {
                PrestamosView.render();
                CuentasView.render();
                TransaccionesView.render();
                if (typeof DashboardView !== 'undefined') DashboardView.render();
              });
            });
          } else {
            Storage.insert('prestamos', data, revertirSaldo, () => {
              PrestamosView.render();
              if (!soloRegistro) {
                Storage.initFromServer().then(() => {
                  PrestamosView.render();
                  TransaccionesView.render();
                  if (typeof DashboardView !== 'undefined') DashboardView.render();
                });
              }
            });
          }
          UI.closeModal();
          PrestamosView.render();
          CuentasView.render();
          UI.toast(prestamo ? 'Préstamo actualizado' : 'Préstamo creado');
        };
      }
    });
  },

  openPago(id) {
    const prestamo = Storage.find('prestamos', id);
    const pendiente = Math.max(0, prestamo.monto - prestamo.montoPagado);
    const cuentas = Storage.get('cuentas');
    const cuentaOpts = cuentas.map(c => ({ value: c.id, label: accountLabel(c) }));
    const esDado = prestamo.tipo === 'dado';

    UI.openModal('Registrar pago', `
      <form id="pago-form">
        <p class="text-dim mt-0">${escapeHtml(prestamo.contraparte)} — pendiente: ${formatMoney(pendiente, prestamo.moneda)}</p>
        <div class="form-row">
          <label>Monto del pago</label>
          ${UI.moneyInputHTML('monto', '', { required: true })}
        </div>
        <div class="form-row checkbox-row">
          <input type="checkbox" name="soloRegistro" id="pp-solo-registro">
          <label for="pp-solo-registro" style="margin:0;">Ya está reflejado en mi saldo (no crear transacción)</label>
        </div>
        <div class="form-row" id="pp-cuenta-row">
          <label>${esDado ? '¿A qué cuenta ingresa?' : '¿De qué cuenta sale?'}</label>
          ${UI.selectHTML('cuentaId', cuentaOpts, cuentaOpts[0]?.value, { id: 'pp-cuenta' })}
        </div>
        <div class="form-row">
          <label>Fecha</label>
          <input type="date" name="fecha" value="${todayISO()}">
        </div>
        <div class="modal-actions">
          <button type="button" class="btn secondary" id="cancel-btn">Cancelar</button>
          <button type="submit" class="btn">Registrar</button>
        </div>
      </form>
    `, {
      onMount: (root) => {
        UI.initSelects(root);
        UI.initMoneyInputs(root);

        const soloRegistroChk = root.querySelector('#pp-solo-registro');
        const cuentaRow = root.querySelector('#pp-cuenta-row');
        soloRegistroChk.addEventListener('change', () => {
          cuentaRow.style.display = soloRegistroChk.checked ? 'none' : '';
        });
        UI.fijarSoloRegistro(soloRegistroChk, cuentaRow);

        root.querySelector('#cancel-btn').onclick = () => UI.closeModal();
        root.querySelector('#pago-form').onsubmit = (e) => {
          e.preventDefault();
          if (!UI.guardSubmit(e)) return;
          const fd = new FormData(e.target);
          const monto = parseFloat(fd.get('monto'));
          const soloRegistro = soloRegistroChk.checked;
          const cuentaId = soloRegistro ? null : fd.get('cuentaId');
          const fecha = fd.get('fecha') || todayISO();
          const cuenta = soloRegistro ? null : Storage.find('cuentas', cuentaId);

          const prevPagado = prestamo.montoPagado;
          const prevCompletado = prestamo.completado;
          const prevPagos = prestamo.pagos;
          const nuevoPagado = prestamo.montoPagado + monto;
          prestamo.montoPagado = nuevoPagado;
          prestamo.completado = nuevoPagado >= prestamo.monto;
          prestamo.pagos = [...(prestamo.pagos || []), { monto, fecha }];
          if (cuenta) cuenta.saldo += esDado ? monto : -monto;

          const pagoP = Storage.pagoPrestamo(prestamo.id, { monto, cuentaId, fecha, soloRegistro }).then(() => {
            if (!soloRegistro) {
              Storage.initFromServer().then(() => {
                TransaccionesView.render();
                if (typeof DashboardView !== 'undefined') DashboardView.render();
              });
            }
            return true;
          }).catch(err => {
            prestamo.montoPagado = prevPagado;
            prestamo.completado = prevCompletado;
            prestamo.pagos = prevPagos;
            if (cuenta) cuenta.saldo -= esDado ? monto : -monto;
            PrestamosView.render();
            CuentasView.render();
            UI.toast('No se pudo guardar el pago: ' + err.message, 'danger');
            return false;
          });

          UI.closeModal();
          PrestamosView.render();
          CuentasView.render();
          if (nuevoPagado >= prestamo.monto) {
            UI.toast('Préstamo saldado por completo');
            setTimeout(() => {
              UI.confirmAction('Este préstamo ya está saldado. ¿Deseas eliminarlo del historial?', () => {
                pagoP.then(ok => { if (ok) PrestamosView.eliminar(prestamo.id); });
              });
            }, 400);
          } else {
            UI.toast('Pago registrado');
          }
        };
      }
    });
  }
};
