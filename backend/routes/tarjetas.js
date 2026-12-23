const pool = require('../db');
const { crearRouter, responderError, hoyBogota } = require('../util');
const router = crearRouter();

const SELECT_FIELDS = `id, nombre, cupo, moneda, dia_corte AS "diaCorte",
  cuota_manejo AS "cuotaManejo", cuota_manejo_modo AS "cuotaManejoModo", activa, notas`;

const COMPRA_FIELDS = `id, tarjeta_id AS "tarjetaId", descripcion, monto_total AS "montoTotal",
  cuotas, cuotas_pagadas AS "cuotasPagadas", tiene_intereses AS "tieneIntereses",
  categoria, fecha::text`;

function fechaDiaMes(y, m, dia) {
  const ultimo = new Date(y, m + 1, 0).getDate();
  const base = new Date(y, m, 1);
  return new Date(base.getFullYear(), base.getMonth(), Math.min(dia, ultimo));
}

function aISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// Corte más reciente <= hoy (Bogotá) y el anterior, como 'YYYY-MM-DD'.
function cortes(diaCorte, hoyISO = hoyBogota()) {
  const [y, m, d] = hoyISO.split('-').map(Number);
  const hoy = new Date(y, m - 1, d);
  let actual = fechaDiaMes(y, m - 1, diaCorte);
  if (actual > hoy) actual = fechaDiaMes(y, m - 2, diaCorte);
  const previo = fechaDiaMes(actual.getFullYear(), actual.getMonth() - 1, diaCorte);
  return { actual: aISO(actual), previo: aISO(previo) };
}

function valorCuota(c) {
  const total = parseFloat(c.monto_total);
  const base = Math.round(total / c.cuotas);
  return c.cuotas_pagadas === c.cuotas - 1 ? total - base * (c.cuotas - 1) : base;
}

function validarCompra({ montoTotal, cuotas, cuotasPagadas }) {
  const monto = parseFloat(montoTotal);
  const n = Number(cuotas ?? 1);
  const pagadas = Number(cuotasPagadas ?? 0);
  if (!(monto > 0)) return 'El monto total debe ser mayor a 0';
  if (!Number.isInteger(n) || n < 1) return 'Las cuotas deben ser un entero mayor o igual a 1';
  if (!Number.isInteger(pagadas) || pagadas < 0 || pagadas > n) return 'Las cuotas pagadas deben estar entre 0 y el total de cuotas';
  return null;
}

const DETALLE = `
  COALESCE((SELECT json_agg(c) FROM (SELECT ${COMPRA_FIELDS} FROM compras_tarjeta WHERE tarjeta_id = tarjetas_credito.id ORDER BY fecha DESC, id DESC) c), '[]') AS compras,
  COALESCE((SELECT json_agg(p) FROM (SELECT monto, fecha::text, cuenta_id AS "cuentaId" FROM pagos_tarjeta WHERE tarjeta_id = tarjetas_credito.id ORDER BY pagos_tarjeta.fecha ASC) p), '[]') AS "historialPagos"`;

async function conDetalle({ id }) {
  const { rows } = await pool.query(`SELECT ${SELECT_FIELDS}, ${DETALLE} FROM tarjetas_credito WHERE id=$1;`, [id]);
  return rows[0];
}

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS}, ${DETALLE} FROM tarjetas_credito WHERE usuario_id = $1 ORDER BY dia_corte ASC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { nombre, cupo, moneda, diaCorte, cuotaManejo, cuotaManejoModo, activa, notas } = req.body;
  const { rows } = await pool.query(
    `INSERT INTO tarjetas_credito (usuario_id, nombre, cupo, moneda, dia_corte, cuota_manejo, cuota_manejo_modo, activa, notas)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${SELECT_FIELDS};`,
    [req.usuario.id, nombre, cupo || null, moneda || 'COP', diaCorte, cuotaManejo || 0, cuotaManejoModo || 'siempre', activa !== false, notas || null]
  );
  res.status(201).json({ ...rows[0], compras: [], historialPagos: [] });
});

