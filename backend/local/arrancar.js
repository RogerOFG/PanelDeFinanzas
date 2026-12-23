// Levanta toda la app en este equipo para probarla: base de datos propia, datos inventados y sin login.
// No lee backend/.env ni se conecta a la base real.
//
//   npm run local               abre http://localhost:3000; conserva lo que hiciste la última vez
//   npm run local -- --limpio   borra lo anterior y empieza otra vez con los datos de ejemplo
//   npm run local -- --red      además deja entrar desde el celular conectado a la misma red
//   npm run local -- --abrir    abre el navegador cuando esté lista (así lo usa local.cmd)
const dgram = require('dgram');
const fs = require('fs');
const http = require('http');
const net = require('net');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const { pathToFileURL } = require('url');

const WEB = 3000, API = 4000, BD = 55433; // la app busca el backend en el 4000 cuando está en localhost
const POSTGRES = '19.0.0-beta.20';
const RAIZ = path.resolve(__dirname, '../..');
const CASA = path.join(process.env.LOCALAPPDATA || os.homedir(), 'finbot-local'); // fuera del repositorio y de OneDrive
const DATOS = path.join(CASA, 'base');
const DIRECCION = `http://localhost:${WEB}`;
const opcion = (nombre) => process.argv.includes('--' + nombre);
const esperar = (ms) => new Promise((r) => setTimeout(r, ms));

const ocupado = (puerto) => new Promise((si) => {
  const s = net.connect(puerto, '127.0.0.1', () => { s.destroy(); si(true); });
  s.on('error', () => si(false));
});

// Windows busca `localhost` primero en ::1 y tarda hasta 2 s en ver que ahí no hay nadie: se escucha en los dos.
function atenderIPv6(puerto) {
  net.createServer((s) => {
    const d = net.connect(puerto, '127.0.0.1');
    s.on('error', () => d.destroy());
    d.on('error', () => s.destroy());
    s.pipe(d).pipe(s);
  }).on('error', () => {}).listen(puerto, '::1');
}

// Dirección de este equipo en su red: la que usaría para salir a internet. No envía nada.
const miDireccion = () => new Promise((listo) => {
  const s = dgram.createSocket('udp4');
  s.on('error', () => { s.close(); listo('localhost'); });
  s.connect(53, '8.8.8.8', () => { listo(s.address().address); s.close(); });
});

async function iniciarPostgres() {
  const paquete = path.join(CASA, 'node_modules', 'embedded-postgres', 'dist', 'index.js');
  if (!fs.existsSync(paquete)) {
    console.log('Primera vez: descargando PostgreSQL (unos 110 MB)...');
    fs.writeFileSync(path.join(CASA, 'package.json'), '{ "private": true }');
    execSync(`npm install embedded-postgres@${POSTGRES} --no-audit --no-fund`, { cwd: CASA, stdio: 'inherit' });
  }
  const { default: EmbeddedPostgres } = await import(pathToFileURL(paquete));
  const pg = new EmbeddedPostgres({
    databaseDir: DATOS, user: 'postgres', password: 'postgres', port: BD, persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=127.0.0.1', '-c', 'timezone=UTC'],
    onLog: () => {}, onError: () => {}
  });
  if (!fs.existsSync(path.join(DATOS, 'PG_VERSION'))) await pg.initialise();
  await pg.start();
}

// Se conecta a la base y la crea si no existe. Tras un cierre brusco, Postgres tarda en aceptar conexiones.
async function conectar() {
  const { Client } = require('pg');
  const abrir = async (base) => {
    for (let intento = 1; ; intento++) {
      const c = new Client(`postgresql://postgres:postgres@127.0.0.1:${BD}/${base}`);
      try { await c.connect(); return c; } catch (e) {
        if (e.code === '3D000' || intento === 30) throw e; // 3D000: esa base no existe
        await esperar(500);
      }
    }
  };
  const admin = await abrir('postgres');
  if (opcion('limpio')) await admin.query('DROP DATABASE IF EXISTS finbot WITH (FORCE);');
  const { rows } = await admin.query(`SELECT 1 FROM pg_database WHERE datname='finbot';`);
  if (!rows[0]) await admin.query('CREATE DATABASE finbot;');
  await admin.end();
  const c = await abrir('finbot');
  if (!rows[0]) await c.query(fs.readFileSync(path.join(__dirname, 'esquema.sql'), 'utf8'));
  return c;
}

