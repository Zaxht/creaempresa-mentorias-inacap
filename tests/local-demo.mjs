// Adaptador temporal para probar la interfaz con datos ficticios sin usar la nube.
// Este archivo se ejecuta solo desde Node. No se importa en la aplicación.
import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'vite';
import { PGlite } from '@electric-sql/pglite';
import { createPerson } from '../supabase/functions/create-person/index.ts';
import { validateFile } from '../lib/mentorias/access.ts';

const host = '127.0.0.1';
const port = 4184;
const origin = 'http://' + host + ':' + port;
const db = new PGlite();
const sessions = new Map();
const objects = new Map();
const links = new Map();
const password = randomBytes(9).toString('hex');
const hash = (password, id) => scryptSync(password, id, 32).toString('hex');
const query = async (sql, values = []) => (await db.query(sql, values)).rows[0];
const json = (data, status = 200) => Response.json(data, { status });
const asUser = async (id) => {
  await db.exec('reset role; set role authenticated');
  await query("select set_config('request.jwt.claim.sub',$1,false)", [id]);
};

await db.exec(`create role anon;create role authenticated;create schema auth;create schema storage;
  create table auth.users(id uuid primary key,email text unique,encrypted_password text,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}');
  create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
  grant usage on schema auth,public,storage to authenticated,anon;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
  create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text unique,metadata jsonb);
  alter table storage.objects enable row level security;grant select,insert on storage.objects to authenticated;`);
for (const name of [
  '202611180001_mentorias.sql',
  '202611200001_person_accounts.sql',
])
  await db.exec(
    await readFile(
      new URL('../supabase/migrations/' + name, import.meta.url),
      'utf8',
    ),
  );

async function insertIdentity(email, pass, metadata = {}) {
  const id = randomUUID();
  await db.exec('reset role');
  await query(
    'insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values($1,$2,$3,$4)',
    [id, email, hash(pass, id), metadata],
  );
  return id;
}
const admin = await insertIdentity('admin@demo.example.com', password);
await query("insert into app_profiles(id,role) values($1,'Administrador')", [
  admin,
]);

// Llamadas internas usadas por create-person. No se ofrece una ruta de alta de Auth al navegador.
async function identityAdapter(url, init) {
  const body = JSON.parse(init.body);
  try {
    if (url.endsWith('/prepare_person_account')) {
      const data = await query(
        'select prepare_person_account($1,$2,$3) as result',
        [body.request_id, body.person_kind, body.details],
      );
      return json(data.result);
    }
    if (url.endsWith('/admin/users')) {
      const id = await insertIdentity(
        body.email,
        body.password,
        body.app_metadata,
      );
      await asUser(admin);
      return json({ id });
    }
    if (url.endsWith('/finish_person_account')) {
      await query('select finish_person_account($1)', [body.request_id]);
      return json({});
    }
    return json({}, 404);
  } catch (e) {
    return json({ code: e.code, message: e.message }, 400);
  }
}
async function provision(raw) {
  return createPerson(
    new Request(origin + '/functions/v1/create-person', {
      method: 'POST',
      headers: { authorization: 'Bearer local' },
      body: raw,
    }),
    { url: origin, anonKey: 'local', serviceKey: 'local' },
    identityAdapter,
  );
}
const save = (commands) =>
  query('select save_changes($1)', [JSON.stringify(commands)]);
const load = async () =>
  (await query('select get_workspace() as result')).result;
async function example(kind, name, part, venture) {
  await asUser(admin);
  const id = randomUUID();
  const result = await provision(
    JSON.stringify({
      kind,
      id,
      password,
      details: {
        name,
        email: part + '@demo.example.com',
        venture,
        expertise: 'Finanzas, Costos',
        phone: '',
      },
    }),
  );
  if (!result.ok)
    throw new Error('No se pudo preparar la ficha: ' + (await result.text()));
  await db.exec('reset role');
  // Las personas iniciales representan cuentas que ya completaron el primer ingreso.
  await query(
    'update app_profiles set must_change_password=false where id=(select user_id from person_accounts where id=$1)',
    [id],
  );
  return id;
}
const pair1 = [
  await example('mentors', 'Camila Torres', 'mentor'),
  await example('mentees', 'Diego Valdés', 'participante', 'Taller Roble'),
];
const pair2 = [
  await example('mentors', 'Ana Rojas', 'asesora'),
  await example('mentees', 'Bruno Vega', 'emprendedor', 'Huerto del Valle'),
];
await asUser(admin);
await save(
  [pair1, pair2].map(([mentorId, menteeId], i) => ({
    entity: 'mentorships',
    id: randomUUID(),
    version: null,
    patch: {
      mentorId,
      menteeId,
      status: 'En proceso',
      month: 'Diciembre',
      goal: i
        ? 'Revisar la venta en ferias.'
        : 'Ordenar los costos por pedido y definir un precio de venta.',
      service: 'Mentoría administrativa y financiera',
    },
  })),
);
const [, other] = (await load()).state.mentorships;
await save([
  {
    entity: 'sessions',
    id: other.sessions[0].id,
    version: 0,
    patch: {
      date: '2026-12-14',
      status: 'Realizada',
      summary: 'Revisamos la venta de temporada.',
    },
  },
]);
await save([
  {
    entity: 'mentorships',
    id: other.id,
    version: other.version,
    patch: { status: 'No corresponde' },
  },
]);
await db.exec('reset role');
const bucket = '/storage/v1/object/mentorias-private/';
const sign = '/storage/v1/object/sign/mentorias-private/';

