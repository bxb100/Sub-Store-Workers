import { patchRuntime } from './runtime.js';
import { patchExpress, patchOpenApi, patchCors } from './http.js';
import { patchDownload } from './download.js';
import { patchApp, patchProcessors, patchFingerprint, precompilePeggyParser } from './backend.js';

const REQUIRED_PATCHES = new Map([
    ['vendor/express.js', patchExpress],
    ['vendor/open-api.js', patchOpenApi],
    ['utils/download.js', patchDownload],
    ['core/proxy-utils/processors/index.js', patchProcessors],
    ['core/app.js', patchApp],
    ['utils/rs.js', patchFingerprint],
]);

export function createPatchSet() {
    const applications = new Map();
    let sawBackend = false;

    return {
        apply(code, file, fail) {
            sawBackend = true;
            let contents = patchRuntime(code, file, fail);
            const patch = REQUIRED_PATCHES.get(file);
            if (patch) {
                const patched = patch(contents, fail);
                if (patched === contents) fail('required patch produced no change');
                applications.set(file, (applications.get(file) ?? 0) + 1);
                contents = patched;
            } else if (file === 'utils/cors.js') {
                contents = patchCors(contents, fail);
            } else if (file.startsWith('core/proxy-utils/parsers/peggy/') && !file.endsWith('/trojan-uri.js')) {
                contents = precompilePeggyParser(contents, fail);
            }
            return contents;
        },
        verify(fail) {
            if (!sawBackend) return;
            for (const file of REQUIRED_PATCHES.keys()) {
                const count = applications.get(file) ?? 0;
                if (count !== 1) fail(`${file} expected one patch application, got ${count}`);
            }
        },
    };
}
