// Tests des Webservers: gepackte Dateien, 304 statt erneutem Laden und
// Vorlade-Hinweise, die zu den echten Importen passen. Ausführen: npm test

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { staticHandler } from '../scripts/serve.mjs';

test('Webserver packt, spart erneutes Laden und nennt der Seite alle Module', async () => {
  const web = createServer(staticHandler);
  await new Promise(ok => web.listen(0, '127.0.0.1', ok));
  const get = (path, headers = {}) => fetch(`http://127.0.0.1:${web.address().port}/${path}`, { headers });
  try {
    const js = await get('src/client/online.js');
    assert.equal(js.headers.get('content-encoding'), 'gzip');
    assert.match(await js.text(), /SPIELSCHLEIFE/);
    assert.equal((await get('src/client/online.js', { 'accept-encoding': 'identity' })).headers.get('content-encoding'), null);
    const again = await get('src/client/online.js', { 'if-none-match': js.headers.get('etag') });
    assert.equal(again.status, 304);

    for (const page of ['online.html', 'index.html', 'beobachter.html']) {
      const html = await (await get(page)).text();
      const links = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map(m => m[1]);
      assert.ok(links.some(l => /^v\/\w+\/src\/client\/renderer3d\.js$/.test(l)) && links.some(l => l.includes('three.module.js')), page);
      assert.ok(html.indexOf('modulepreload') > html.indexOf('importmap'), 'erst die Import-Map');
      for (const l of [...links.filter(l => !l.includes('://')), html.match(/href="(v\/[^"]+\.css)"/)[1]]) {
        const r = await get(l);
        assert.equal(r.status, 200, l);
        assert.match(r.headers.get('cache-control'), /immutable/, l);
      }
    }
    // Unbekannter Stand (Server neu gestartet, Datei geändert): ausliefern, aber nicht für immer behalten
    const old = await get('v/0123456789ab/src/client/online.js');
    assert.equal(old.status, 200); assert.equal(old.headers.get('cache-control'), 'no-cache');
    assert.equal((await get('v/0123456789ab/server/index.mjs')).status, 403);
    for (const secret of ['server/index.mjs', '.env', 'node_modules/ws/package.json']) assert.equal((await get(secret)).status, 403);
    assert.equal((await get('gibtsnicht.js')).status, 404);
  } finally { web.close(); web.closeAllConnections(); }
});
