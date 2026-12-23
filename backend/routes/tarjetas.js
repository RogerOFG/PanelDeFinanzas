const pool = require('../db');
const { crearRouter, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota } = require('../util');
const { calcularExtracto, sobraCompra, capitalPagado, centavos, mesDe, diaEnMes, mesUltimoCorte } = require('../extracto');
const { enTransaccion } = pool;
const router = crearRouter();

const MODOS_MANEJO = ['siempre', 'solo_si_usa', 'si_debe', 'nunca'];
const INTERESES = ['tarjeta', 'incluidos', 'ninguno'];

const TARJETAS = `
  SELECT t.id, t.nombre, t.cupo, t.moneda, t.dia_corte AS "diaCorte", t.dia_pago AS "diaPago",
    t.interes_mensual AS "interesMensual", t.cuota_manejo AS "cuotaManejo", t.cuota_manejo_modo AS "cuotaManejoModo",
    t.saldo_favor AS "saldoFavor", t.corte_liquidado::text AS "corteLiquidado", t.activa, t.notas,
    COALESCE((SELECT json_agg(c ORDER BY c.fecha DESC, c.id DESC) FROM (
      SELECT k.id, k.descripcion, k.monto_total AS "montoTotal", k.cuotas, k.cuotas_pagadas AS "cuotasPagadas",
        COALESCE(k.monto_pagado, 0) AS "montoPagado", k.intereses, k.categoria, k.fecha::text,
        COALESCE((SELECT json_agg(json_build_object('id', d.id, 'monto', d.monto, 'aTarjeta', d.a_tarjeta, 'aCuenta', d.a_cuenta,
          'transaccionId', d.transaccion_id, 'fecha', d.fecha::text) ORDER BY d.fecha, d.id)
          FROM devoluciones_tarjeta d WHERE d.compra_id = k.id), '[]') AS devoluciones
      FROM compras_tarjeta k WHERE k.tarjeta_id = t.id) c), '[]') AS compras,
    COALESCE((SELECT json_agg(json_build_object('id', p.id, 'monto', p.monto, 'fecha', p.fecha::text,
      'cuentaId', p.cuenta_id, 'transaccionId', p.transaccion_id) ORDER BY p.fecha, p.id)
      FROM pagos_tarjeta p WHERE p.tarjeta_id = t.id), '[]') AS "historialPagos"
  FROM tarjetas_credito t`;

// El extracto se calcula aquí y la app solo lo muestra: así lo que se ve es lo que se cobra.
function conExtracto(t) {
  t.corteLiquidado = t.corteLiquidado || corteAnterior(t.diaCorte);
  for (const c of t.compras) c.devuelto = centavos(c.devoluciones.reduce((s, d) => s + d.monto, 0));
  t.extracto = calcularExtracto(t, hoyBogota());
  return t;
}

const corteActual = (diaCorte) => diaEnMes(mesUltimoCorte(diaCorte, hoyBogota()), diaCorte);
const corteAnterior = (diaCorte) => diaEnMes(mesUltimoCorte(diaCorte, hoyBogota()) - 1, diaCorte);

async function leerTarjeta(db, id) {
  const { rows } = await db.query(`${TARJETAS} WHERE t.id=$1;`, [id]);
  return conExtracto(rows[0]);
}