router.put('/:id', async (req, res) => {
  const { nombre, cupo, moneda, diaCorte, cuotaManejo, cuotaManejoModo, activa, notas } = req.body;
  const { rows } = await pool.query(
    `UPDATE tarjetas_credito SET nombre=$1, cupo=$2, moneda=$3, dia_corte=$4, cuota_manejo=$5, cuota_manejo_modo=$6, activa=$7, notas=$8
     WHERE id=$9 AND usuario_id=$10 RETURNING ${SELECT_FIELDS};`,
    [nombre, cupo || null, moneda || 'COP', diaCorte, cuotaManejo || 0, cuotaManejoModo || 'siempre', activa !== false, notas || null, req.params.id, req.usuario.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Tarjeta no encontrada' });
  res.json(await conDetalle(rows[0]));
});

router.delete('/:id', async (req, res) => {
  try {
    await pool.query(`DELETE FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
    res.status(204).end();
  } catch (e) {
    res.status(500).json({ error: 'No se pudo eliminar la tarjeta' });
  }
});

// Registra una compra hecha con la tarjeta. No afecta cuentas ni transacciones:
// solo queda pendiente de cobro para la(s) próxima(s) fecha(s) de corte.
router.post('/:id/compras', async (req, res) => {
  const tarjeta = await pool.query(`SELECT id FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
  if (!tarjeta.rows[0]) return res.status(404).json({ error: 'Tarjeta no encontrada' });

  const { descripcion, montoTotal, cuotas, tieneIntereses, categoria, fecha } = req.body;
  const error = validarCompra({ montoTotal, cuotas });
  if (error) return res.status(400).json({ error });
  const { rows } = await pool.query(
    `INSERT INTO compras_tarjeta (tarjeta_id, descripcion, monto_total, cuotas, tiene_intereses, categoria, fecha)
     VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7, CURRENT_DATE)) RETURNING ${COMPRA_FIELDS};`,
    [req.params.id, descripcion, montoTotal, cuotas || 1, !!tieneIntereses, categoria || null, fecha || null]
  );
  res.status(201).json(rows[0]);
});

router.put('/compras/:compraId', async (req, res) => {
  const { descripcion, montoTotal, cuotas, cuotasPagadas, tieneIntereses, fecha } = req.body;
  const error = validarCompra({ montoTotal, cuotas, cuotasPagadas });
  if (error) return res.status(400).json({ error });
  const compra = await pool.query(
    `SELECT ct.id FROM compras_tarjeta ct
     JOIN tarjetas_credito t ON t.id = ct.tarjeta_id
     WHERE ct.id=$1 AND t.usuario_id=$2;`,
    [req.params.compraId, req.usuario.id]
  );
  if (!compra.rows[0]) return res.status(404).json({ error: 'Compra no encontrada' });
  const { rows } = await pool.query(
    `UPDATE compras_tarjeta SET descripcion=$1, monto_total=$2, cuotas=$3, cuotas_pagadas=$4, tiene_intereses=$5, fecha=COALESCE($6, fecha)
     WHERE id=$7 RETURNING ${COMPRA_FIELDS};`,
    [descripcion, montoTotal, cuotas, cuotasPagadas ?? 0, !!tieneIntereses, fecha || null, req.params.compraId]
  );
  res.json(rows[0]);
});

router.delete('/compras/:compraId', async (req, res) => {
  const compra = await pool.query(
    `SELECT ct.id FROM compras_tarjeta ct
     JOIN tarjetas_credito t ON t.id = ct.tarjeta_id
     WHERE ct.id=$1 AND t.usuario_id=$2;`,
    [req.params.compraId, req.usuario.id]
  );
  if (!compra.rows[0]) return res.status(400).json({ error: 'La compra no existe' });
  await pool.query(`DELETE FROM compras_tarjeta WHERE id=$1;`, [req.params.compraId]);
  res.status(204).end();
});

// Paga el extracto de la tarjeta: cuota de manejo + una cuota de cada compra
// con saldo pendiente. El monto se recalcula en el servidor (no se confía en
// lo que mande el front) para evitar inconsistencias.
router.post('/:id/pago', async (req, res) => {
  const { cuentaId, fecha } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tarjeta = await client.query(`SELECT * FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
    if (!tarjeta.rows[0]) throw new Error('Tarjeta no encontrada');

    const cuenta = await client.query(`SELECT * FROM cuentas WHERE id=$1 AND usuario_id=$2;`, [cuentaId, req.usuario.id]);
    if (!cuenta.rows[0]) throw new Error('Cuenta no encontrada');

    const { actual, previo } = cortes(tarjeta.rows[0].dia_corte);
    // Con una fecha anterior al corte, el pago no contaría para este extracto y se podría cobrar dos veces.
    if (fecha && fecha < actual) throw new Error(`La fecha del pago no puede ser anterior al corte (${actual})`);

    const yaPagado = await client.query(`SELECT 1 FROM pagos_tarjeta WHERE tarjeta_id=$1 AND fecha >= $2 LIMIT 1;`, [req.params.id, actual]);
    if (yaPagado.rows[0]) throw new Error('El extracto de este corte ya fue pagado');

    const pendientes = await client.query(
      `SELECT id, monto_total, cuotas, cuotas_pagadas FROM compras_tarjeta
       WHERE tarjeta_id=$1 AND cuotas_pagadas < cuotas AND fecha <= $2;`,
      [req.params.id, actual]
    );

    const comprasNuevas = await client.query(
      `SELECT id FROM compras_tarjeta WHERE tarjeta_id=$1 AND fecha > $2 AND fecha <= $3;`,
      [req.params.id, previo, actual]
    );
    const huboUso = comprasNuevas.rows.length > 0;
    const modo = tarjeta.rows[0].cuota_manejo_modo || 'siempre';
    const cobraManejo = modo === 'siempre' || (modo === 'solo_si_usa' && huboUso);
    const cuotaManejo = cobraManejo ? (parseFloat(tarjeta.rows[0].cuota_manejo) || 0) : 0;
    let total = cuotaManejo;
    for (const c of pendientes.rows) total += valorCuota(c);
    total = Math.round(total);

    if (total <= 0) throw new Error('No hay ningún cobro pendiente en este extracto');

    const tx = await client.query(
      `INSERT INTO transacciones (usuario_id, cuenta_id, tipo, monto, categoria, descripcion, fecha)
       VALUES ($1,$2,'gasto',$3,'tarjeta_credito',$4, COALESCE($5, $6::date))
       RETURNING id;`,
      [req.usuario.id, cuentaId, total, `Pago tarjeta — ${tarjeta.rows[0].nombre}`, fecha || null, hoyBogota()]
    );
    await client.query(`UPDATE cuentas SET saldo = saldo - $1 WHERE id=$2;`, [total, cuentaId]);

    for (const c of pendientes.rows) {
      await client.query(`UPDATE compras_tarjeta SET cuotas_pagadas = cuotas_pagadas + 1 WHERE id=$1;`, [c.id]);
    }

    await client.query(
      `INSERT INTO pagos_tarjeta (tarjeta_id, monto, cuenta_id, transaccion_id, fecha, compras_ids)
       VALUES ($1,$2,$3,$4, COALESCE($5, $6::date), $7);`,
      [req.params.id, total, cuentaId, tx.rows[0].id, fecha || null, hoyBogota(), pendientes.rows.map(c => c.id)]
    );

    await client.query('COMMIT');
    const actualizada = await pool.query(`SELECT ${SELECT_FIELDS} FROM tarjetas_credito WHERE id=$1;`, [req.params.id]);
    res.status(201).json(await conDetalle(actualizada.rows[0]));
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

// Devolución de una compra: reduce el monto total de la compra.
// Si la devolución es total, elimina la compra.
// Si hay excedente (monto devuelto > deuda restante de la compra), se acredita a la cuenta.
router.post('/:id/devolucion', async (req, res) => {
  const { compraId, monto, cuentaId, fecha } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const tarjeta = await client.query(`SELECT * FROM tarjetas_credito WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
    if (!tarjeta.rows[0]) throw new Error('Tarjeta no encontrada');

    const compra = await client.query(`SELECT * FROM compras_tarjeta WHERE id=$1 AND tarjeta_id=$2;`, [compraId, req.params.id]);
    if (!compra.rows[0]) throw new Error('Compra no encontrada');

    const c = compra.rows[0];
    const porCuotaOriginal = parseFloat(c.monto_total) / c.cuotas;
    const yaPagado = c.cuotas_pagadas * porCuotaOriginal;
    const montoDevolucion = parseFloat(monto);
    if (!(montoDevolucion > 0) || montoDevolucion > parseFloat(c.monto_total)) {
      throw new Error('El monto de la devolución debe ser mayor a 0 y no superar el total de la compra');
    }
    const nuevoTotal = parseFloat(c.monto_total) - montoDevolucion;
    const deudaRestante = Math.max(0, nuevoTotal - yaPagado);

    // Lo que el usuario pagó de más (cuotas pagadas que superan el nuevo total)
    const excedente = Math.max(0, yaPagado - Math.max(0, nuevoTotal)) + Math.max(0, montoDevolucion - parseFloat(c.monto_total));

    if (deudaRestante <= 0) {
      await client.query(`DELETE FROM compras_tarjeta WHERE id=$1;`, [compraId]);
    } else {
      const cuotasRestantes = c.cuotas - c.cuotas_pagadas;
      await client.query(
        `UPDATE compras_tarjeta SET monto_total=$1, cuotas=$2, cuotas_pagadas=0 WHERE id=$3;`,
        [deudaRestante, cuotasRestantes, compraId]
      );
    }

    if (excedente > 0) {
      if (!cuentaId) throw new Error('Selecciona la cuenta donde se acreditará el excedente');
      const cuenta = await client.query(`SELECT * FROM cuentas WHERE id=$1 AND usuario_id=$2;`, [cuentaId, req.usuario.id]);
      if (!cuenta.rows[0]) throw new Error('Cuenta no encontrada');

      await client.query(`UPDATE cuentas SET saldo = saldo + $1 WHERE id=$2;`, [excedente, cuentaId]);
      await client.query(
        `INSERT INTO transacciones (usuario_id, cuenta_id, tipo, monto, categoria, descripcion, fecha)
         VALUES ($1,$2,'ingreso',$3,'tarjeta_credito',$4, COALESCE($5, $6::date));`,
        [req.usuario.id, cuentaId, excedente, `Devolución tarjeta — ${tarjeta.rows[0].nombre}: ${c.descripcion}`, fecha || null, hoyBogota()]
      );
    }

    await client.query('COMMIT');
    const actualizada = await pool.query(`SELECT ${SELECT_FIELDS} FROM tarjetas_credito WHERE id=$1;`, [req.params.id]);
    res.json(await conDetalle(actualizada.rows[0]));
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

module.exports = router;
