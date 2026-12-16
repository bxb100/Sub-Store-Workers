import assert from 'node:assert/strict';
import test from 'node:test';
import { getQuickJS } from 'quickjs-emscripten';
import { ensureSubStoreQuickJsScriptEngineInstalled } from '../src/adapters/quickjs/substore-script-engine.js';

globalThis.__loadQuickJsModule__ = getQuickJS;
ensureSubStoreQuickJsScriptEngineInstalled();

function runOperator(script, originalScript = script) {
    const operator = globalThis.__substore_workers_createDynamicFunction__({
        name: 'operator',
        script,
        originalScript,
        $substore: { env: {} },
    });
    return operator({ $content: 'input', $files: ['input'], $file: {} });
}

test('file shortcut preserves a structured rejection reason', async () => {
    const reason = { message: 'invalid file', details: { line: 7, fields: ['name'] } };
    await assert.rejects(runOperator(`if ($content) throw ${JSON.stringify(reason)};`), {
        message: `QuickJS promise rejected: ${JSON.stringify(reason)}`,
    });
});

test('QuickJS exceptions retain their name and message', async () => {
    await assert.rejects(runOperator("function operator() { throw new TypeError('invalid file'); }"), error => {
        const prefix = 'QuickJS script threw: ';
        assert.ok(error.message.startsWith(prefix));
        const reason = JSON.parse(error.message.slice(prefix.length));
        assert.equal(reason.name, 'TypeError');
        assert.equal(reason.message, 'invalid file');
        return true;
    });
});

test('string rejection reasons stay readable', async () => {
    await assert.rejects(runOperator("async function operator() { throw 'invalid file'; }"), {
        message: 'QuickJS promise rejected: invalid file',
    });
});

function setRequestPath(t, path) {
    globalThis.__substore_get_active_context__ = () => ({ request: { path } });
    t.after(() => { delete globalThis.__substore_get_active_context__; });
}

test('preview maps the active copy of a shortcut and marks its original source line', async t => {
    setRequestPath(t, '/api/preview/file?test=1');
    const source = [
        '// outside the frame',
        'function main(config) {',
        '    const item = 1;',
        '',
        '    config.rules.push(item);',
        '    return config;',
        '}',
    ].join('\r\n');
    const wrapped = `async function operator(input) {
        if (!input.$files) {
            ${source}
        } else {
            ${source}
            return main({});
        }
    }`;
    await assert.rejects(runOperator(wrapped, source), error => {
        assert.match(error.message, /at main \(user-script\.js:5\)/);
        assert.match(error.message, /at operator \(substore-wrapper\.js:\d+\)/);
        assert.match(error.message, /\n> 5 \|     config\.rules\.push\(item\);\n/);
        assert.doesNotMatch(error.message, /outside the frame|return main/);
        return true;
    });
});

test('preview reports the original location of syntax errors', async t => {
    setRequestPath(t, '/api/preview/sub');
    await assert.rejects(runOperator('function operator() {\n  const value = ;\n}'), error => {
        assert.match(error.message, /user-script\.js:2/);
        assert.match(error.message, /"lineNumber":2/);
        assert.match(error.message, /> 2 \|   const value = ;/);
        return true;
    });
});

test('downloads get mapped stack locations without the script text', async t => {
    setRequestPath(t, '/download/file/test');
    await assert.rejects(runOperator('$content = 1;\nmissingList.push(123);'), error => {
        assert.match(error.message, /user-script\.js:2/);
        assert.doesNotMatch(error.message, /push\(123\)/);
        return true;
    });
});
