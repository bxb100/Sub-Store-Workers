import { replaceRequired } from './replace.js';

const PATCHED_IS_SURGE_DECLARATION_PATTERN = /\bconst[ \t]+isSurge[ \t]*=[ \t]*true[ \t]*;/;

function applyReplacements(contents, fail, replacements) {
    for (const [pattern, replacement] of replacements) {
        contents = replaceRequired(contents, pattern, replacement, fail);
    }
    return contents;
}

export function patchCors(contents, fail) {
    return replaceRequired(contents, /NON_NODE_CORS_DEFAULT\s*=\s*['"].+['"]/, "NON_NODE_CORS_DEFAULT='*'", fail);
}

const REQUEST_HANDLERS = `// __SUB_STORE_WORKERS_PATCH__REQUEST_DONE_DISPATCH__
const handlers = [];

function __emitDone__(requestId, response) {
    const activeContext = globalThis.__substore_get_active_context__?.();
    if (activeContext && (!requestId || activeContext.requestId === requestId) && typeof activeContext.done === 'function') {
        activeContext.done(response);
        return;
    }
    const context = requestId ? globalThis.__substore_get_context_by_id__?.(requestId) : null;
    if (context && typeof context.done === 'function') {
        context.done(response);
        return;
    }
    const fallbackDone = globalThis.$done;
    if (typeof fallbackDone === 'function') {
        fallbackDone(response);
    }
}`;

export function patchExpress(contents, fail) {
    return applyReplacements(contents, fail, [
        ['const handlers = [];', REQUEST_HANDLERS],
        ['const req = {', 'const req = {\n                __requestId: request.__requestId,'],
        ['const res = Response();', 'const res = Response({}, request.__requestId);'],
        [/const res = Response\(cors\.headers\);/g, 'const res = Response(cors.headers, request.__requestId);'],
        [/dispatch\s*\(\s*method\s*,\s*url\s*,\s*i\s*\)\s*;/g, 'dispatch(request, i + 1);'],
        ['function Response(corsHeaders = {}) {', 'function Response(corsHeaders = {}, requestId) {'],
        [/(?<![\w$.])\$done\((?=response\)|\{\s*response,)/g, '__emitDone__(requestId, '],
        [/app\.start\s*=\s*\(\)\s*=>\s*\{\s*dispatch\s*\(\s*\$request\s*\)\s*;\s*\}/g,
            `app.start = () => {
                        // __SUB_STORE_WORKERS_PATCH__DISPATCH_EXPORT__
                        globalThis.__substore_dispatch__ = dispatch;
                    }`],
    ]);
}

const CACHE_HELPERS = `// __SUB_STORE_WORKERS_PATCH__REQUEST_CACHE_ISOLATION__
function __getRequestCache__() {
    const context = globalThis.__substore_get_active_context__?.();
    if (!context) return {};
    if (!context.cache) context.cache = {};
    return context.cache;
}

function __setRequestCache__(key, value) {
    const context = globalThis.__substore_get_active_context__?.();
    if (!context) return;
    const cache = context.cache || (context.cache = {});
    cache[key] = value;
}

export class OpenAPI`;

export function patchOpenApi(contents, fail) {
    if (!PATCHED_IS_SURGE_DECLARATION_PATTERN.test(contents)) fail('expected isSurge = true');
    if (/const\s+isNode\s*=\s*eval\s*\(/.test(contents)) fail('unexpected isNode eval');
    return applyReplacements(contents, fail, [
        ['export class OpenAPI', CACHE_HELPERS],
        [/this\.cache\s*=\s*JSON\.parse\s*\(\s*\$persistentStore\.read\s*\(\s*this\.name\s*\)\s*\|\|\s*'{}'\s*\)/g, 'this.cache = __getRequestCache__()'],
        [/const\s+data\s*=\s*JSON\.stringify\s*\(\s*this\.cache\s*,\s*null\s*,\s*2\s*\)/g, 'const data = JSON.stringify(__getRequestCache__(), null, 2)'],
        [/this\.cache\[key\]\s*=\s*data;/g, '__setRequestCache__(key, data);'],
        [/return\s+this\.cache\[key\];/g, 'return __getRequestCache__()[key];'],
        [/delete\s+this\.cache\[key\];/g, 'const __cache__ = __getRequestCache__(); delete __cache__[key];'],
    ]);
}