async function handle(req, path, raw) {
  const token = req.headers.authorization?.replace(/^Bearer /, '');
  const parse = () => JSON.parse(raw.toString('utf8') || '{}');
  if (path === '/api/config')
    return json({ configured: true, url: origin, key: 'local-demo' });
  if (path.startsWith('/storage/v1/local/')) {
    const link = links.get(path.split('/').pop());
    if (!link || link.exp < Date.now() || !sessions.has(link.token))
      return json({}, 403);
    const f = objects.get(link.path);
    return new Response(f, {
      headers: {
        'content-type': f.type,
        'content-security-policy': "default-src 'none'; sandbox",
      },
    });
  }
  if (path === '/auth/v1/token') {
    const { email, password: pass } = parse();
    const user = await query(
      'select id,email,encrypted_password from auth.users where email=$1',
      [email?.toLowerCase()],
    );
    if (!user || user.encrypted_password !== hash(pass, user.id))
      return json({ message: 'Acceso denegado' }, 400);
    const key = randomUUID();
    const profile = {
      id: user.id,
      email: user.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: {},
      user_metadata: {},
    };
    sessions.set(key, profile);
    return json({
      access_token: key,
      refresh_token: randomUUID(),
      token_type: 'bearer',
      expires_in: 7200,
      user: profile,
    });
  }
  const user = sessions.get(token);
  if (!user) return json({ message: 'Sesión finalizada' }, 401);
  if (path === '/auth/v1/logout') {
    sessions.delete(token);
    return new Response(null, { status: 204 });
  }
  if (path === '/auth/v1/user') {
    if (req.method === 'PUT') {
      const pass = parse().password;
      if (!pass || pass.length < 8)
        return json({ message: 'Clave inválida' }, 400);
      const next = hash(pass, user.id);
      const changed = await query(
        'update auth.users set encrypted_password=$1 where id=$2 and encrypted_password<>$1 returning id',
        [next, user.id],
      );
      if (!changed)
        return json(
          { code: 'same_password', message: 'Usa una clave nueva' },
          422,
        );
    }
    return json(user);
  }
  await asUser(user.id);
  if (path === '/functions/v1/create-person') return provision(raw);
  if (path === '/rest/v1/rpc/get_account_access')
    return json((await query('select get_account_access() as a')).a);
  if (path === '/rest/v1/rpc/get_workspace') return json(await load());
  if (path === '/rest/v1/rpc/save_changes') {
    await save(parse().commands);
    return new Response(null, { status: 204 });
  }
  if (path.startsWith(bucket) && req.method === 'POST') {
    const name = path.slice(bucket.length);
    const form = await new Response(raw, {
      headers: { 'content-type': req.headers['content-type'] },
    }).formData();
    const file = Array.from(form.values()).find((v) => v instanceof File);
    if (!file) return json({}, 400);
    await validateFile(file, name.endsWith('.pdf') ? 'document' : 'photo');
    await query(
      "insert into storage.objects(bucket_id,name,metadata) values('mentorias-private',$1,$2)",
      [name, { size: file.size, mimetype: file.type }],
    );
    objects.set(name, file);
    return json({ Key: 'mentorias-private/' + name, Id: randomUUID() });
  }
  if (path.startsWith(sign)) {
    const name = path.slice(sign.length);
    if (
      !objects.has(name) ||
      !(await query('select id from storage.objects where name=$1', [name]))
    )
      return json({}, 403);
    const key = randomUUID();
    links.set(key, { token, path: name, exp: Date.now() + 900000 });
    return json({ signedURL: '/local/' + key });
  }
  return json({}, 404);
}

// Una sola conexión a PGlite. Nunca se superponen cambios de rol.
let queue = Promise.resolve();
const api = {
  name: 'demo-local',
  enforce: 'pre',
  configureServer(server) {
    server.middlewares.use(async (req, res, next) => {
      if (
        req.headers.host !== host + ':' + port ||
        (req.headers.origin && req.headers.origin !== origin)
      ) {
        res.writeHead(403).end();
        return;
      }
      const path = req.url.split('?')[0];
      if (!/^\/(api|auth|rest|functions|storage)\//.test(path)) return next();
      const chunks = [];
      let size = 0;
      for await (const c of req) {
        size += c.length;
        if (size > 6 * 1024 * 1024) {
          res.writeHead(413).end();
          return;
        }
        chunks.push(c);
      }
      const task = queue.then(async () => {
        try {
          await db.exec('reset role');
          return await handle(req, path, Buffer.concat(chunks));
        } catch (e) {
          return json(
            {
              code: e.code,
              message: e.code === 'P0001' ? e.message : 'Datos no válidos',
            },
            400,
          );
        } finally {
          await db.exec('reset role');
        }
      });
      queue = task.then(
        () => {},
        () => {},
      );
      const result = await task;
      res.writeHead(result.status, {
        'Content-Type':
          result.headers.get('content-type') || 'application/json',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(Buffer.from(await result.arrayBuffer()));
    });
  },
};
const server = await createServer({
  configFile: 'vite.netlify.config.ts',
  plugins: [api],
  server: { host, port, strictPort: true, cors: false, open: false },
});
await server.listen();
console.log('Demostración temporal en ' + origin);
console.log(
  'admin@demo.example.com | mentor@demo.example.com | participante@demo.example.com',
);
console.log('Contraseña temporal de estas cuentas de ejemplo: ' + password);
console.log('Los datos se borran al detener esta demostración con Ctrl+C.');
