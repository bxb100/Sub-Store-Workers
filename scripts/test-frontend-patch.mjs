import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import vm from 'node:vm';
import { gunzipSync, gzipSync } from 'node:zlib';

import {
    FRONTEND_PATCH_MARKER,
    getFrontendPatchFingerprint,
    patchFrontendCss,
    patchFrontendDist,
    patchServiceWorker,
} from '../patches/frontend.js';

const SAMPLE_CSS = `:root{--toastify-toast-width:320px}.Toastify__toast-container{width:var(--toastify-toast-width)}.Toastify__toast--error{color:#fff}`;

const SAMPLE_SW = `define(["./workbox-0e56c8ee"],function(e){"use strict";self.addEventListener("message",e=>{e.data&&"SKIP_WAITING"===e.data.type&&self.skipWaiting()}),e.precacheAndRoute([{url:"index.html",revision:"1f295b1abbf610bfb3e6efc7946412f4"},{url:"css/main.css",revision:"181817d6a5560da340f4f91830a600b3"}],{}),e.cleanupOutdatedCaches(),e.registerRoute(({request:e})=>"style"===e.destination,new e.CacheFirst({cacheName:"asset-cache",plugins:[]}),"GET")});`;

test('getFrontendPatchFingerprint returns deterministic 8-char hex', () => {
    const first = getFrontendPatchFingerprint();
    const second = getFrontendPatchFingerprint();
    assert.match(first, /^[a-f0-9]{8}$/);
    assert.equal(first, second);
});

test('patchFrontendCss appends adaptive width and scrollable error toast rules', () => {
    const patched = patchFrontendCss(SAMPLE_CSS);
    assert.ok(patched.startsWith(SAMPLE_CSS));
    assert.ok(patched.includes(FRONTEND_PATCH_MARKER));
    assert.ok(patched.includes('@media only screen and (min-width: 481px)'));
    assert.ok(patched.includes('.Toastify__toast-container:has(.Toastify__toast--error)'));
    assert.ok(patched.includes('width: max-content;'));
    assert.ok(patched.includes('max-width: min(760px, calc(100vw - 32px));'));
    assert.ok(patched.includes('overflow-y: auto;'));
    assert.ok(patched.includes('overscroll-behavior: contain;'));
    assert.ok(patched.includes('@supports (height: 100dvh)'));
    assert.ok(patched.includes('.Toastify__toast--error .Toastify__close-button'));
});

test('patchFrontendCss throws if already patched or missing Toastify markers', () => {
    const patched = patchFrontendCss(SAMPLE_CSS);
    assert.throws(() => patchFrontendCss(patched), /already contains/);
    assert.throws(() => patchFrontendCss('.foo{color:red}'), /Missing expected Toastify CSS marker/);
});

test('patchServiceWorker updates css/main.css revision, bumps asset-cache, and cleans stale caches on activate', async () => {
    const revision = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const { code, assetCacheName } = patchServiceWorker(SAMPLE_SW, revision);

    assert.equal(assetCacheName, 'asset-cache-a1b2c3d4');
    assert.ok(code.includes(`{url:"css/main.css",revision:"${revision}"}`));
    assert.ok(code.includes(`cacheName:"${assetCacheName}"`));
    assert.ok(!code.includes('cacheName:"asset-cache"'));

    const listeners = new Map();
    const deletedCaches = [];
    const cacheNames = ['asset-cache', 'asset-cache-00000000', assetCacheName, 'js-cache', 'workbox-precache-v2'];
    const registeredRoutes = [];
    let precachedEntries = [];
    let cleanupCalls = 0;
    let skipWaitingCalls = 0;
    let claimCalls = 0;

    const workboxMock = {
        precacheAndRoute(entries) {
            precachedEntries = entries;
        },
        cleanupOutdatedCaches() {
            cleanupCalls += 1;
        },
        NavigationRoute: class {},
        createHandlerBoundToURL: () => () => {},
        StaleWhileRevalidate: class {
            constructor(opts) {
                this.opts = opts;
            }
        },
        CacheFirst: class {
            constructor(opts) {
                this.opts = opts;
            }
        },
        registerRoute(matcher, strategy) {
            registeredRoutes.push({ matcher, strategy });
        },
    };

    const sandbox = {
        self: {
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            async skipWaiting() {
                skipWaitingCalls += 1;
            },
            clients: {
                async claim() {
                    claimCalls += 1;
                },
            },
        },
        caches: {
            async keys() {
                return [...cacheNames];
            },
            async delete(key) {
                deletedCaches.push(key);
                return true;
            },
        },
        define(_deps, factory) {
            factory(workboxMock);
        },
    };

    vm.runInNewContext(code, sandbox);

    assert.equal(cleanupCalls, 1);
    const cssEntry = precachedEntries.find((entry) => entry.url === 'css/main.css');
    assert.ok(cssEntry);
    assert.equal(cssEntry.revision, revision);
    assert.equal(registeredRoutes[0].strategy.opts.cacheName, assetCacheName);

    const installHandlers = listeners.get('install') ?? [];
    assert.equal(installHandlers.length, 1);
    const installPending = [];
    installHandlers[0]({
        waitUntil(promise) {
            installPending.push(promise);
        },
    });
    await Promise.all(installPending);
    assert.equal(skipWaitingCalls, 1);

    const activateHandlers = listeners.get('activate') ?? [];
    assert.equal(activateHandlers.length, 1);

    const pending = [];
    activateHandlers[0]({
        waitUntil(promise) {
            pending.push(promise);
        },
    });
    await Promise.all(pending);

    assert.equal(claimCalls, 1);
    assert.deepEqual(deletedCaches.sort(), ['asset-cache', 'asset-cache-00000000']);
});

