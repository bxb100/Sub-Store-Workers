import { replaceRequired } from './replace.js';

const DOWNLOAD_WRAPPER = `export default async function download(
    rawUrl = '',
    ua,
    timeout,
    customProxy,
    skipCustomCache,
    awaitCustomCache,
    noCache,
    preprocess,
    options = {},
) {
    let $arguments = {};
    try {
        let url = String(rawUrl).replace(/#noFlow$/, '');
        const rawArgs = url.split('#');
        url = url.split('#')[0];
        if (rawArgs.length > 1) {
            try {
                $arguments = JSON.parse(decodeURIComponent(rawArgs[1]));
            } catch (e) {
                for (const pair of rawArgs[1].split('&')) {
                    const key = pair.split('=')[0];
                    const value = pair.split('=')[1];
                    $arguments[key] = value == null || value === '' ? true : decodeURIComponent(value);
                }
            }
        }
    } catch (e) {
        $arguments = {};
    }

    if (noCache || ($arguments && $arguments.noCache)) {
        return await __download_impl__(rawUrl, ua, timeout, customProxy, skipCustomCache, awaitCustomCache, noCache, preprocess, options);
    }

    const context = globalThis.__substore_get_active_context__?.();
    const scope = context?.user?.id ?? context?.requestId ?? '';
    const inflightOptions = options && typeof options === 'object' ? options : {};
    const inflightIdentity = [
        String(ua || ''),
        String(rawUrl),
        String(timeout ?? ''),
        String(customProxy ?? ''),
        Boolean(skipCustomCache),
        Boolean(awaitCustomCache),
        Boolean(preprocess),
        Boolean(inflightOptions.returnRaw),
        Boolean(inflightOptions.noFlow),
        String(inflightOptions['age-secret-key'] || inflightOptions.ageSecretKey || ''),
    ];
    const inflightKey = String(scope) + '::' + hex_md5(JSON.stringify(inflightIdentity));
    if (!globalThis.__sub_store_workers_inflight_tasks__) {
        globalThis.__sub_store_workers_inflight_tasks__ = new Map();
    }
    if (globalThis.__sub_store_workers_inflight_tasks__.has(inflightKey)) {
        return await globalThis.__sub_store_workers_inflight_tasks__.get(inflightKey);
    }
    const p = (async () => {
        try {
            return await __download_impl__(rawUrl, ua, timeout, customProxy, skipCustomCache, awaitCustomCache, noCache, preprocess, options);
        } finally {
            globalThis.__sub_store_workers_inflight_tasks__.delete(inflightKey);
        }
    })();
    globalThis.__sub_store_workers_inflight_tasks__.set(inflightKey, p);
    return await p;
}
`;

export function patchDownload(contents, fail) {
    contents = replaceRequired(contents, 'const tasks = new Map();', `// __SUB_STORE_WORKERS_PATCH__INFLIGHT_TASKS__
const tasks = {
    has: () => false,
    get: () => undefined,
    set: () => {},
    delete: () => {},
};`, fail);

    const startMarker = 'export default async function download';
    const start = contents.indexOf(startMarker);
    const end = contents.indexOf('export async function downloadFile', start);
    if (start < 0 || end < 0) fail('missing download() boundaries');

    const download = contents.slice(start, end);
    for (const fragment of ['tasks.has(id)', 'tasks.set(id, rawResult)', 'const id = hex_md5(']) {
        if (!download.includes(fragment)) fail(`missing download() fragment ${fragment}`);
    }
    return contents.replace(startMarker, () => DOWNLOAD_WRAPPER + '\nasync function __download_impl__');
}
