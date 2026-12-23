// Datos de ejemplo para `npm run local`. Son inventados y sus fechas se cuentan desde hoy, para que
// siempre haya algo vencido, algo por vencer y algo ya pagado. Se crean por la API, como lo haría la app.
const { hoyBogota } = require('../util');
const { mesDe, diaEnMes } = require('../extracto');

module.exports = async function sembrar(api, token, bd) {
  const crear = async (ruta, cuerpo) => {
    const r = await fetch(api + ruta, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(cuerpo)
    });
    const datos = await r.json();
    if (!r.ok) throw new Error(`Datos de ejemplo, ${ruta}: ${datos.error}`);
    return datos;
  };

  const hoy = hoyBogota();
  const enDias = (n) => new Date(Date.parse(hoy) + n * 86400000).toISOString().slice(0, 10);
  const numeroDeDia = (fecha) => Number(fecha.slice(8));
  // Las veces que ha llegado ese día del mes desde `desde` hasta hoy
  const vencimientos = (dia, desde) => {
    const fechas = [];
    for (let mes = mesDe(desde); mes <= mesDe(hoy); mes++) fechas.push(diaEnMes(mes, dia));
    return fechas.filter(f => f >= desde && f <= hoy);
  };

  // Cuentas
  const cuenta = (nombre, tipo, saldo, mas) => crear('/cuentas', { nombre, tipo, moneda: 'COP', saldo, ...mas }).then(c => c.id);
  const banco = await cuenta('Banco', 'banco', 1500000);
  const billetera = await cuenta('Billetera digital', 'banco', 450000);
  const efectivo = await cuenta('Efectivo', 'efectivo', 380000);
  const dolares = await cuenta('Ahorro en dólares', 'inversion', 250, { moneda: 'USD' });
  await cuenta('Guardado con mi tía', 'terceros', 800000, { titular: 'Tía' });

  // Movimientos de este mes y los dos anteriores: [día, tipo, cuenta, monto, categoría, descripción]
  const movimientos = [
    [1, 'ingreso', banco, 2800000, 'salario', 'Nómina'],
    [2, 'gasto', banco, 1100000, 'hogar', 'Arriendo'],
    [4, 'gasto', billetera, 186400, 'comida', 'Mercado'],
    [7, 'gasto', efectivo, 14500, 'transporte', 'Taxi'],
    [11, 'gasto', billetera, 38000, 'entretenimiento', 'Cine'],
    [13, 'ingreso', billetera, 350000, 'freelance', 'Trabajo extra'],
    [16, 'gasto', efectivo, 42300, 'salud', 'Farmacia'],
    [20, 'gasto', banco, 69900, 'ropa', 'Camiseta'],
    [25, 'gasto', efectivo, 27000, 'comida', 'Almuerzo']
  ];
  for (let k = 2; k >= 0; k--) {
    for (const [dia, tipo, cuentaId, monto, categoria, descripcion] of movimientos) {
      const fecha = diaEnMes(mesDe(hoy) - k, dia);
      if (fecha <= hoy) await crear('/transacciones', { tipo, cuentaId, monto, categoria, descripcion, fecha });
    }
  }
  await crear('/transacciones', { tipo: 'transferencia', cuentaId: banco, cuentaDestinoId: billetera, monto: 200000, descripcion: 'Para gastos', fecha: enDias(-18) });
  await crear('/transacciones', { tipo: 'transferencia', cuentaId: banco, cuentaDestinoId: dolares, monto: 400000, montoDestino: 102.5, descripcion: 'Ahorro del mes', fecha: enDias(-9) });

  // Suscripciones y deudas. `desde` es cuándo se registró: antes de esa fecha no se debe nada.
  const deuda = async (datos, desde) => {
    const { id } = await crear('/deudas', { moneda: 'COP', recordatorioDias: 3, ...datos });
    await bd.query(`UPDATE deudas SET creado_en=$1 WHERE id=$2;`, [desde, id]);
    return { id, fechas: vencimientos(datos.diaPago, desde) };
  };
  const pagar = async ({ id }, fechas, monto, cuentaId = banco) => {
    for (const fecha of fechas) await crear(`/deudas/${id}/pago`, { monto, cuentaId, fecha });
  };
  const inicio = enDias(-60);
  const musica = await deuda({ nombre: 'Música en familia', tipo: 'suscripcion', categoria: 'musica', monto: 32900, diaPago: numeroDeDia(enDias(-4)) }, inicio);
  await pagar(musica, musica.fechas.slice(0, -1), 32900); // falta el último mes: sale atrasada
  const internet = await deuda({ nombre: 'Internet', tipo: 'suscripcion', categoria: 'servicios', monto: 89900, diaPago: numeroDeDia(enDias(2)) }, inicio);
  await pagar(internet, internet.fechas, 89900);
  const juego = await deuda({ nombre: 'Pase del juego', tipo: 'suscripcion', categoria: 'otros', monto: 15900, tipoPago: 'variable', diaPago: 1 }, inicio);
  await pagar(juego, juego.fechas, 12900, billetera);
  const compu = await deuda({ nombre: 'Crédito del computador', tipo: 'deuda', monto: 200000, montoTotal: 2400000, diaPago: numeroDeDia(enDias(-12)) }, enDias(-95));
  await pagar(compu, compu.fechas, 200000);

  // Quienes comparten la suscripción: dos al día, uno debe el último mes y otra no ha pagado nunca.
  for (const [nombre, pagados] of [['Andrea', musica.fechas], ['Camilo', musica.fechas.slice(0, -1)], ['Laura', []], ['Mateo', musica.fechas]]) {
    const { id } = await crear('/miembros', { deudaId: musica.id, nombre, montoMensual: 8200 });
    await bd.query(`UPDATE miembros_suscripcion SET creado_en=$1 WHERE id=$2;`, [inicio, id]);
    for (const fecha of pagados) await crear(`/miembros/${id}/pago`, { monto: 8200, cuentaId: billetera, fecha });
  }

  // Préstamos
  await crear('/prestamos', { tipo: 'dado', contraparte: 'Valentina', moneda: 'COP', monto: 150000, fecha: enDias(-20), fechaLimite: enDias(-2), cuentaId: billetera });
  const prestado = await crear('/prestamos', { tipo: 'recibido', contraparte: 'Esteban', moneda: 'COP', monto: 300000, fecha: enDias(-15), fechaLimite: enDias(15), cuentaId: banco });
  await crear(`/prestamos/${prestado.id}/pago`, { monto: 100000, cuentaId: banco, fecha: enDias(-1) });

  // Metas: una vinculada a una cuenta y otra sin vincular
  const viaje = await crear('/metas', { nombre: 'Viaje a la playa', moneda: 'COP', montoObjetivo: 2500000, montoActual: 0, fechaLimite: enDias(150), cuentaId: banco });
  for (const [monto, n] of [[300000, -30], [250000, -3]]) await crear(`/metas/${viaje.id}/aporte`, { monto, cuentaId: banco, fecha: enDias(n) });
  await crear('/metas', { nombre: 'Fondo de emergencia', moneda: 'COP', montoObjetivo: 3000000, montoActual: 800000 });

  // Tarjeta con el extracto cerrado hace 5 días y pago límite en 5
  const tarjeta = await crear('/tarjetas', {
    nombre: 'Tarjeta de crédito', moneda: 'COP', cupo: 2000000, diaCorte: numeroDeDia(enDias(-5)), diaPago: numeroDeDia(enDias(5)),
    interesMensual: 2.12, cuotaManejo: 12000, cuotaManejoModo: 'si_debe'
  });
  const comprar = (descripcion, montoTotal, cuotas, cuotasPagadas, n) => crear(`/tarjetas/${tarjeta.id}/compras`, { descripcion, montoTotal, cuotas, cuotasPagadas, fecha: enDias(n) });
  await comprar('Audífonos', 360000, 3, 1, -50);
  await comprar('Zapatos', 240000, 2, 0, -16);
  await comprar('Restaurante', 84000, 1, 0, -11);
  await comprar('Repuesto de la bicicleta', 95000, 1, 0, -2);
};
