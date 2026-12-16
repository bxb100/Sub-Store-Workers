import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

export const FRONTEND_PATCH_MARKER = '/* sub-store-workers:error-toast-layout */';
export const SW_PATCH_MARKER = 'asset-cache-';
const SW_PATCH_VERSION = 'sw-cache-v2';

const REQUIRED_CSS_MARKERS = [
    '--toastify-toast-width',
    '.Toastify__toast-container',
    '.Toastify__toast--error',
];

export const ERROR_TOAST_CSS = `${FRONTEND_PATCH_MARKER}
.Toastify__toast--error {
  --substore-error-toast-max-height: min(80vh, 800px);
  max-height: var(--substore-error-toast-max-height);
  align-items: flex-start;
  cursor: auto;
  user-select: text;
}
@supports (height: 100dvh) {
  .Toastify__toast--error {
    --substore-error-toast-max-height: min(80dvh, 800px);
  }
}
.Toastify__toast--error .Toastify__toast-body {
  align-items: flex-start;
  box-sizing: border-box;
  min-width: 0;
}
.Toastify__toast--error .Toastify__toast-body > div:last-child {
  min-width: 0;
  max-height: calc(var(--substore-error-toast-max-height) - 36px);
  overflow-y: auto;
  overscroll-behavior: contain;
  padding-right: 6px;
}
.Toastify__toast--error .Toastify__toast-icon {
  margin-top: 2px;
}
.Toastify__toast--error .Toastify__close-button {
  left: 0;
  bottom: 0;
  margin: 6px 2px 0 6px;
}
@media only screen and (min-width: 481px) {
  .Toastify__toast-container:has(.Toastify__toast--error) {
    width: max-content;
    min-width: var(--toastify-toast-width);
    max-width: min(760px, calc(100vw - 32px));
  }
  .Toastify__toast-container:has(.Toastify__toast--error) .Toastify__toast:not(.Toastify__toast--error) {
    width: var(--toastify-toast-width);
    margin-inline: auto;
  }
  .Toastify__toast--error {
    width: max-content;
    min-width: var(--toastify-toast-width);
    max-width: 100%;
  }
}`;

function replaceSingle(source, regex, replacer, label) {
    const matches = source.match(regex);
    if (!matches || matches.length !== 1) {
        throw new Error(`Expected exactly 1 match for ${label}, got ${matches ? matches.length : 0}`);
    }
    return source.replace(regex, replacer);
}

/**
 * Compute an 8-character fingerprint representing the active frontend CSS and SW patch rules.
 */
export function getFrontendPatchFingerprint() {
    return createHash('sha256')
        .update(`${ERROR_TOAST_CSS}\n${SW_PATCH_VERSION}`, 'utf8')
        .digest('hex')
        .slice(0, 8);
}

/**
 * Append adaptive desktop width and scrollable body overrides for error toasts to main.css.
 */
export function patchFrontendCss(css) {
    if (css.includes(FRONTEND_PATCH_MARKER)) {
        throw new Error('Frontend CSS already contains the error toast layout patch');
    }
    for (const marker of REQUIRED_CSS_MARKERS) {
        if (!css.includes(marker)) {
            throw new Error(`Missing expected Toastify CSS marker: ${marker}`);
        }
    }
    return `${css.trimEnd()}\n${ERROR_TOAST_CSS}\n`;
}

/**
 * Update sw.js precache revision for css/main.css and version the runtime asset-cache name.
 */
export function patchServiceWorker(swSource, mainCssRevision) {
    if (!/^[a-f0-9]{32}$/.test(mainCssRevision)) {
        throw new Error(`Expected 32-character lowercase hex MD5 revision, got ${JSON.stringify(mainCssRevision)}`);
    }
    if (swSource.includes(SW_PATCH_MARKER)) {
        throw new Error('Service worker already contains a versioned asset-cache patch');
    }

    const assetCacheName = `${SW_PATCH_MARKER}${mainCssRevision.slice(0, 8)}`;

    let code = replaceSingle(
        swSource,
        /(\{url:["']css\/main\.css["'],revision:["'])[a-f0-9]+(["']\})/g,
        (_, prefix, suffix) => `${prefix}${mainCssRevision}${suffix}`,
        'css/main.css precache revision',
    );

    code = replaceSingle(
        code,
        /(cacheName:["'])asset-cache(["'])/g,
        (_, prefix, suffix) => `${prefix}${assetCacheName}${suffix}`,
        'runtime asset-cache name',
    );

    const lifecycleSnippet = `,self.addEventListener("install",t=>{t.waitUntil(self.skipWaiting())}),self.addEventListener("activate",t=>{t.waitUntil(Promise.all([caches.keys().then(keys=>Promise.all(keys.filter(key=>(key==="asset-cache"||key.startsWith(${JSON.stringify(SW_PATCH_MARKER)}))&&key!==${JSON.stringify(assetCacheName)}).map(key=>caches.delete(key)))),self.clients.claim()]))})`;

    code = replaceSingle(
        code,
        /(\b[A-Za-z_$][\w$]*\.cleanupOutdatedCaches\(\))/g,
        (_, call) => `${call}${lifecycleSnippet}`,
        'cleanupOutdatedCaches() call',
    );

    return { code, assetCacheName };
}

async function fileExists(filePath) {
    try {
        await access(filePath);
        return true;
    } catch (error) {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') {
            return false;
        }
        throw error;
    }
}

/**
 * Patch css/main.css, css/main.css.gz (if present), and sw.js inside an extracted frontend dist directory.
 */
export async function patchFrontendDist(distDir) {
    const mainCssPath = path.join(distDir, 'css', 'main.css');
    const mainCssGzPath = path.join(distDir, 'css', 'main.css.gz');
    const swPath = path.join(distDir, 'sw.js');

    const originalCss = await readFile(mainCssPath, 'utf8');
    const patchedCss = patchFrontendCss(originalCss);
    const cssRevision = createHash('md5').update(patchedCss, 'utf8').digest('hex');

    await writeFile(mainCssPath, patchedCss, 'utf8');

    let gzipUpdated = false;
    if (await fileExists(mainCssGzPath)) {
        await writeFile(mainCssGzPath, gzipSync(Buffer.from(patchedCss, 'utf8'), { level: 9 }));
        gzipUpdated = true;
    }

    const swSource = await readFile(swPath, 'utf8');
    const { code: patchedSw, assetCacheName } = patchServiceWorker(swSource, cssRevision);
    await writeFile(swPath, patchedSw, 'utf8');

    return { cssRevision, assetCacheName, gzipUpdated };
}
