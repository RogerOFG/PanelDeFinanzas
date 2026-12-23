const pool = require('../db');
const { crearRouter, exigirMonto, exigirCuenta, registrarMovimiento, noEncontrado, hoyBogota } = require('../util');
const { centavos } = require('../extracto');
const { enTransaccion } = pool;
const router = crearRouter();

const METAS = `
  SELECT m.id, m.nombre, m.moneda, m.monto_objetivo AS "montoObjetivo", m.monto_actual AS "montoActual",
    m.fecha_limite AS "fechaLimite", m.cuenta_id AS "cuentaId", m.completada,
    COALESCE((SELECT json_agg(json_build_object('id', a.id, 'monto', a.monto, 'fecha', a.fecha::text,
      'cuentaId', a.cuenta_id, 'transaccionId', a.transaccion_id) ORDER BY a.fecha, a.id)
      FROM meta_aportes a WHERE a.meta_id = m.id), '[]') AS aportes
  FROM metas_ahorro m`;

// Agrega `montoApartado`: lo que salió de tus cuentas hacia la meta y no ha vuelto, así que no está en
// ningún saldo. Lo demás (lo que llevabas al crearla y los aportes de solo registro) nunca estuvo en ellas.
// Un retiro a una cuenta devuelve primero lo apartado; uno de solo registro gasta primero lo demás.
function conApartado(m) {
  let ahorrado = m.montoActual - m.aportes.reduce((s, a) => s + a.monto, 0);
  let apartado = 0;
  for (const a of [...m.aportes].sort((x, y) => x.id - y.id)) {
    ahorrado += a.monto;
    if (a.transaccionId) apartado += a.monto;
    apartado = Math.max(0, Math.min(apartado, ahorrado));
  }
  return { ...m, montoApartado: centavos(apartado) };
}

async function leerMeta(db, id) {
  const { rows } = await db.query(`${METAS} WHERE m.id=$1;`, [id]);
  return conApartado(rows[0]);
}

async function bloquearMeta(client, id, usuarioId) {
  const { rows } = await client.query(`SELECT id FROM metas_ahorro WHERE id=$1 AND usuario_id=$2 FOR UPDATE;`, [id, usuarioId]);
  if (!rows[0]) throw noEncontrado('Meta no encontrada');
  return leerMeta(client, id);
}

// Suma (o resta) a lo ahorrado y recalcula si la meta quedó completa.
async function sumarAMeta(client, id, monto) {
  const { rows } = await client.query(
    `UPDATE metas_ahorro SET monto_actual = monto_actual + $1, completada = (monto_actual + $1) >= monto_objetivo
     WHERE id=$2 RETURNING monto_actual;`,
    [monto, id]
  );
  if (rows[0] && rows[0].monto_actual < 0) throw new Error('Ese dinero ya se retiró de la meta: elimina primero el retiro');
}

router.get('/', async (req, res) => {
  const { rows } = await pool.query(`${METAS} WHERE m.usuario_id = $1 ORDER BY m.created_at DESC;`, [req.usuario.id]);
  res.json(rows.map(conApartado));
});

router.post('/', async (req, res) => {
  const { nombre, moneda, montoObjetivo, montoActual, fechaLimite, cuentaId } = req.body;
  exigirMonto(montoObjetivo, 'El monto objetivo');
  if (cuentaId) await exigirCuenta(pool, cuentaId, req.usuario.id, moneda);
  const actual = Number(montoActual) || 0;
  const { rows } = await pool.query(
    `INSERT INTO metas_ahorro (usuario_id, nombre, moneda, monto_objetivo, monto_actual, fecha_limite, cuenta_id, completada, prioridad)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,1) RETURNING id;`,
    [req.usuario.id, nombre, moneda, montoObjetivo, actual, fechaLimite || null, cuentaId || null, actual >= montoObjetivo]
  );
  res.status(201).json(await leerMeta(pool, rows[0].id));
});