// Bloquea la tarjeta hasta que termine la transacción: dos toques seguidos no pagan dos veces.
async function bloquearTarjeta(client, id, usuarioId) {
  const { rows } = await client.query(`SELECT id FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [id, usuarioId]);
  if (!rows[0]) throw noEncontrado('Tarjeta no encontrada');
  return leerTarjeta(client, id);
}

async function bloquearCompra(client, compraId, usuarioId) {
  const { rows } = await client.query(
    `SELECT c.tarjeta_id FROM compras_tarjeta c JOIN tarjetas_credito t ON t.id = c.tarjeta_id WHERE c.id=$1 AND t.usuario_id=$2;`,
    [compraId, usuarioId]
  );
  if (!rows[0]) throw noEncontrado('Compra no encontrada');
  const t = await bloquearTarjeta(client, rows[0].tarjeta_id, usuarioId);
  return { t, c: t.compras.find(x => String(x.id) === String(compraId)) };
}

function datosTarjeta(b) {
  const dia = (valor, campo) => {
    const n = Number(valor);
    if (!Number.isInteger(n) || n < 1 || n > 31) throw new Error(`${campo} debe estar entre 1 y 31`);
    return n;
  };
  const interes = Number(b.interesMensual) || 0;
  if (interes < 0 || interes > 10) throw new Error('Escribe el interés mensual, no el anual. Por ejemplo: 2,12');
  if (!String(b.nombre || '').trim()) throw new Error('Escribe el nombre de la tarjeta');
  return {
    nombre: b.nombre, cupo: b.cupo || null, moneda: b.moneda || 'COP',
    diaCorte: dia(b.diaCorte, 'El día de corte'),
    diaPago: b.diaPago ? dia(b.diaPago, 'El día límite de pago') : null,
    interesMensual: interes || null,
    cuotaManejo: b.cuotaManejo || 0,
    cuotaManejoModo: MODOS_MANEJO.includes(b.cuotaManejoModo) ? b.cuotaManejoModo : 'siempre',
    activa: b.activa !== false, notas: b.notas || null
  };
}

function datosCompra(b) {
  const montoTotal = exigirMonto(b.montoTotal, 'El monto total');
  const cuotas = Number(b.cuotas ?? 1);
  const cuotasPagadas = Number(b.cuotasPagadas ?? 0);
  if (!String(b.descripcion || '').trim()) throw new Error('Escribe una descripción');
  if (!Number.isInteger(cuotas) || cuotas < 1) throw new Error('Las cuotas deben ser un entero mayor o igual a 1');
  if (!Number.isInteger(cuotasPagadas) || cuotasPagadas < 0 || cuotasPagadas > cuotas) throw new Error('Las cuotas pagadas deben estar entre 0 y el total de cuotas');
  return { descripcion: b.descripcion, montoTotal, cuotas, cuotasPagadas, intereses: INTERESES.includes(b.intereses) ? b.intereses : null, fecha: b.fecha || null };
}

router.get('/', async (req, res) => {
  const { rows } = await pool.query(`${TARJETAS} WHERE t.usuario_id=$1 ORDER BY t.dia_corte ASC, t.id ASC;`, [req.usuario.id]);
  res.json(rows.map(conExtracto));
});

// `extractoPagado`: el corte actual ya se pagó antes de registrar la tarjeta, así que no se cobra aquí.
router.post('/', async (req, res) => {
  const d = datosTarjeta(req.body);
  const { rows } = await pool.query(
    `INSERT INTO tarjetas_credito (usuario_id, nombre, cupo, moneda, dia_corte, dia_pago, interes_mensual, cuota_manejo, cuota_manejo_modo, activa, notas, corte_liquidado)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id;`,
    [req.usuario.id, d.nombre, d.cupo, d.moneda, d.diaCorte, d.diaPago, d.interesMensual, d.cuotaManejo, d.cuotaManejoModo, d.activa, d.notas, (req.body.extractoPagado ? corteActual : corteAnterior)(d.diaCorte)]
  );
  res.status(201).json(await leerTarjeta(pool, rows[0].id));
});

router.put('/:id', async (req, res) => {
  const d = datosTarjeta(req.body);
  res.json(await enTransaccion(async (client) => {
    const t = await bloquearTarjeta(client, req.params.id, req.usuario.id);
    if (d.moneda !== t.moneda && (t.compras.length || t.historialPagos.length)) {
      throw new Error('No puedes cambiar la moneda de una tarjeta que ya tiene compras o pagos');
    }
    // Al reactivarla no se cobran de golpe los meses que estuvo inactiva.
    const reactiva = d.activa && !t.activa && mesDe(t.corteLiquidado) < mesDe(corteAnterior(d.diaCorte));
    await client.query(
      `UPDATE tarjetas_credito SET nombre=$1, cupo=$2, moneda=$3, dia_corte=$4, dia_pago=$5, interes_mensual=$6,
         cuota_manejo=$7, cuota_manejo_modo=$8, activa=$9, notas=$10, corte_liquidado=$11 WHERE id=$12;`,
      [d.nombre, d.cupo, d.moneda, d.diaCorte, d.diaPago, d.interesMensual, d.cuotaManejo, d.cuotaManejoModo, d.activa, d.notas,
        reactiva ? corteAnterior(d.diaCorte) : t.corteLiquidado, t.id]
    );
    return leerTarjeta(client, t.id);
  }));
});

router.delete('/:id', async (req, res) => {
  await pool.query(`DELETE FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
  res.status(204).end();
});

