import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import ExcelJS from 'exceljs';
import { getDashboard } from '../lib/mentorias/dashboard.ts';
import { validateFile } from '../lib/mentorias/access.ts';
import {
  buildReportSheets,
  DEFAULT_REPORT_OPTIONS,
} from '../lib/mentorias/report-model.ts';
import { populateReportWorkbook } from '../lib/mentorias/report-workbook.ts';

const uid = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const day = '2026-12-15';
const logo = await readFile(
  new URL('../public/logoinacap.png', import.meta.url),
);

async function workbook(sheets, filename) {
  const book = new ExcelJS.Workbook();
  populateReportWorkbook(
    book,
    sheets,
    'data:image/png;base64,' + logo.toString('base64'),
    day,
    true,
  );
  const data = await book.xlsx.writeBuffer();
  if (process.env.TEST_REPORT_DIR)
    await writeFile(join(process.env.TEST_REPORT_DIR, filename), data);
  const read = new ExcelJS.Workbook();
  await read.xlsx.load(data);
  return read;
}

// Exercise both migrations in an isolated PostgreSQL engine. Auth identities and
// Storage metadata are fixtures. No network calls or production writes.
await test('Seguimiento de una mentoría desde el alta hasta el Excel', async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`create role anon; create role authenticated; create schema auth; create schema storage;
    create table auth.users(id uuid primary key,email text,encrypted_password text,raw_app_meta_data jsonb default '{}',raw_user_meta_data jsonb default '{}');
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth,public,storage to authenticated,anon;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text,metadata jsonb);
    alter table storage.objects enable row level security;grant select,insert on storage.objects to authenticated;`);
  for (const f of [
    '202611180001_mentorias.sql',
    '202611200001_person_accounts.sql',
  ])
    await db.exec(
      await readFile(
        new URL('../supabase/migrations/' + f, import.meta.url),
        'utf8',
      ),
    );
  await db.exec(`insert into auth.users(id,email) values('${uid(1)}','admin@example.test');
    insert into app_profiles(id,role) values('${uid(1)}','Administrador');`);
  const as = async (n) =>
    db.exec(
      `reset role; set role authenticated; select set_config('request.jwt.claim.sub','${uid(n)}',false)`,
    );
  const load = async () =>
    (await db.query('select get_workspace() as w')).rows[0].w;
  const save = (commands) =>
    db.query('select save_changes($1)', [JSON.stringify(commands)]);
  const prepare = (n, kind, name, email) =>
    db.query('select prepare_person_account($1,$2,$3) as p', [
      uid(n),
      kind,
      JSON.stringify({
        name,
        email,
        phone: '',
        expertise: 'Costos',
        venture: 'Taller',
      }),
    ]);
  await t.test(
    'CP01 | Alta, vínculo, primer ingreso y duplicado',
    async (t) => {
      for (const [id, kind, name] of [
        [2, 'mentors', 'Camila Torres'],
        [3, 'mentees', 'Diego Valdés'],
        [4, 'mentors', 'Ana Rojas'],
        [5, 'mentees', 'Bruno Vega'],
      ]) {
        await as(1);
        const email = 'perfil' + id + '@example.test';
        const req = (await prepare(id + 10, kind, name, email)).rows[0].p;
        await db.exec('reset role');
        await db.query(
          'insert into auth.users(id,email,encrypted_password,raw_app_meta_data) values($1,$2,$3,$4)',
          [uid(id), email, 'initial-hash', { program_request: req.id }],
        );
        await as(id);
        assert.equal(
          (await db.query('select get_account_access() as a')).rows[0].a
            .mustChangePassword,
          true,
        );
        await assert.rejects(load(), /sin acceso/);
        await db.exec(
          `reset role;update auth.users set encrypted_password='new-hash' where id='${uid(id)}'`,
        );
        await as(id);
        assert.equal(
          (await load())[kind === 'mentors' ? 'mentorId' : 'menteeId'],
          uid(id + 10),
        );
      }
      await as(1);
      await assert.rejects(
        prepare(23, 'mentors', 'Otro nombre', 'perfil2@example.test'),
        /ya tiene una cuenta/,
      );
      assert.equal((await load()).state.mentors.length, 2);
      t.diagnostic(
        '4 cuentas vinculadas. Se exigió el cambio inicial y se rechazó el correo repetido.',
      );
    },
  );
  const first = async () =>
    (await load()).state.mentorships.find((m) => m.id === uid(30));
  const update = (s, patch) =>
    save([{ entity: 'sessions', id: s.id, version: s.version, patch }]);
  await t.test('CP02 | Asignar y volver a consultar la ficha', async (t) => {
    await as(1);
    await save(
      [30, 31].map((n, i) => ({
        entity: 'mentorships',
        id: uid(n),
        version: null,
        patch: {
          mentorId: uid(12 + 2 * i),
          menteeId: uid(13 + 2 * i),
          status: 'En proceso',
        },
      })),
    );
    const state = (await load()).state;
    assert.equal(state.mentorships.length, 2);
    assert.equal(getDashboard(state, day).completedSessions, 0);
    for (const m of state.mentorships)
      assert.deepEqual(
        m.sessions.map((s) => s.number),
        [1, 2, 3, 4, 5, 6],
      );
    assert.equal((await first()).menteeId, uid(13));
    assert.equal((await first()).mentorId, uid(12));
    t.diagnostic(
      'Dos asignaciones independientes. Ficha inicial con 0/6 sesiones realizadas.',
    );
  });
  const done = {
    date: day,
    status: 'Realizada',
    summary: 'Revisamos costos y acordamos cotizar insumos.',
  };
  await t.test(
    'CP03 | Rechazar el resumen vacío y guardar la sesión válida',
    async (t) => {
      await as(2);
      const [s] = (await first()).sessions;
      await assert.rejects(
        update(s, { ...done, summary: '' }),
        /check constraint/,
      );
      assert.equal((await first()).sessions[0].status, 'Pendiente');
      await update(s, done);
      const m = await first();
      assert.equal(m.sessions[0].summary, done.summary);
      assert.equal(m.sessions[0].date, day);
      assert.equal(
        m.sessions.filter((s) => s.status === 'Realizada').length,
        1,
      );
      t.diagnostic(
        'Sin acuerdos se conservó 0/6. Con fecha y resumen, la consulta devolvió 1/6.',
      );
    },
  );
  await t.test(
    'CP04 | Evidencias admitidas y rechazo de reemplazo de 6 MiB',
    async (t) => {
      await as(2);
      const patch = {};
      for (const [kind, type, name, header] of [
        [
          'photo',
          'image/jpeg',
          'taller.jpg',
          Buffer.from([255, 216, 255, 224]),
        ],
        [
          'document',
          'application/pdf',
          'acuerdos.pdf',
          Buffer.from('%PDF-1.7'),
        ],
      ]) {
        const size = 1024 * 1024;
        const file = new File(
          [header, Buffer.alloc(size - header.length)],
          name,
          { type },
        );
        await validateFile(file, kind);
        const path = 'sessions/' + uid(30) + '/1/' + name;
        await db.query(
          'insert into storage.objects(bucket_id,name,metadata) values($1,$2,$3)',
          ['mentorias-private', path, { size, mimetype: type }],
        );
        patch[kind] = { name, type, path, size };
      }
      await update((await first()).sessions[0], patch);
      const large = new File(
        ['%PDF-1.7', Buffer.alloc(6 * 1024 * 1024 - 8)],
        'grande.pdf',
        { type: 'application/pdf' },
      );
      await assert.rejects(validateFile(large, 'document'), /5 MB/);
      const s = (await first()).sessions[0];
      assert.equal(s.photo.name, 'taller.jpg');
      assert.equal(s.document.name, 'acuerdos.pdf');
      t.diagnostic(
        'Firmas y metadatos de JPG y PDF de 1 MiB aceptados. PDF de 6 MiB rechazado. Ambos nombres se conservaron.',
      );
    },
  );
  await t.test(
    'CP05 | Consulta del participante y aislamiento por rol',
    async (t) => {
      await as(3);
      const m = await first();
      assert.equal(m.sessions[0].summary, done.summary);
      await assert.rejects(update(m.sessions[0], { summary: 'Otro acuerdo' }));
      await as(4);
      assert.equal(await first(), undefined);
      assert.equal((await load()).state.mentorships.length, 1);
      await db.exec('reset role; set role anon');
      await assert.rejects(load(), /permission denied/);
      await as(2);
      assert.equal((await first()).sessions[0].summary, done.summary);
      t.diagnostic(
        'Participante sin escritura. Segundo mentor sin acceso a la primera ficha. Consulta anónima denegada.',
      );
    },
  );
  await t.test(
    'CP06 | Comparar el panel, la vista previa y el XLSX',
    async (t) => {
      await as(2);
      const scope = (await load()).state;
      const sheets = buildReportSheets(scope, {
        ...DEFAULT_REPORT_OPTIONS,
        summary: false,
        mentors: false,
        mentees: false,
        mentorships: false,
      });
      const personal = await workbook(sheets, 'Sesiones_mentor.xlsx');
      assert.deepEqual(
        personal.worksheets.map((s) => s.name),
        ['Sesiones'],
      );
      const sheet = personal.worksheets[0];
      assert.equal(sheet.getImages().length, 1);
      const rows = [];
      sheet.eachRow((r) => {
        if (r.getCell(2).value === 'Camila Torres')
          rows.push(r.values.slice(1));
      });
      assert.equal(rows.length, 6);
      assert.doesNotMatch(
        JSON.stringify(sheet.getSheetValues()),
        /Ana Rojas|Bruno Vega/,
      );
      assert.equal(rows[0][6], done.summary);
      assert.deepEqual(
        rows.map((r) => r[5]),
        sheets[0].tables[0].rows.map((r) => r[5]),
      );
      t.diagnostic(
        'Excel del mentor: una hoja, logo, seis filas y ningún participante ajeno.',
      );
      await as(1);
      assert.equal(
        getDashboard((await load()).state, day).completedSessions,
        1,
      );
      const other = (await load()).state.mentorships.find(
        (m) => m.id === uid(31),
      );
      await update(other.sessions[0], done);
      await save([
        {
          entity: 'mentorships',
          id: other.id,
          version: other.version,
          patch: { status: 'No corresponde' },
        },
      ]);
      const final = (await load()).state;
      const panel = getDashboard(final, day);
      const preview = buildReportSheets(final, DEFAULT_REPORT_OPTIONS);
      const result = await workbook(preview, 'Resumen_programa.xlsx');
      const row = result
        .getWorksheet('Resumen')
        .getSheetValues()
        .find((r) => r?.[1] === 'Sesiones realizadas');
      const displayed = preview[0].tables[0].rows.find(
        (r) => r[0] === 'Sesiones realizadas',
      )[1];
      t.diagnostic(
        'Una mentoría en proceso y una en «No corresponde», con una sesión realizada cada una.',
      );
      t.diagnostic(
        'Panel: ' +
          panel.completedSessions +
          ' | Vista previa: ' +
          displayed +
          ' | Excel: ' +
          row[2],
      );
      assert.equal(panel.completedSessions, 1);
      assert.equal(row[2], displayed);
      assert.equal(
        row[2],
        panel.completedSessions,
        'El resumen debe contar las mismas sesiones que el panel',
      );
      assert.equal(
        preview.find((s) => s.key === 'sessions').tables[0].rows.length,
        12,
      );
    },
  );
});
