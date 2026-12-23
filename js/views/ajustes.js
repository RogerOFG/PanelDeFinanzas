const AjustesView = {
  pagina(el) {
    const config = Storage.get('config');
    const permiso = 'Notification' in window ? Notification.permission : null;

    el.innerHTML = `
      <div class="grid cols-1">
        <div class="card">
          <p class="card-title">Tasa de cambio USD → COP</p>
          <div class="form-row checkbox-row">
            <input type="checkbox" id="chk-auto" ${config.tasaCambioAuto ? 'checked' : ''}>
            <label for="chk-auto" style="margin:0;">Actualizar automáticamente en línea</label>
          </div>
          <div class="form-row">
            <label for="tasa-cambio">1 USD equivale a (COP)</label>
            <input type="number" id="tasa-cambio" value="${config.tasaCambio}" step="1" min="1" ${config.tasaCambioAuto ? 'disabled' : ''}>
          </div>
          <p class="nota">
            ${!config.tasaCambioAuto ? 'Modo manual: ingresa tú la tasa.'
              : config.tasaCambioActualizada ? `Última actualización automática: ${new Date(config.tasaCambioActualizada).toLocaleString('es-CO')}`
              : 'Aún no se ha sincronizado. Se hará al conectar a internet.'}
          </p>
          <div style="display:flex;gap:10px;flex-wrap:wrap;">
            <button class="btn secondary" id="refresh-tasa">Actualizar ahora</button>
            <button class="btn" id="save-tasa" ${config.tasaCambioAuto ? 'disabled' : ''}>Guardar tasa manual</button>
          </div>
        </div>
        <div class="card">
          <p class="card-title">Avisos de pagos</p>
          <p class="nota">${{
            granted: 'Activados en este dispositivo. Al abrir la app te avisa de los pagos próximos y atrasados, una vez al día.',
            denied: 'Bloqueados en este dispositivo. Actívalos desde los permisos del sitio en tu navegador.',
            default: 'Recibe un aviso del sistema con los pagos próximos y atrasados cuando abras la app.'
          }[permiso] || 'Este navegador no admite notificaciones.'}</p>
          ${permiso === 'default' ? '<button class="btn secondary" id="activar-avisos">Activar avisos</button>' : ''}
        </div>
        <div class="card">
          <p class="card-title">Datos</p>
          <p class="nota">Tus datos viven en una base de datos en la nube (no en este navegador), así que puedes entrar desde cualquier dispositivo con tu cuenta de Google.</p>
          <button class="btn secondary" id="export-btn">Descargar copia (JSON)</button>
        </div>
      </div>
    `;

    const avisos = el.querySelector('#activar-avisos');
    if (avisos) avisos.onclick = () => NotificacionesView.activar().then(() => App.redibujar());

    el.querySelector('#save-tasa').onclick = () => {
      const tasa = parseFloat(el.querySelector('#tasa-cambio').value);
      if (!(tasa > 0)) { UI.toast('Escribe una tasa mayor a 0', 'danger'); return; }
      Storage.setConfig({ tasaCambio: tasa });
      UI.toast('Tasa de cambio actualizada');
    };

    el.querySelector('#chk-auto').onchange = (e) => {
      Storage.setConfig({ tasaCambioAuto: e.target.checked });
      if (e.target.checked) ExchangeRate.refreshIfNeeded(true);
      App.redibujar();
    };

    el.querySelector('#refresh-tasa').onclick = async (e) => {
      e.target.disabled = true;
      e.target.textContent = 'Actualizando…';
      const rate = await ExchangeRate.refreshIfNeeded(true);
      if (rate) UI.toast(`Tasa actualizada: 1 USD = ${formatMoney(rate, 'COP')}`);
      App.redibujar();
    };

    el.querySelector('#export-btn').onclick = () => {
      const url = URL.createObjectURL(new Blob([Storage.exportJSON()], { type: 'application/json' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `finbot-backup-${todayISO()}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      UI.toast('Respaldo descargado');
    };
  }
};
