// Comprobación pública tras el despliegue. No introduce credenciales ni escribe datos.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const site = 'https://creaempresa-mentorias-inacap.netlify.app/';
const expected = await readFile('netlify-dist/index.html', 'utf8');
// Netlify puede añadir su insignia y comentarios al HTML de producción.
const assets = (html) =>
  [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g)]
    .map((match) => match[1])
    .sort((left, right) => left.localeCompare(right));
const version = assets(expected);
assert.ok(version.some((asset) => asset.endsWith('.js')));
assert.ok(version.some((asset) => asset.endsWith('.css')));
const browser = await chromium.launch({ channel: 'chrome' });
try {
  const context = await browser.newContext();
  const page = await context.newPage();
  const login = page.getByRole('button', { name: 'Ingresar', exact: true });
  const first = await page.goto(site, { waitUntil: 'domcontentloaded' });
  assert.equal(first.status(), 200);
  assert.deepEqual(
    assets(await first.text()),
    version,
    'Netlify sirve una versión distinta',
  );
  await login.waitFor({ state: 'visible' });
  console.log('Chrome cargó el acceso de la versión publicada.');
  await page.waitForFunction(() => Boolean(navigator.serviceWorker.controller));
  const cached = await page.evaluate(async () => {
    const name = (await caches.keys()).find((key) =>
      key.startsWith('crea-empresa-interfaz-'),
    );
    const files = await (await caches.open(name)).keys();
    return files.map((file) => file.url);
  });
  for (const file of cached) {
    assert.equal(new URL(file).origin, new URL(site).origin);
    assert.match(
      new URL(file).pathname,
      /^\/(index\.html|logoinacap\.png|fonts\/manrope-latin\.woff2|assets\/[\w.-]+\.(js|css))$/,
    );
  }
  assert.ok(cached.some((file) => file.includes('/assets/exceljs')));
  await context.setOffline(true);
  const second = await page.reload({ waitUntil: 'domcontentloaded' });
  assert.ok(second.fromServiceWorker());
  assert.deepEqual(assets(await second.text()), version);
  await login.waitFor({ state: 'visible' });
  console.log(
    'La interfaz volvió a abrir sin red. La caché solo contiene recursos públicos.',
  );
  await context.setOffline(false);
  const restored = await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(restored.status(), 200);
  await login.waitFor({ state: 'visible' });
  console.log('El acceso se mantuvo disponible al recuperar la conexión.');
} finally {
  await browser.close();
}
