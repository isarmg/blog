import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { deflateSync } from 'node:zlib';
import { chromium, firefox, expect } from './dependencies.mjs';
import { fixtureVideoBytes, siteMediaKeys } from './browser-fixtures.mjs';

// This script intentionally has no mock, preview server or production fallback.
// test/operations/smoke.sh owns this exact listener and its disposable database/media.
const base = process.env.BLOG_SMOKE_URL;
if (typeof base !== 'string' || !/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(base) || Number(new URL(base).port) > 65535) {
  throw new Error('management-native requires an explicit loopback BLOG_SMOKE_URL and the smoke fixture');
}

function png(marker) {
  function chunk(type, data) {
    const name = Buffer.from(type), bytes = Buffer.concat([name, data]);
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    const size = Buffer.alloc(4), checksum = Buffer.alloc(4);
    size.writeUInt32BE(data.length); checksum.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([size, bytes, checksum]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(1, 0); header.writeUInt32BE(1, 4); header[8] = 8; header[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('tEXt', Buffer.from(`Comment\0${marker}`)),
    chunk('IDAT', deflateSync(Buffer.from([0, 100, 150, 200, 255]))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

const requestedEngines=process.env.BLOG_SMOKE_ENGINES?.split(',')??['chromium','firefox'];
if(!requestedEngines.length||requestedEngines.some(name=>!['chromium','firefox'].includes(name))||new Set(requestedEngines).size!==requestedEngines.length)throw new Error('BLOG_SMOKE_ENGINES must list chromium and/or firefox once');
for (const engine of [chromium, firefox].filter(engine=>requestedEngines.includes(engine.name()))) {
  const browser = await engine.launch({ headless: true });
  const context = await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } });
  const publicContext = await browser.newContext({ locale: 'en-US', reducedMotion: 'reduce' });
  const pendingReceipts = new Map();
  await context.exposeBinding('__blogSmokeReceipt', ({ page }, receipt) => {
    const pending = pendingReceipts.get(page);
    if (receipt.method === pending?.method && receipt.path === pending.path) pending.resolve(receipt);
  });
  // Chromium can dispose of the network body once the page handles a response
  // and navigates. Copy the real body before returning it to the application.
  await context.addInitScript(origin => {
    if (location.origin !== origin || location.pathname !== '/admin') return;
    const fetch = window.fetch.bind(window);
    window.fetch = async (input, options) => {
      const response = await fetch(input, options);
      const method = (options?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
      const url = new URL(response.url, origin);
      if (url.origin === origin && url.pathname.startsWith('/api/v1/content/') && ['POST', 'PUT', 'DELETE'].includes(method)) {
        const body = await response.clone().text().catch(() => null);
        await window.__blogSmokeReceipt({
          method, path: url.pathname, status: response.status,
          requestId: response.headers.get('x-request-id'), body,
        });
      }
      return response;
    };
  }, base);
  const page = await context.newPage(), publicPage = await publicContext.newPage();
  await page.addInitScript(()=>{
    window.__blogSelectEvents=[];
    for(const type of ['pointermove','pointerdown','mousedown','pointerup','mouseup','click','focusin'])document.addEventListener(type,event=>{
      const target=event.target instanceof Element?event.target:null,option=target?.closest('[role=option]'),select=target?.closest('.blog-select');
      if(!select&&!['pointerdown','pointerup','click'].includes(type))return;
      const record={type,tag:target?.tagName,role:target?.getAttribute('role'),id:target?.id,option:option?.getAttribute('data-option-index'),expanded:select?.querySelector('[role=combobox]')?.getAttribute('aria-expanded'),x:event.clientX,y:event.clientY,scrollY,panelScroll:select?.querySelector('[role=listbox]')?.scrollTop,rect:option?.getBoundingClientRect().toJSON(),panel:select?.querySelector('[role=listbox]')?.getBoundingClientRect().toJSON()};
      window.__blogSelectEvents.push(record);if(window.__blogSelectEvents.length>80)window.__blogSelectEvents.shift();
      queueMicrotask(()=>{record.prevented=event.defaultPrevented;record.afterExpanded=select?.querySelector('[role=combobox]')?.getAttribute('aria-expanded');record.native=select?.querySelector('select')?.value;});
    },true);
  });
  const errors = [], receipts = [], cleanupErrors = [];
  page.on('pageerror', error => errors.push(error.message));
  publicPage.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(30_000); publicPage.setDefaultTimeout(30_000);
  const token = `N-${engine.name()}-${Date.now().toString(36)}`;
  const file = { name: `${token}.png`, mimeType: 'image/png', buffer: png(randomUUID()) };
  const own = { note: null, media: null, siteImage: null, siteVideo: null, category: null, label: null, article: null, news: null, link: null };
  let csrf, originalSite, originalLetter, originalFamily, phase = 'fixture guard';

  async function read(path) {
    const response = await context.request.get(`${base}${path}`, { maxRedirects: 0 });
    assert.equal(response.status(), 200, `GET ${path}`);
    return response.json();
  }
  async function cleanup(method, path, body) {
    const response = await context.request.fetch(`${base}${path}`, {
      method, data: body, maxRedirects: 0,
      headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-CSRF-Token': csrf },
    });
    if (![200, 404].includes(response.status())) throw new Error(`cleanup ${method} ${path}: ${response.status()}`);
  }
  async function admin(hash, heading) {
    console.log(JSON.stringify({engine:engine.name(),phase,navigating:hash}));
    await page.goto(`${base}/admin?lang=en#${hash}`);
    assert.equal(new URL(page.url()).origin, base);
    const role = hash === 'new' || hash.startsWith('edit/') ? 'heading' : 'region';
    await page.getByRole(role, { name: heading, exact: true }).waitFor();
  }
  async function captureMutation(target, method, path, action, expected = 200) {
    const operation = `${phase}: ${method} ${path}`;
    assert.ok(!pendingReceipts.has(target), `${operation}: one mutation is already being captured`);
    const receipt = Promise.withResolvers();
    pendingReceipts.set(target, { method, path, resolve: receipt.resolve });
    const timeout = setTimeout(() => receipt.reject(new Error(`${operation}: no response body captured in the browser`)), 30_000);
    try {
      const network = target.waitForResponse(response =>
        response.url() === base + path && response.request().method() === method);
      const [response, captured] = await Promise.all([network, receipt.promise, action()]);
      assert.equal(response.status(), expected, operation);
      assert.equal(captured.status, expected, operation);
      assert.ok(captured.requestId, `${operation}: server response includes a request ID`);
      assert.equal(captured.requestId, await response.headerValue('x-request-id'), operation);
      assert.equal(typeof captured.body, 'string', `${operation}: response body is readable`);
      const value = JSON.parse(captured.body);
      receipts.push({ method, path, status: captured.status });
      return { request: response.request(), value };
    } finally {
      clearTimeout(timeout);
      pendingReceipts.delete(target);
    }
  }
  async function click(method, path, locator, { expected = 200 } = {}) {
    const { request, value } = await captureMutation(page, method, path, () => locator.click(), expected);
    const body = /^\/api\/v1\/content\/(?:categories|labels|family)(?:\/\d+)?$/.test(path) && method !== 'DELETE' ? request.postDataJSON() : null;
    if (/^\/api\/v1\/content\/categories(?:\/\d+)?$/.test(path) && method !== 'DELETE') assert.deepEqual(Object.keys(body).sort(), ['description','name','priority']);
    if (/^\/api\/v1\/content\/labels(?:\/\d+)?$/.test(path) && method !== 'DELETE') assert.deepEqual(Object.keys(body).sort(), ['description','name','sort_id']);
    if (/^\/api\/v1\/content\/family\/\d+$/.test(path) && method === 'PUT') { assert.equal(typeof body.status,'boolean'); assert.equal(Object.hasOwn(body,'id'),false); }
    return value;
  }
  async function chooseFile(locator, payload) {
    const waiting = page.waitForEvent('filechooser');
    await locator.click();
    await (await waiting).setFiles(payload);
  }
  async function chooseOption(label, value) {
    const trigger = page.getByRole('combobox', { name: label, exact: true });
    await page.evaluate(()=>window.__blogSelectEvents=[]);
    await trigger.click();
    await page.getByRole('option', { name: value, exact: true }).click();
    try{await expect(trigger).toContainText(value);}catch(error){
      const diagnostic=await page.evaluate(()=>({events:window.__blogSelectEvents,controls:[...document.querySelectorAll('.blog-select')].map(select=>({label:select.querySelector('[role=combobox]')?.getAttribute('aria-label'),expanded:select.querySelector('[role=combobox]')?.getAttribute('aria-expanded'),value:select.querySelector('select')?.value,options:[...select.querySelectorAll('[role=option]')].map(option=>({label:option.textContent,rect:option.getBoundingClientRect().toJSON()})),panel:select.querySelector('[role=listbox]')?.getBoundingClientRect().toJSON()}))}));
      throw new Error(`${error.message}\nSelect event diagnostic: ${JSON.stringify(diagnostic)}`,{cause:error});
    }
  }
  const noteRow = value => page.getByRole('table', { name: 'Note list', exact: true }).getByRole('row').filter({ hasText: value });
  async function publicNotes(value, visible) {
    const waiting = publicPage.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/notes/page');
    await publicPage.goto(`${base}/jotting?lang=en`);
    assert.equal((await waiting).status(), 200);
    await publicPage.getByText('Smoke author note', { exact: true }).waitFor();
    const entry = publicPage.locator('.wall-card').filter({ hasText: value });
    if (visible) await expect(entry).toBeVisible(); else await expect(entry).toHaveCount(0);
  }

  let failure;
  try {
    assert.equal((await read('/api/v1/health')).application, 'blog');
    // Refuse an unrelated listener even on a loopback port. Never edit the
    // existing fixture articles 1–3, news 1 or note 2.
    assert.equal((await read('/api/v1/articles/1')).article_title, 'Smoke');
    assert.ok((await read('/api/v1/notes/page?size=50')).items.some(item => item.id === 2 && item.content === 'Smoke author note'));
    assert.equal((await read('/api/v1/letter')).recipient, 'Reader');
    await page.goto(`${base}/admin?lang=en`);
    await page.locator('input[name="username"]').fill('admin');
    await page.locator('input[name="password"]').fill('TemporaryPassphrase123');
    const signedIn = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/auth/login' && response.request().method() === 'POST');
    await page.locator('form button[type="submit"]').click();
    assert.equal((await signedIn).status(), 200);
    // Login navigates immediately, so Chromium can discard that page response
    // body. Read the real authenticated session with this context's cookies.
    csrf = (await read('/api/v1/auth/session')).csrf_token;
    assert.equal(typeof csrf, 'string');
    originalSite = await read('/api/v1/content/site'); originalLetter = await read('/api/v1/content/letter');
    assert.ok(!Object.hasOwn(originalSite, 'footer'));
    assert.deepEqual(Object.keys(originalSite.media).sort(), [...siteMediaKeys].sort());
    const families = await read('/api/v1/content/family');
    assert.equal(families.length,1); assert.equal(families[0].man_name,'A'); assert.equal(families[0].woman_name,'B');
    const {id:familyId,...familyBody}=families[0];
    originalFamily={id:familyId,body:{...Object.fromEntries(Object.entries(familyBody).map(([key,value])=>[key,['man_name','woman_name','timing'].includes(key)?value??'':value])),status:familyBody.status===1}};

    phase = 'Love journal repeated saves retain boolean status and input schema';
    await admin('family','Love journal');
    await page.getByLabel('Introduction',{exact:true}).fill(`${token} first family edit`);
    let home=await click('PUT',`/api/v1/content/family/${familyId}`,page.getByRole('button',{name:'Save',exact:true}));
    assert.equal(home.family_info,`${token} first family edit`);
    await expect(page.getByLabel('Introduction',{exact:true})).toHaveValue(`${token} first family edit`);
    await expect(page.getByRole('checkbox',{name:'Show publicly',exact:true})).toBeChecked();
    await page.getByLabel('Introduction',{exact:true}).fill(`${token} second family edit`);
    home=await click('PUT',`/api/v1/content/family/${familyId}`,page.getByRole('button',{name:'Save',exact:true}));
    assert.equal(home.family_info,`${token} second family edit`); assert.equal(home.status,1);
    await cleanup('PUT',`/api/v1/content/family/${familyId}`,originalFamily.body);

    phase = 'Content resources create edit approve and delete';
    await admin('links','Content resources'); await chooseOption('Type','Friend links');
    await page.getByLabel('Title',{exact:true}).fill(`${token} link`);
    await page.getByLabel('Target URL',{exact:true}).fill('https://example.org/');
    await page.getByRole('checkbox',{name:'Show publicly',exact:true}).uncheck();
    own.link=await click('POST','/api/v1/content/links',page.getByRole('button',{name:'Add resource',exact:true}));
    assert.equal(own.link.link_type,'friendUrl'); assert.equal(own.link.status,0);
    const linkRow=()=>page.getByRole('table',{name:'Content resource list',exact:true}).getByRole('row').filter({hasText:`${token} link`});
    await linkRow().getByRole('button',{name:'Edit',exact:true}).click();
    await page.getByLabel('Introduction',{exact:true}).fill(`${token} link edit`);
    own.link=await click('PUT',`/api/v1/content/links/${own.link.id}`,page.getByRole('button',{name:'Save changes',exact:true}));
    assert.equal(own.link.introduction,`${token} link edit`);
    await click('PUT',`/api/v1/content/links/${own.link.id}/status`,linkRow().getByRole('button',{name:'Approve',exact:true}));
    await expect(linkRow()).toContainText('Public');


    phase = 'Files native picker upload';
    await admin('resources', 'Files');
    await chooseFile(page.getByRole('button', { name: /^Choose file:/ }), file);
    await expect(page.getByText(file.name, { exact: true })).toBeVisible();
    own.media = await click('POST', '/api/v1/content/upload', page.getByRole('button', { name: 'Upload', exact: true }));
    assert.equal(own.media.path, `/media/${createHash('sha256').update(file.buffer).digest('hex')}.png`);
    await expect(page.getByRole('table', { name: 'File list' }).getByRole('row').filter({ hasText: file.name })).toBeVisible();

    phase = 'Notes create and edit';
    await admin('notes', 'Notes');
    const draft = `${token} private draft`, edited = `${token} edited note`;
    await page.getByRole('textbox', { name: 'Note content', exact: true }).fill(draft);
    const { value: attachment } = await captureMutation(page, 'POST', '/api/v1/content/upload', () =>
      chooseFile(page.getByRole('button', { name: 'Choose file: Note image', exact: true }), file));
    assert.equal(attachment.path, own.media.path);
    await expect.poll(() => page.getByRole('img', { name: 'View note image', exact: true }).first().evaluate(image => image.complete && image.naturalWidth === 1)).toBe(true);
    await page.getByRole('checkbox', { name: 'Publicly visible', exact: true }).uncheck();
    own.note = await click('POST', '/api/v1/content/notes', page.getByRole('button', { name: 'Publish', exact: true }));
    assert.equal(own.note.content, draft); assert.equal(own.note.is_public, 0); assert.equal(own.note.image_path, own.media.path);
    await expect(noteRow(draft)).toBeVisible(); await publicNotes(draft, false);
    await noteRow(draft).getByRole('button', { name: 'Edit', exact: true }).click();
    await page.getByRole('textbox', { name: 'Note content', exact: true }).fill(edited);
    const notePath = `/api/v1/content/notes/${own.note.id}`;
    own.note = await click('PUT', notePath, page.getByRole('button', { name: 'Save changes', exact: true }));
    assert.equal(own.note.content, edited); assert.equal(own.note.is_public, 0);
    await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);
    await expect(noteRow(edited)).toBeVisible();
    own.note = await click('PUT', `${notePath}/visibility`, noteRow(edited).getByRole('button', { name: 'Publish', exact: true }));
    assert.equal(own.note.is_public, 1); await publicNotes(edited, true);
    own.note = await click('PUT', `${notePath}/visibility`, noteRow(edited).getByRole('button', { name: 'Hide', exact: true }));
    assert.equal(own.note.is_public, 0); await publicNotes(edited, false);
    own.note = await click('PUT', `${notePath}/visibility`, noteRow(edited).getByRole('button', { name: 'Publish', exact: true }));
    assert.equal(own.note.is_public, 1); await publicNotes(edited, true);

    phase = 'Files referenced 409 and real removal';
    await admin('resources', 'Files');
    const fileRow = () => page.getByRole('table', { name: 'File list', exact: true }).getByRole('row').filter({ hasText: file.name });
    page.once('dialog', dialog => dialog.accept());
    await click('DELETE', `/api/v1/content/resources/${own.media.id}`, fileRow().getByRole('button', { name: 'Delete', exact: true }), { expected: 409 });
    await expect(fileRow()).toBeVisible();
    assert.equal((await context.request.get(`${base}${own.media.path}`)).status(), 200);
    phase = 'A visibility change preserves a newer note edit in another tab';
    await admin('notes', 'Notes');
    const staleTab = await context.newPage(), revised = `${token} revised without an image`;
    staleTab.on('pageerror', error => errors.push(error.message));
    try {
      await staleTab.goto(`${base}/admin?lang=en#notes`);
      const staleRow = staleTab.getByRole('table', { name: 'Note list', exact: true }).getByRole('row').filter({ hasText: edited });
      const staleDraft = staleTab.getByRole('textbox', { name: 'Note content', exact: true });
      await staleRow.getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(staleDraft).toHaveValue(edited);
      const hide = staleRow.getByRole('button', { name: 'Hide', exact: true });
      await staleDraft.fill('Unfinished edit');
      await expect(hide).toBeDisabled();
      await staleDraft.fill(edited);
      await expect(hide).toBeEnabled();

      await noteRow(edited).getByRole('button', { name: 'Edit', exact: true }).click();
      await page.getByRole('textbox', { name: 'Note content', exact: true }).fill(revised);
      await page.getByRole('button', { name: 'Remove image', exact: true }).click();
      own.note = await click('PUT', notePath, page.getByRole('button', { name: 'Save changes', exact: true }));
      assert.equal(own.note.content, revised); assert.equal(own.note.image_path, null);
      await expect(page.getByRole('button', { name: 'Save changes', exact: true })).toHaveCount(0);
      await expect(noteRow(revised).getByRole('img')).toHaveCount(0);

      const { request, value } = await captureMutation(staleTab, 'PUT', `${notePath}/visibility`, () => hide.click());
      assert.deepEqual(request.postDataJSON(), { is_public: false });
      assert.deepEqual(value, { ...own.note, is_public: 0 });
      await expect(staleDraft).toHaveValue(revised);
      await expect(staleTab.getByRole('checkbox', { name: 'Publicly visible', exact: true })).not.toBeChecked();
      await expect(staleTab.getByRole('button', { name: 'Remove image', exact: true })).toHaveCount(0);
      await staleTab.reload();
      await staleTab.getByRole('row').filter({ hasText: revised }).getByRole('button', { name: 'Edit', exact: true }).click();
      await expect(staleDraft).toHaveValue(revised);
      await publicNotes(revised, false);
    } finally {
      await staleTab.close();
    }
    await admin('resources', 'Files'); page.once('dialog', dialog => dialog.accept());
    await click('DELETE', `/api/v1/content/resources/${own.media.id}`, fileRow().getByRole('button', { name: 'Delete', exact: true }));
    await expect(fileRow()).toHaveCount(0);
    assert.equal((await context.request.get(`${base}${own.media.path}`)).status(), 404);
    own.media = null;

    phase = 'Site owner display name and retained settings';
    await admin('site', 'Site settings');
    const author = `${token} Author`;
    await page.getByLabel('Site owner display name', { exact: true }).fill(author);
    const savedSite = await click('PUT', '/api/v1/content/site', page.getByRole('button', { name: 'Save settings', exact: true }));
    assert.deepEqual(savedSite, { ...originalSite, author_name: author });

    phase = 'Site media upload persistence and reference protection';
    const siteImage = { name: `${token}-site.png`, mimeType: 'image/png', buffer: png(randomUUID()) };
    ({ value: own.siteImage } = await captureMutation(page, 'POST', '/api/v1/content/upload', () =>
      chooseFile(page.getByRole('button', { name: 'Choose file: Upload Background image', exact: true }), siteImage)));
    await expect(page.getByRole('textbox', { name: 'Background image', exact: true })).toHaveValue(own.siteImage.path);
    const siteVideo = { name: `${token}-background.webm`, mimeType: 'video/webm', buffer: fixtureVideoBytes };
    ({ value: own.siteVideo } = await captureMutation(page, 'POST', '/api/v1/content/upload-video', () =>
      chooseFile(page.getByRole('button', { name: 'Choose file: Upload Toolbox background video', exact: true }), siteVideo)));
    assert.equal(own.siteVideo.mime_type, 'video/webm'); assert.equal(own.siteVideo.size, fixtureVideoBytes.length);
    assert.equal(own.siteVideo.path, `/media/${createHash('sha256').update(fixtureVideoBytes).digest('hex')}.webm`);
    await expect(page.getByRole('textbox', { name: 'Toolbox background video', exact: true })).toHaveValue(own.siteVideo.path);
    await page.getByRole('textbox', { name: 'Toolbox background image', exact: true }).fill(own.siteImage.path);
    const mediaSite = await click('PUT', '/api/v1/content/site', page.getByRole('button', { name: 'Save settings', exact: true }));
    assert.equal(mediaSite.background_image, own.siteImage.path);
    assert.equal(mediaSite.media.logo, originalSite.media.logo);
    assert.equal(mediaSite.media.toolbox_background, own.siteImage.path);
    assert.equal(mediaSite.media.toolbox_video, own.siteVideo.path);
    assert.deepEqual((await read('/api/v1/site')).media, mediaSite.media);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Background image', exact: true })).toHaveValue(own.siteImage.path);
    await expect(page.getByRole('textbox', { name: 'Toolbox background video', exact: true })).toHaveValue(own.siteVideo.path);
    const range = await context.request.get(`${base}${own.siteVideo.path}`, { headers: { Range: 'bytes=0-15' } });
    assert.equal(range.status(), 206); assert.equal(range.headers()['content-type'], 'video/webm');
    assert.deepEqual(await range.body(), fixtureVideoBytes.subarray(0, 16));
    await publicPage.goto(`${base}/favorite?tab=friends&lang=en`);
    await expect(publicPage.locator('.toolbox-video')).toHaveAttribute('src', base + own.siteVideo.path);
    await expect(publicPage.locator('.toolbox-video')).toHaveAttribute('poster', base + own.siteImage.path);
    await publicPage.locator('.toolbox-video').evaluate(node => { node.preload = 'metadata'; node.load(); });
    await expect.poll(() => publicPage.locator('.toolbox-video').evaluate(node => node.videoWidth)).toBe(16);
    for (const resource of [own.siteImage, own.siteVideo]) {
      const response = await context.request.delete(`${base}/api/v1/content/resources/${resource.id}`, {
        data: { path: resource.path }, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-CSRF-Token': csrf },
      });
      assert.equal(response.status(), 409, 'Configured site media cannot be removed');
      receipts.push({ method: 'DELETE', path: `/api/v1/content/resources/${resource.id}`, status: 409 });
    }
    for (const label of ['Background image', 'Toolbox background image', 'Toolbox background video']) {
      await page.getByRole('button', { name: `Clear ${label}`, exact: true }).click();
    }
    const clearedSite = await click('PUT', '/api/v1/content/site', page.getByRole('button', { name: 'Save settings', exact: true }));
    assert.equal(clearedSite.background_image, null);
    for (const key of ['toolbox_background', 'toolbox_video']) assert.equal(clearedSite.media[key], null);
    for (const key of ['siteImage', 'siteVideo']) {
      const resource = own[key];
      const response = await context.request.delete(`${base}/api/v1/content/resources/${resource.id}`, {
        data: { path: resource.path }, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'X-CSRF-Token': csrf },
      });
      assert.equal(response.status(), 200); assert.equal((await context.request.get(`${base}${resource.path}`)).status(), 404);
      receipts.push({ method: 'DELETE', path: `/api/v1/content/resources/${resource.id}`, status: 200 }); own[key] = null;
    }
    await publicPage.reload();
    await expect(publicPage.locator('.toolbox-video')).toHaveCount(0);
    await admin('notes', 'Notes'); await expect(noteRow(revised).getByRole('cell').first()).toHaveText(author);

    phase = 'Letter private draft and publication';
    await admin('letter', 'Letter');
    const recipient = `${token} Reader`, letterText = `${token} first line\nsecond line <plain text>`;
    await page.getByLabel('Recipient', { exact: true }).fill(recipient);
    await page.getByLabel('Sender', { exact: true }).fill(author);
    await page.getByRole('textbox', { name: 'Letter content', exact: true }).fill(letterText);
    await page.getByRole('checkbox', { name: 'Show publicly', exact: true }).uncheck();
    const privateLetter = await click('PUT', '/api/v1/content/letter', page.getByRole('button', { name: 'Save letter', exact: true }));
    assert.equal(privateLetter.is_public, false);
    await publicPage.goto(`${base}/letter?lang=en`);
    await publicPage.getByRole('heading', { name: 'No letter is published yet', exact: true }).waitFor();
    await expect(publicPage.getByText(letterText, { exact: true })).toHaveCount(0);
    await page.getByRole('checkbox', { name: 'Show publicly', exact: true }).check();
    const publishedLetter = await click('PUT', '/api/v1/content/letter', page.getByRole('button', { name: 'Save letter', exact: true }));
    assert.equal(publishedLetter.is_public, true);
    await publicPage.goto(`${base}/letter?lang=en`);
    await publicPage.getByRole('button', { name: 'Open letter', exact: true }).click();
    await expect(publicPage.getByRole('heading', { name: `To ${recipient}`, exact: true })).toBeVisible();
    await expect(publicPage.locator('.letter-content')).toHaveText(letterText);
    await expect(publicPage.locator('.letter-paper strong')).toHaveText(author);

    phase = 'Own category, tag and article creation';
    await admin('categories', 'Categories');
    await page.getByLabel('Category name', { exact: true }).fill(token);
    own.category = await click('POST', '/api/v1/content/categories', page.getByRole('button', { name: 'Create category', exact: true }));
    await page.getByRole('row').filter({hasText:token}).getByRole('button',{name:'Edit',exact:true}).click();
    await page.getByLabel('Category description',{exact:true}).fill(`${token} category edit`);
    own.category=await click('PUT',`/api/v1/content/categories/${own.category.id}`,page.getByRole('button',{name:'Save changes',exact:true}));
    assert.equal(own.category.sort_description,`${token} category edit`);

    await admin('labels', 'Tags'); await chooseOption('Category', token);
    await page.getByLabel('Tag name', { exact: true }).fill(token);
    own.label = await click('POST', '/api/v1/content/labels', page.getByRole('button', { name: 'Add tag', exact: true }));
    await page.getByRole('row').filter({hasText:token}).getByRole('button',{name:'Edit',exact:true}).click();
    await page.getByLabel('Tag description',{exact:true}).fill(`${token} tag edit`);
    own.label=await click('PUT',`/api/v1/content/labels/${own.label.id}`,page.getByRole('button',{name:'Save changes',exact:true}));
    assert.equal(own.label.label_description,`${token} tag edit`);

    await admin('new', 'Add article');
    await page.getByLabel('Title', { exact: true }).fill(`${token} article`);
    await page.getByLabel('Markdown content', { exact: true }).fill(`${token} independent article body`);
    await chooseOption('Category', token); await chooseOption('Tags', token);
    own.article = await click('POST', '/api/v1/content/articles', page.getByRole('button', { name: 'Save article', exact: true }));
    assert.equal(own.article.article_title, `${token} article`);
    assert.equal(own.article.username, author);
    await page.getByRole('region', { name: 'Articles', exact: true }).waitFor();
    await expect(page.getByRole('table', { name: 'Article list', exact: true }).getByRole('row')
      .filter({ hasText: `${token} article` })).toBeVisible();
    assert.deepEqual(await read(`/api/v1/content/articles/${own.article.id}`), own.article);

    phase = 'Own article news create and UTC edit';
    await admin(`edit/${own.article.id}`, 'Edit article');
    await page.getByRole('textbox', { name: 'Update content', exact: true }).fill(`${token} first update`);
    await page.getByLabel('Update time (UTC)', { exact: true }).fill('2026-10-12T12:34:56');
    const newsPath = `/api/v1/content/articles/${own.article.id}/news`;
    own.news = await click('POST', newsPath, page.getByRole('button', { name: 'Publish update', exact: true }));
    assert.equal(own.news.create_time, '2026-10-12 12:34:56');
    const newsRow = value => page.getByRole('table', { name: 'Article updates', exact: true }).getByRole('row').filter({ hasText: value });
    await expect(newsRow(own.news.content)).toContainText('2026-10-12 12:34:56 UTC');
    await newsRow(own.news.content).getByRole('button', { name: 'Edit', exact: true }).click();
    const updateContent = page.getByRole('textbox', { name: 'Update content', exact: true });
    const updateTime = page.getByLabel('Update time (UTC)', { exact: true });
    const editedUpdate = `${token} edited update`, renamedArticle = `${token} renamed article`;
    await updateContent.fill(editedUpdate);
    await updateTime.fill('2026-10-13T01:02:03');
    await page.getByLabel('Title', { exact: true }).fill(renamedArticle);
    own.article = await click('PUT', `/api/v1/content/articles/${own.article.id}`, page.getByRole('button', { name: 'Save article', exact: true }));
    assert.equal(own.article.article_title, renamedArticle);
    await expect(updateContent).toHaveValue(editedUpdate);
    await expect(updateTime).toHaveValue('2026-10-13T01:02:03');
    await expect(newsRow(own.news.content)).toBeVisible();
    own.news = await click('PUT', `${newsPath}/${own.news.id}`, page.getByRole('button', { name: 'Save changes', exact: true }));
    assert.equal(own.news.create_time, '2026-10-13 01:02:03');
    await expect(newsRow(own.news.content)).toContainText('2026-10-13 01:02:03 UTC');
    await publicPage.goto(`${base}/article/${own.article.id}?lang=en`);
    await expect(publicPage.getByRole('heading', { name: renamedArticle, exact: true })).toBeVisible();
    await expect(publicPage.getByText(own.news.content, { exact: true })).toBeVisible();
    await expect(publicPage.locator('.article-updates')).toContainText('2026-10-13 01:02:03 UTC');

    phase = 'Own article password hint editor';
    await page.getByRole('checkbox', { name: /^Public access/ }).uncheck();
    await page.getByLabel('Article access password', { exact: true }).fill('NativeFixturePassphrase123');
    const hint = `${token} password hint`;
    await page.getByRole('textbox', { name: /^Password hint\b/ }).fill(hint);
    const articlePath = `/api/v1/content/articles/${own.article.id}`;
    own.article = await click('PUT', articlePath, page.getByRole('button', { name: 'Save article', exact: true }));
    assert.equal(own.article.tips, hint); assert.equal(own.article.password_required, 1);
    await page.getByRole('region', { name: 'Articles', exact: true }).waitFor();
    assert.deepEqual(await read(articlePath), own.article);
    await publicPage.goto(`${base}/article/${own.article.id}?lang=en`);
    await expect(publicPage.getByText(hint, { exact: true })).toBeVisible();
    assert.deepEqual(errors, [], 'Uncaught page errors');
  } catch (error) {
    failure = new Error(`${engine.name()} management-native (${phase}): ${error.message}`, { cause: error });
  } finally {
    if (csrf) {
      const jobs = [];
      if (own.news && own.article) jobs.push(['DELETE', `/api/v1/content/articles/${own.article.id}/news/${own.news.id}`, {}]);
      if (own.article) jobs.push(['DELETE', `/api/v1/content/articles/${own.article.id}`, {}]);
      if (own.note) jobs.push(['DELETE', `/api/v1/content/notes/${own.note.id}`, {}]);
      if (own.label) jobs.push(['DELETE', `/api/v1/content/labels/${own.label.id}`, {}]);
      if (own.category) jobs.push(['DELETE', `/api/v1/content/categories/${own.category.id}`, {}]);
      if (own.link) jobs.push(['DELETE', `/api/v1/content/links/${own.link.id}`, {}]);
      if (originalFamily) jobs.push(['PUT', `/api/v1/content/family/${originalFamily.id}`, originalFamily.body]);
      if (originalSite) jobs.push(['PUT', '/api/v1/content/site', originalSite]);
      if (originalLetter) jobs.push(['PUT', '/api/v1/content/letter', originalLetter]);
      // Remove content/configuration references before removing our files.
      for (const resource of [own.media, own.siteImage, own.siteVideo].filter(Boolean)) {
        jobs.push(['DELETE', `/api/v1/content/resources/${resource.id}`, { path: resource.path }]);
      }
      for (const [method, path, body] of jobs) {
        try { await cleanup(method, path, body); } catch (error) { cleanupErrors.push(error.message); }
      }
      if (!cleanupErrors.length && originalSite && originalLetter) {
        try {
          assert.deepEqual(await read('/api/v1/content/site'), originalSite);
          assert.deepEqual(await read('/api/v1/content/letter'), originalLetter);
          assert.equal((await read('/api/v1/articles/1')).article_title, 'Smoke');
          assert.ok((await read('/api/v1/notes/page?size=50')).items.some(item => item.id === 2 && item.content === 'Smoke author note'));
        } catch (error) { cleanupErrors.push(error.message); }
      }
    }
    await publicContext.close(); await context.close(); await browser.close();
  }
  if (failure || cleanupErrors.length || errors.length) {
    throw new AggregateError([...(failure ? [failure] : []), ...cleanupErrors.map(message => new Error(message)), ...errors.map(message => new Error(message))], `${engine.name()} native management failed`);
  }
  console.log(JSON.stringify({ engine: engine.name(), status: 'passed', real_http_ui_receipts: receipts, own_ids: Object.fromEntries(Object.entries(own).map(([kind, value]) => [kind, value?.id ?? null])), cleanup: 'own records removed; original family, site and Reader letter restored; fixture articles and note retained', pageerrors: errors }));
}
