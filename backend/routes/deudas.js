const pool = require('../db');
const { crearRouter, responderError, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota } = require('../util');
const { enTransaccion } = pool;
const router = crearRouter();

const SELECT_FIELDS = `id, nombre, tipo, categoria, moneda, monto, monto_total AS "montoTotal",
  monto_pagado AS "montoPagado", tipo_pago AS "tipoPago", dia_pago AS "diaPago",
  recordatorio_dias AS "recordatorioDias", activa, notas, creado_en::text AS "creadoEn"`;

router.get('/', async (req, res) => {
  const { rows } = await pool.query(
    `SELECT ${SELECT_FIELDS},
       COALESCE((SELECT json_agg(json_build_object('id', p.id, 'monto', p.monto, 'fecha', p.fecha::date::text, 'transaccionId', p.transaccion_id) ORDER BY p.fecha, p.id)
         FROM deuda_pagos p WHERE p.deuda_id = deudas.id), '[]') AS "historialPagos"
     FROM deudas WHERE usuario_id = $1 ORDER BY dia_pago ASC;`,
    [req.usuario.id]
  );
  res.json(rows);
});

router.post('/', async (req, res) => {
  const { nombre, tipo, categoria, moneda, monto, montoTotal, tipoPago, diaPago, recordatorioDias, activa, notas } = req.body;
  exigirMonto(monto, 'El monto mensual');
  const { rows } = await pool.query(
    `INSERT INTO deudas (usuario_id, nombre, tipo, categoria, moneda, monto, monto_total, tipo_pago, dia_pago, recordatorio_dias, activa, notas, creado_en)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING ${SELECT_FIELDS};`,
    [req.usuario.id, nombre, tipo, categoria || null, moneda, monto, montoTotal || null, tipoPago || 'fijo', diaPago, recordatorioDias ?? 3, activa !== false, notas || null, hoyBogota()]
  );
  res.status(201).json({ ...rows[0], historialPagos: [] });
});

router.put('/:id', async (req, res) => {
  const { nombre, tipo, categoria, moneda, monto, montoTotal, montoPagado, tipoPago, diaPago, recordatorioDias, activa, notas } = req.body;
  exigirMonto(monto, 'El monto mensual');
  const { rows } = await pool.query(
    `UPDATE deudas SET nombre=$1, tipo=$2, categoria=$3, moneda=$4, monto=$5, monto_total=$6, monto_pagado=COALESCE($7, monto_pagado),
       tipo_pago=$8, dia_pago=$9, recordatorio_dias=$10, activa=$11, notas=$12
     WHERE id=$13 AND usuario_id=$14 RETURNING ${SELECT_FIELDS};`,
    [nombre, tipo, categoria || null, moneda, monto, montoTotal || null, montoPagado ?? null, tipoPago || 'fijo', diaPago, recordatorioDias ?? 3, activa !== false, notas || null, req.params.id, req.usuario.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Deuda no encontrada' });
  res.json(rows[0]);
});

// Marca el pago que TÚ le haces a la plataforma (Spotify, Netflix, etc.).
// Por defecto crea el gasto correspondiente en Transacciones y resta el saldo
// de la cuenta elegida. Si `soloRegistro` es true, solo actualiza el contador
// de la deuda (sin tocar cuentas ni transacciones) — para pagos que ya se
// hicieron antes de tener esta opción, o que ya están reflejados en el saldo.
router.post('/:id/pago', async (req, res) => {
  const { monto, cuentaId, soloRegistro } = req.body;
  const fecha = req.body.fecha || hoyBogota();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    exigirMonto(monto);

    const deuda = await client.query(`SELECT * FROM deudas WHERE id=$1 AND usuario_id=$2;`, [req.params.id, req.usuario.id]);
    if (!deuda.rows[0]) throw new Error('Deuda no encontrada');
    const concepto = deuda.rows[0].tipo === 'deuda' ? 'Pago de deuda' : 'Pago de suscripción';

    let transaccionId = null;
    if (!soloRegistro) {
      await exigirCuenta(client, cuentaId, req.usuario.id, deuda.rows[0].moneda);
      transaccionId = await registrarMovimiento(client, req.usuario.id, {
        cuentaId, entra: false, monto, categoria: 'servicios', descripcion: `${concepto} — ${deuda.rows[0].nombre}`, fecha
      });
    }

    await client.query(
      `INSERT INTO deuda_pagos (deuda_id, monto, cuenta_id, transaccion_id, fecha)
       VALUES ($1,$2,$3,$4,$5);`,
      [req.params.id, monto, soloRegistro ? null : cuentaId, transaccionId, fecha]
    );

    const { rows } = await client.query(
      `UPDATE deudas SET monto_pagado = monto_pagado + $1 WHERE id=$2 AND usuario_id=$3 RETURNING ${SELECT_FIELDS};`,
      [monto, req.params.id, req.usuario.id]
    );

    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    responderError(res, e);
  } finally {
    client.release();
  }
});

// Deshace un pago que solo quedó como registro; los demás se deshacen al eliminar su transacción.
router.delete('/pagos/:id', async (req, res) => {
  await enTransaccion(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM deuda_pagos p USING deudas d WHERE p.id=$1 AND p.transaccion_id IS NULL
         AND d.id = p.deuda_id AND d.usuario_id=$2 RETURNING p.deuda_id, p.monto;`,
      [req.params.id, req.usuario.id]
    );
    if (!rows[0]) throw noEncontrado('Pago no encontrado');
    await client.query(`UPDATE deudas SET monto_pagado = monto_pagado - $1 WHERE id=$2;`, [rows[0].monto, rows[0].deuda_id]);
  });
  res.status(204).end();
});

// Borra la deuda con sus miembros y pagos; las transacciones generadas se conservan.
router.delete('/:id', async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const deuda = await client.query(`SELECT id FROM deudas WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [req.params.id, req.usuario.id]);
    if (!deuda.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Deuda no encontrada' });
    }
    const id = deuda.rows[0].id;
    await client.query(`DELETE FROM pagos_miembro WHERE miembro_id IN (SELECT id FROM miembros_suscripcion WHERE deuda_id=$1);`, [id]);
    await client.query(`DELETE FROM miembros_suscripcion WHERE deuda_id=$1;`, [id]);
    await client.query(`DELETE FROM deuda_pagos WHERE deuda_id=$1;`, [id]);
    await client.query(`DELETE FROM deudas WHERE id=$1 AND usuario_id=$2;`, [id, req.usuario.id]);
    await client.query('COMMIT');
    res.status(204).end();
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    responderError(res, e);
  } finally {
    client.release();
  }
});

module.exports = router;
