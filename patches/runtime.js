const IS_SURGE_DECLARATION_PATTERN = /\bconst[ \t]+isSurge[ \t]*=[ \t]*typeof[ \t]+\$httpClient[ \t]*!==[ \t]*(['"])undefined\1[ \t]*&&[ \t]*!isLoon(?:[ \t]*&&[ \t]*[^;\r\n]+)?[ \t]*;/g;
const NANOID_NAMESPACE_IMPORT_MARKER = '__SUB_STORE_WORKERS_PATCH__NANOID_NAMESPACE_IMPORT__';
const NANOID_NAMESPACE_BINDING = '__subStoreWorkersNanoidNamespace_b8f4e163__';
const NANOID_NAMESPACE_IMPORT = `import * as ${NANOID_NAMESPACE_BINDING} from 'nanoid'; // ${NANOID_NAMESPACE_IMPORT_MARKER}`;

const SHARED_BUILTINS = new Map([
    ['fs', 'globalThis.__fs_shim__'],
    ['path', 'globalThis.__path_shim__'],
    ['stream/promises', 'globalThis.__stream_promises_shim__'],
    ['child_process', '({ execFile: () => {} })'],
]);

const RUNTIME_BUILTIN_REPLACEMENTS = new Map([
    ...SHARED_BUILTINS,
    ['dgram', 'undefined'],
    ['net', 'undefined'],
    ['tls', 'undefined'],
    ['node:worker_threads', 'undefined'],
]);

const EVAL_REPLACEMENTS = new Map([
    ...SHARED_BUILTINS,
    ['dotenv', '({ config: () => {} })'],
    ['undici', '({ request: globalThis.fetch, Agent: class {}, ProxyAgent: class {}, EnvHttpProxyAgent: class {} })'],
    ['fetch-socks', '({ socksDispatcher: () => null })'],
    ['express', 'null'],
    ['body-parser', '({ json: () => (req, res, next) => next(), urlencoded: () => (req, res, next) => next(), raw: () => (req, res, next) => next() })'],
    ['cron', '({ CronJob: class { constructor() {} } })'],
    ['connect-history-api-fallback', '(() => (req, res, next) => next())'],
    ['http-proxy-middleware', '({ createProxyMiddleware: () => (req, res, next) => next() })'],
    ['mime-types', '({ contentType: () => "text/plain" })'],
    ['ms', 'globalThis.__ms_shim__'],
    ['@maxmind/geoip2-node', '({ Reader: { openBuffer: () => ({ country: () => null, asn: () => null }) } })'],
    ['nanoid', NANOID_NAMESPACE_BINDING],
]);

const EVAL_REQUIRE = /eval\s*\(\s*['"`]require\s*\(\s*['"`]([^'"`\r\n]+)['"`]\s*\)['"`]\s*,?\s*\)/g;
const DIRECT_REQUIRE = /(?<!['"`])\brequire\s*\(\s*['"`]([^'"`\r\n]+)['"`]\s*\)/g;

export function patchRuntime(contents, file, fail) {
    const original = contents;
    let usesNanoid = false;
    contents = contents.replace(EVAL_REQUIRE, (match, name) => {
        if (RUNTIME_BUILTIN_REPLACEMENTS.has(name) && !SHARED_BUILTINS.has(name)) {
            fail(`unsupported require/eval for ${name}`);
        }
        if (name === 'nanoid') usesNanoid = true;
        return EVAL_REPLACEMENTS.get(name) ?? match;
    });
    if (usesNanoid && !original.includes(NANOID_NAMESPACE_IMPORT)) {
        if (original.includes(NANOID_NAMESPACE_BINDING)) fail('nanoid namespace binding conflict');
        contents = `${NANOID_NAMESPACE_IMPORT}\n${contents}`;
    }

    // Only runtime getters guard direct builtin loads with tryNodeBuiltin.
    if (file.startsWith('runtime/')) {
        contents = contents.replace(
            /(?<![\w$.'"`])\brequire\s*\(\s*(['"])([^'"\r\n]+)\1\s*\)/g,
            (match, _quote, name) => RUNTIME_BUILTIN_REPLACEMENTS.get(name) ?? match,
        );
    }
    for (const [, name] of contents.matchAll(DIRECT_REQUIRE)) {
        if (EVAL_REPLACEMENTS.has(name) || RUNTIME_BUILTIN_REPLACEMENTS.has(name)) fail(`unsupported require/eval for ${name}`);
    }

    contents = contents.replace(/const\s+isNode\s*=\s*eval\s*\(\s*`typeof\s+process\s*!==\s*"undefined"`\s*\)/g, 'const isNode = false');
    contents = contents.replace(IS_SURGE_DECLARATION_PATTERN, 'const isSurge = true;');
    return contents;
}
