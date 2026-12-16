import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPatchSet } from './patches/index.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const SUB_STORE_PATH = path.join(__dirname, 'sub-store/backend');

export function subStoreTransformPlugin() {
    let patches = createPatchSet();

    return {
        name: 'sub-store-transform',
        enforce: 'pre',
        buildStart() {
            patches = createPatchSet();
        },
        transform(code, id) {
            const file = id.replaceAll('\\', '/').match(/(?:^|\/)sub-store\/backend\/src\/([^?#]+)/)?.[1];
            if (!file) return null;
            const contents = patches.apply(code, file, message => this.error(`[sub-store-transform] ${file} ${message}`));
            return contents === code ? null : { code: contents, map: null };
        },
        buildEnd(error) {
            if (!error) patches.verify(message => this.error(`[sub-store-transform] ${message}`));
        },
    };
}