// Una compra no mueve cuentas ni transacciones: queda por cobrar en los próximos cortes.
router.post('/:id/compras', async (req, res) => {
  const d = datosCompra(req.body);
  res.status(201).json(await enTransaccion(async (client) => {
    const t = await bloquearTarjeta(client, req.params.id, req.usuario.id);
    await client.query(
      `INSERT INTO compras_tarjeta (tarjeta_id, descripcion, monto_total, cuotas, cuotas_pagadas, monto_pagado, intereses, categoria, fecha)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9);`,
      [t.id, d.descripcion, d.montoTotal, d.cuotas, d.cuotasPagadas, capitalPagado(d.montoTotal, d.cuotas, d.cuotasPagadas, t.moneda),
        d.intereses || 'tarjeta', req.body.categoria || null, d.fecha || hoyBogota()]
    );
    return leerTarjeta(client, t.id);
  }));
});

router.put('/compras/:compraId', async (req, res) => {
  const d = datosCompra(req.body);
  res.json(await enTransaccion(async (client) => {
    const { t, c } = await bloquearCompra(client, req.params.compraId, req.usuario.id);
    const recalcular = d.montoTotal !== c.montoTotal || d.cuotasPagadas !== c.cuotasPagadas;
    if ((recalcular || d.cuotas !== c.cuotas) && c.devuelto > 0) {
      throw new Error('Esta compra tiene una devolución. Deshazla antes de cambiar el valor o las cuotas');
    }
    // Cambiar solo el número de cuotas no cambia lo que ya se pagó.
    const pagado = recalcular || d.cuotasPagadas === d.cuotas ? capitalPagado(d.montoTotal, d.cuotas, d.cuotasPagadas, t.moneda) : c.montoPagado;
    await client.query(
      `UPDATE compras_tarjeta SET descripcion=$1, monto_total=$2, cuotas=$3, cuotas_pagadas=$4, monto_pagado=$5,
         intereses=COALESCE($6, intereses), fecha=COALESCE($7, fecha) WHERE id=$8;`,
      [d.descripcion, d.montoTotal, d.cuotas, d.cuotasPagadas, pagado, d.intereses, d.fecha, c.id]
    );
    return leerTarjeta(client, t.id);
  }));
});

router.delete('/compras/:compraId', async (req, res) => {
  res.json(await enTransaccion(async (client) => {
    const { t, c } = await bloquearCompra(client, req.params.compraId, req.usuario.id);
    await client.query(`DELETE FROM compras_tarjeta WHERE id=$1;`, [c.id]);
    return leerTarjeta(client, t.id);
  }));
});