test('patchServiceWorker throws on invalid revision, duplicate patch, or missing targets', () => {
    const validRev = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    assert.throws(() => patchServiceWorker(SAMPLE_SW, 'not-md5'), /32-character lowercase hex MD5/);

    const { code } = patchServiceWorker(SAMPLE_SW, validRev);
    assert.throws(() => patchServiceWorker(code, validRev), /already contains/);
    assert.throws(() => patchServiceWorker('console.log(1)', validRev), /css\/main\.css precache revision/);
});

test('patchFrontendDist updates css/main.css, css/main.css.gz, and sw.js together', async (t) => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'substore-fe-patch-'));
    t.after(async () => {
        await rm(tempDir, { recursive: true, force: true });
    });

    const cssDir = path.join(tempDir, 'css');
    await mkdir(cssDir, { recursive: true });
    await writeFile(path.join(cssDir, 'main.css'), SAMPLE_CSS, 'utf8');
    await writeFile(path.join(cssDir, 'main.css.gz'), gzipSync(SAMPLE_CSS));
    await writeFile(path.join(tempDir, 'sw.js'), SAMPLE_SW, 'utf8');

    const result = await patchFrontendDist(tempDir);
    const patchedCss = await readFile(path.join(cssDir, 'main.css'), 'utf8');
    const expectedRevision = createHash('md5').update(patchedCss, 'utf8').digest('hex');

    assert.equal(result.gzipUpdated, true);
    assert.equal(result.cssRevision, expectedRevision);
    assert.equal(result.assetCacheName, `asset-cache-${expectedRevision.slice(0, 8)}`);
    assert.ok(patchedCss.includes(FRONTEND_PATCH_MARKER));

    const gunzipped = gunzipSync(await readFile(path.join(cssDir, 'main.css.gz'))).toString('utf8');
    assert.equal(gunzipped, patchedCss);

    const patchedSw = await readFile(path.join(tempDir, 'sw.js'), 'utf8');
    assert.ok(patchedSw.includes(`{url:"css/main.css",revision:"${expectedRevision}"}`));
    assert.ok(patchedSw.includes(`cacheName:"${result.assetCacheName}"`));
});

test('patchFrontendDist succeeds when css/main.css.gz is absent', async (t) => {
    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'substore-fe-patch-nogz-'));
    t.after(async () => {
        await rm(tempDir, { recursive: true, force: true });
    });

    const cssDir = path.join(tempDir, 'css');
    await mkdir(cssDir, { recursive: true });
    await writeFile(path.join(cssDir, 'main.css'), SAMPLE_CSS, 'utf8');
    await writeFile(path.join(tempDir, 'sw.js'), SAMPLE_SW, 'utf8');

    const result = await patchFrontendDist(tempDir);
    assert.equal(result.gzipUpdated, false);
    assert.match(result.cssRevision, /^[a-f0-9]{32}$/);
});
