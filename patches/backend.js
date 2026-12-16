import { parseAst } from 'vite';
import peggy from 'peggy';
import { replaceRequired } from './replace.js';

export function patchApp(contents, fail) {
    return replaceRequired(
        contents,
        "const $ = new OpenAPI('sub-store');",
        "const $ = new OpenAPI('sub-store', (process.env.DEBUG === 'true' || process.env.DEBUG === true)); /* __SUB_STORE_WORKERS_PATCH__OPENAPI_DEBUG__ */",
        fail,
    );
}

function replaceFunctionBody(contents, name, parameters, replacement, fail) {
    for (const statement of parseAst(contents).body) {
        const node = statement.type === 'ExportNamedDeclaration' ? statement.declaration : statement;
        if (node?.type !== 'FunctionDeclaration' || node.id.name !== name) continue;
        if (node.async || node.generator || node.params.length !== parameters.length ||
            node.params.some((param, index) => param.name !== parameters[index])) {
            fail(`unexpected ${name} signature`);
        }
        return contents.slice(0, node.body.start) + replacement + contents.slice(node.body.end);
    }
    fail(`missing function ${name}`);
}

export function patchProcessors(contents, fail) {
    const replacement = `{
    // __SUB_STORE_WORKERS_PATCH__QUICKJS_CREATE_DYNAMIC_FUNCTION__
    const flowUtils = {
        getFlowField,
        getFlowHeaders,
        parseFlowHeaders,
        flowTransfer,
        validCheck,
        getRmainingDays,
        normalizeFlowHeader,
    };

    const factory = globalThis.__substore_workers_createDynamicFunction__;
    if (typeof factory !== 'function') {
        throw new Error('[Sub-Store Workers] QuickJS script engine not installed');
    }

    return factory({
        name,
        script,
        originalScript,
        $arguments,
        $options,
        $substore: $,
        lodash,
        ProxyUtils,
        DOMAIN_RESOLVERS,
        scriptResourceCache,
        flowUtils,
        produceArtifact,
    });
}`;
    contents = replaceFunctionBody(contents, 'createDynamicFunction', ['name', 'script', '$arguments', '$options'], replacement, fail);
    // Shortcut templates interpolate the same source in several execution branches.
    contents = contents.replace(
        /(\bcreateDynamicFunction\(\s*['"]\w+['"]\s*,\s*`[^`]*\$\{script\}[^`]*`\s*,\s*\$arguments\s*,\s*\$options)(?=\s*,?\s*\))/g,
        '$1, script',
    );
    return replaceRequired(contents,
        /function createDynamicFunction\(name, script, \$arguments, \$options\)/,
        'function createDynamicFunction(name, script, $arguments, $options, originalScript = script)',
        fail,
    );
}

export function patchFingerprint(contents, fail) {
    contents = replaceRequired(contents, /import\s+rs\s+from\s+['"]jsrsasign['"];/, "import { createHash } from 'node:crypto';", fail);
    const replacement = String.raw`{
    const base64 = String(caStr || '')
        .replace(/-----BEGIN[^-]+-----/g, '')
        .replace(/-----END[^-]+-----/g, '')
        .replace(/\s+/g, '');
    const derBuffer = Buffer.from(base64, 'base64');
    const fingerprint = createHash('sha256').update(derBuffer).digest('hex');
    return fingerprint.match(/.{2}/g).join(':').toUpperCase();
}`;
    return replaceFunctionBody(contents, 'generateFingerprint', ['caStr'], replacement, fail);
}

export function precompilePeggyParser(contents, fail) {
    const match = /const\s+grammars\s*=\s*String\.raw`([\s\S]*?)`;/.exec(contents);
    if (!match) {
        fail('missing Peggy grammar');
    }

    const parserSource = peggy.generate(match[1], {
        output: 'source',
        format: 'bare',
    });

    // Keep the upstream exports and the wrapper that supplies grammar callbacks.
    const wrapper = contents
        .replace(match[0], '')
        .replace(/\bimport\s+peggy\s+from\s+['"]peggy['"]\s*;?/, '');
    const output = wrapper.replace(
        /\bpeggy\s*\.\s*generate\s*\(\s*grammars\s*\)/,
        () => `(/* __SUB_STORE_WORKERS_PATCH__PEGGY_PRECOMPILED_PARSER__ */ ${parserSource})`,
    );
    if (output === wrapper || /\bpeggy\s*\.\s*generate\b/.test(output)) {
        fail('expected one peggy.generate(grammars) call');
    }
    return output;
}