// Paga la tarjeta: cierra los extractos pendientes y, si aún no hay, queda como abono a favor.
// Si el monto no es el calculado, `completo` dice qué es la diferencia:
//   true (por defecto) = así venía en el extracto del banco: queda pagado y no se debe nada.
//   false = se pagó menos (queda debiendo) o más (queda a favor) y pasa al siguiente extracto.
// `esperado` es el total que vio el usuario: si ya cambió (pagó desde otro celular), no se paga dos veces.
router.post('/:id/pago', async (req, res) => {
  const { cuentaId, completo, esperado, soloRegistro } = req.body;
  const fecha = req.body.fecha || hoyBogota();
  res.status(201).json(await enTransaccion(async (client) => {
    const t = await bloquearTarjeta(client, req.params.id, req.usuario.id);
    const { porPagar, cargos, corte, cortes, manejo, intereses } = t.extracto;
    if (esperado != null && centavos(esperado - porPagar) !== 0) {
      throw new Error('El extracto cambió desde que abriste esta ventana. Ciérrala y revisa el nuevo total');
    }
    if (req.body.monto == null && porPagar <= 0) throw new Error('No hay ningún cobro pendiente en este extracto');
    const monto = exigirMonto(req.body.monto ?? porPagar);

    let transaccionId = null;
    if (!soloRegistro) {
      await exigirCuenta(client, cuentaId, req.usuario.id, t.moneda);
      transaccionId = await registrarMovimiento(client, req.usuario.id, {
        cuentaId, entra: false, monto, categoria: 'tarjeta_credito', descripcion: `Pago tarjeta — ${t.nombre}`, fecha
      });
    }

    const cerrado = porPagar > 0 && completo !== false;
    const saldo = cerrado ? 0 : centavos(t.saldoFavor + monto - cargos);
    const detalle = {
      corte: cortes.length ? corte : t.corteLiquidado,
      cortePrevio: t.corteLiquidado,
      cuotas: cortes.flatMap(k => k.cuotas.map(q => ({ id: q.compraId, avanza: q.avanza, capital: q.capital }))),
      saldoDelta: centavos(saldo - t.saldoFavor),
      completo: cerrado, cargos, manejo, intereses
    };
    await client.query(
      `UPDATE compras_tarjeta c SET cuotas_pagadas = c.cuotas_pagadas + q.avanza, monto_pagado = COALESCE(c.monto_pagado, 0) + q.capital
       FROM (SELECT id, SUM(avanza)::int AS avanza, SUM(capital) AS capital FROM jsonb_to_recordset($1::jsonb) AS x(id int, avanza int, capital numeric) GROUP BY id) q
       WHERE c.id = q.id;`,
      [JSON.stringify(detalle.cuotas)]
    );
    await client.query(`UPDATE tarjetas_credito SET saldo_favor=$1, corte_liquidado=$2 WHERE id=$3;`, [saldo, detalle.corte, t.id]);
    await client.query(
      `INSERT INTO pagos_tarjeta (tarjeta_id, monto, cuenta_id, transaccion_id, fecha, compras_ids, detalle) VALUES ($1,$2,$3,$4,$5,$6,$7);`,
      [t.id, monto, soloRegistro ? null : cuentaId, transaccionId, fecha, detalle.cuotas.map(q => q.id), JSON.stringify(detalle)]
    );
    return leerTarjeta(client, t.id);
  }));
});

// Los pagos anteriores a `detalle` solo guardaron a qué compras les sumaron una cuota.
function detalleAntiguo(t, pago) {
  const mes = mesUltimoCorte(t.diaCorte, pago.fecha);
  const cuotas = (pago.compras_ids || []).flatMap(id => {
    const c = t.compras.find(x => x.id === id);
    return c ? [{ id, avanza: 1, capital: capitalPagado(c.montoTotal, c.cuotas, c.cuotasPagadas, t.moneda) - capitalPagado(c.montoTotal, c.cuotas, c.cuotasPagadas - 1, t.moneda) }] : [];
  });
  return { corte: diaEnMes(mes, t.diaCorte), cortePrevio: diaEnMes(mes - 1, t.diaCorte), cuotas, saldoDelta: 0 };
}

// Deja la tarjeta como antes de un pago. Si después se pagaron otros extractos, las cuotas no
// se devuelven: lo que cubría este pago queda como deuda en el siguiente.
async function deshacerPago(client, pago, usuarioId) {
  const t = await bloquearTarjeta(client, pago.tarjeta_id, usuarioId);
  const d = pago.detalle || detalleAntiguo(t, pago);
  const esElUltimo = mesDe(d.corte) === mesDe(t.corteLiquidado);
  let saldo = t.saldoFavor - (esElUltimo ? d.saldoDelta : pago.monto);
  for (const q of esElUltimo ? d.cuotas : []) {
    const c = t.compras.find(x => x.id === q.id);
    if (!c) continue;
    const sobraba = sobraCompra(c);
    c.cuotasPagadas = Math.max(0, c.cuotasPagadas - q.avanza);
    c.montoPagado = Math.max(0, centavos(c.montoPagado - q.capital));
    saldo -= sobraba - sobraCompra(c); // lo devuelto de una compra que ya no está pagada no queda a favor
    await client.query(`UPDATE compras_tarjeta SET cuotas_pagadas=$1, monto_pagado=$2 WHERE id=$3;`, [c.cuotasPagadas, c.montoPagado, c.id]);
  }
  await client.query(`UPDATE tarjetas_credito SET saldo_favor=$1, corte_liquidado=$2 WHERE id=$3;`,
    [centavos(saldo), esElUltimo ? d.cortePrevio : t.corteLiquidado, t.id]);
  await client.query(`DELETE FROM pagos_tarjeta WHERE id=$1;`, [pago.id]);
}