router.put('/:id', async (req, res) => {
  const { nombre, moneda, montoObjetivo, montoActual, fechaLimite, cuentaId } = req.body;
  exigirMonto(montoObjetivo, 'El monto objetivo');
  res.json(await enTransaccion(async (client) => {
    const m = await bloquearMeta(client, req.params.id, req.usuario.id);
    if (cuentaId) await exigirCuenta(client, cuentaId, req.usuario.id, moneda);
    if (moneda !== m.moneda && m.montoApartado > 0) throw new Error('No puedes cambiar la moneda: la meta tiene dinero que salió de tus cuentas');
    const actual = montoActual == null ? m.montoActual : Number(montoActual);
    if (!(actual >= m.montoApartado)) throw new Error('Lo ahorrado no puede ser menos de lo que salió de tus cuentas. Usa Retirar');
    await client.query(
      `UPDATE metas_ahorro SET nombre=$1, moneda=$2, monto_objetivo=$3, monto_actual=$4, fecha_limite=$5, cuenta_id=$6, completada=$7 WHERE id=$8;`,
      [nombre, moneda, montoObjetivo, actual, fechaLimite || null, cuentaId || null, actual >= montoObjetivo, m.id]
    );
    return leerMeta(client, m.id);
  }));
});

// Aportar saca el dinero de una cuenta; retirar lo devuelve. Con `soloRegistro` solo cambia
// lo ahorrado, para dinero que nunca estuvo en una cuenta de la app.
const mover = (esAporte) => async (req, res) => {
  const { cuentaId, soloRegistro } = req.body;
  const fecha = req.body.fecha || hoyBogota();
  const monto = exigirMonto(req.body.monto);
  res.status(201).json(await enTransaccion(async (client) => {
    const m = await bloquearMeta(client, req.params.id, req.usuario.id);
    if (!esAporte && monto > m.montoActual) throw new Error('No puedes retirar más de lo que has ahorrado');

    let transaccionId = null;
    if (!soloRegistro) {
      await exigirCuenta(client, cuentaId, req.usuario.id, m.moneda);
      transaccionId = await registrarMovimiento(client, req.usuario.id, {
        cuentaId, entra: !esAporte, monto, categoria: 'ahorro', descripcion: `${esAporte ? 'Aporte a' : 'Retiro de'} meta — ${m.nombre}`, fecha
      });
    }
    await client.query(
      `INSERT INTO meta_aportes (meta_id, monto, cuenta_id, transaccion_id, fecha) VALUES ($1,$2,$3,$4,$5);`,
      [m.id, esAporte ? monto : -monto, soloRegistro ? null : cuentaId, transaccionId, fecha]
    );
    await sumarAMeta(client, m.id, esAporte ? monto : -monto);
    return leerMeta(client, m.id);
  }));
};
router.post('/:id/aporte', mover(true));
router.post('/:id/retiro', mover(false));

// Deshace un aporte o retiro que solo quedó como registro; los demás se deshacen al eliminar su transacción.
router.delete('/aportes/:id', async (req, res) => {
  await enTransaccion(async (client) => {
    const { rows } = await client.query(
      `DELETE FROM meta_aportes a USING metas_ahorro m WHERE a.id=$1 AND a.transaccion_id IS NULL
         AND m.id = a.meta_id AND m.usuario_id=$2 RETURNING a.meta_id, a.monto;`,
      [req.params.id, req.usuario.id]
    );
    if (!rows[0]) throw noEncontrado('Aporte no encontrado');
    await sumarAMeta(client, rows[0].meta_id, -rows[0].monto);
  });
  res.status(204).end();
});

// Con `?cuentaId=` devuelve a esa cuenta lo que había salido de las cuentas hacia la meta.
router.delete('/:id', async (req, res) => {
  await enTransaccion(async (client) => {
    const m = await bloquearMeta(client, req.params.id, req.usuario.id);
    if (req.query.cuentaId && m.montoApartado > 0) {
      await exigirCuenta(client, req.query.cuentaId, req.usuario.id, m.moneda);
      await registrarMovimiento(client, req.usuario.id, {
        cuentaId: req.query.cuentaId, entra: true, monto: m.montoApartado, categoria: 'ahorro', descripcion: `Devolución de meta — ${m.nombre}`
      });
    }
    await client.query(`DELETE FROM metas_ahorro WHERE id=$1;`, [m.id]);
  });
  res.status(204).end();
});

module.exports = router;
module.exports.sumarAMeta = sumarAMeta;