function iniciarWeb(sesion) {
  const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png' };
  // Solo lo que usa la app: el resto del proyecto (backend/.env, por ejemplo) no se puede pedir.
  const publico = /^\/(index\.html|manifest\.json|sw\.js|(css|js|assets)\/[\w./-]+)$/;
  const servidor = http.createServer((req, res) => {
    let { pathname } = new URL(req.url, 'http://local');
    if (pathname.startsWith('/api/')) { // desde el celular la app pide la API a esta misma dirección
      const p = http.request({ host: '127.0.0.1', port: API, path: req.url, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      p.on('error', () => { res.writeHead(502); res.end(); });
      req.pipe(p);
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const archivo = path.join(RAIZ, pathname);
    if (!publico.test(pathname) || !fs.existsSync(archivo)) { res.writeHead(404); res.end('No existe'); return; }
    let cuerpo = fs.readFileSync(archivo);
    // Entra directo con el usuario de prueba, sin pasar por Google.
    if (pathname === '/index.html') cuerpo = String(cuerpo).replace('<body>', () => `<body><script>localStorage.setItem('finbot_session_v1', ${JSON.stringify(JSON.stringify(sesion))})</script>`);
    res.writeHead(200, { 'Content-Type': tipos[path.extname(archivo)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(cuerpo);
  });
  return new Promise((listo) => servidor.listen(WEB, opcion('red') ? '0.0.0.0' : '127.0.0.1', listo));
}

function abrirNavegador() {
  if (opcion('abrir') && process.platform === 'win32') execSync(`start "" ${DIRECCION}`);
}

async function main() {
  if (await ocupado(WEB)) {
    const pagina = await fetch(DIRECCION).then(r => r.text()).catch(() => '');
    if (!pagina.includes('FinBot')) throw new Error(`otro programa está usando el puerto ${WEB}. Ciérralo y vuelve a intentar`);
    if (opcion('limpio') || opcion('red')) throw new Error('la app ya está abierta. Cierra su ventana y vuelve a intentar');
    console.log(`La app ya estaba abierta en ${DIRECCION}`);
    return abrirNavegador();
  }
  if (await ocupado(API)) throw new Error(`otro programa está usando el puerto ${API}. Ciérralo y vuelve a intentar`);

  fs.mkdirSync(CASA, { recursive: true });
  // Recién cerrada la app, la base tarda un momento en apagarse. Si no se apaga, se usa la que quedó encendida.
  for (let i = 0; i < 10 && await ocupado(BD); i++) await esperar(300);
  if (!await ocupado(BD)) await iniciarPostgres();
  const bd = await conectar();
  process.title = 'FinBot local'; // npm cambia el título de la ventana

  process.chdir(CASA); // dotenv busca .env en la carpeta actual: así nunca carga el de verdad
  Object.assign(process.env, {
    DATABASE_URL: `postgresql://postgres:postgres@127.0.0.1:${BD}/finbot`,
    SESSION_SECRET: 'solo-para-pruebas-en-este-equipo', GOOGLE_CLIENT_ID: '', ALLOWED_EMAILS: '',
    ALLOWED_ORIGIN: '*', HOST: '127.0.0.1', PORT: String(API)
  });
  require('../server');
  while (!await ocupado(API)) await esperar(100);

  const email = 'prueba@local';
  let { rows: [usuario] } = await bd.query(`SELECT id FROM usuarios WHERE email=$1;`, [email]);
  const nuevo = !usuario;
  if (nuevo) ({ rows: [usuario] } = await bd.query(`INSERT INTO usuarios (email, nombre) VALUES ($1, 'Prueba') RETURNING id;`, [email]));
  const token = require('jsonwebtoken').sign({ uid: usuario.id, email }, process.env.SESSION_SECRET, { expiresIn: '30d' });
  if (nuevo) await require('./datos')(`http://127.0.0.1:${API}/api`, token, bd);
  await bd.end();

  await iniciarWeb({ email, name: 'Prueba', picture: '', token, exp: Math.floor(Date.now() / 1000) + 30 * 86400 });
  [WEB, API].forEach(atenderIPv6);
  console.log(`\nFinBot está lista en ${DIRECCION} (datos de prueba)`);
  if (opcion('red')) console.log(`En el celular, conectado al wifi de esta red: http://${await miDireccion()}:${WEB}`);
  console.log('Para apagarla, cierra esta ventana o pulsa Ctrl+C.');
  abrirNavegador();
}

main().catch((e) => {
  console.error('No se pudo iniciar:', e.message);
  process.exit(1);
});