// Solo para pagos sin movimiento; los demás se deshacen al eliminar su transacción.
router.delete('/pagos/:id', async (req, res) => {
  res.json(await enTransaccion(async (client) => {
    const { rows } = await client.query(
      `SELECT p.* FROM pagos_tarjeta p JOIN tarjetas_credito t ON t.id = p.tarjeta_id WHERE p.id=$1 AND t.usuario_id=$2;`,
      [req.params.id, req.usuario.id]
    );
    if (!rows[0]) throw noEncontrado('Pago no encontrado');
    if (rows[0].transaccion_id) throw new Error('Este pago movió una cuenta: elimina su transacción para deshacerlo');
    await deshacerPago(client, rows[0], req.usuario.id);
    return leerTarjeta(client, rows[0].tarjeta_id);
  }));
});

// Devolución de una compra: primero cancela lo que falta por pagar de ella. Lo que ya se había
// pagado baja la deuda de la tarjeta y, si supera todo lo que se debe, vuelve a la cuenta
// elegida (o queda a favor en la tarjeta si no se elige ninguna).
router.post('/:id/devolucion', async (req, res) => {
  const { compraId, cuentaId } = req.body;
  const fecha = req.body.fecha || hoyBogota();
  const monto = exigirMonto(req.body.monto, 'El monto de la devolución');
  res.json(await enTransaccion(async (client) => {
    const { t, c } = await bloquearCompra(client, compraId, req.usuario.id);
    if (monto > centavos(c.montoTotal - c.devuelto)) throw new Error('La devolución no puede superar lo que vale la compra');

    const sobraba = sobraCompra(c);
    c.devuelto = centavos(c.devuelto + monto);
    const yaPagado = centavos(sobraCompra(c) - sobraba);
    const aCuenta = cuentaId ? Math.max(0, centavos(yaPagado - calcularExtracto(t, hoyBogota()).deudaTotal)) : 0;
    const aTarjeta = centavos(yaPagado - aCuenta);

    let transaccionId = null;
    if (aCuenta > 0) {
      await exigirCuenta(client, cuentaId, req.usuario.id, t.moneda);
      transaccionId = await registrarMovimiento(client, req.usuario.id, {
        cuentaId, entra: true, monto: aCuenta, categoria: 'tarjeta_credito', descripcion: `Devolución tarjeta — ${t.nombre}: ${c.descripcion}`, fecha
      });
    }
    await client.query(
      `INSERT INTO devoluciones_tarjeta (compra_id, monto, a_tarjeta, a_cuenta, cuenta_id, transaccion_id, fecha) VALUES ($1,$2,$3,$4,$5,$6,$7);`,
      [c.id, monto, aTarjeta, aCuenta, aCuenta > 0 ? cuentaId : null, transaccionId, fecha]
    );
    await client.query(`UPDATE tarjetas_credito SET saldo_favor = saldo_favor + $1 WHERE id=$2;`, [aTarjeta, t.id]);
    return leerTarjeta(client, t.id);
  }));
});

router.delete('/devoluciones/:id', async (req, res) => {
  res.json(await enTransaccion(async (client) => {
    const { rows } = await client.query(`SELECT * FROM devoluciones_tarjeta WHERE id=$1;`, [req.params.id]);
    const d = rows[0];
    if (!d) throw noEncontrado('Devolución no encontrada');
    const { t, c } = await bloquearCompra(client, d.compra_id, req.usuario.id);

    const sobraba = sobraCompra(c);
    c.devuelto = centavos(c.devuelto - d.monto);
    const vuelve = centavos(sobraba - sobraCompra(c));
    await client.query(`DELETE FROM devoluciones_tarjeta WHERE id=$1;`, [d.id]);
    if (d.transaccion_id) {
      const tx = await client.query(`DELETE FROM transacciones WHERE id=$1 RETURNING cuenta_id, monto;`, [d.transaccion_id]);
      await client.query(`UPDATE cuentas SET saldo = saldo - $1 WHERE id=$2;`, [tx.rows[0].monto, tx.rows[0].cuenta_id]);
    }
    await client.query(`UPDATE tarjetas_credito SET saldo_favor = saldo_favor - $1 WHERE id=$2;`, [centavos(vuelve - d.a_cuenta), t.id]);
    return leerTarjeta(client, t.id);
  }));
});

module.exports = router;
module.exports.deshacerPago = deshacerPago;
