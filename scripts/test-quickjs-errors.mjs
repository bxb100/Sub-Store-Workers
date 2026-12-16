import assert from 'node:assert/strict';
import test from 'node:test';
import { getQuickJS } from 'quickjs-emscripten';
import { ensureSubStoreQuickJsScriptEngineInstalled } from '../src/adapters/quickjs/substore-script-engine.js';

globalThis.__loadQuickJsModule__ = getQuickJS;
ensureSubStoreQuickJsScriptEngineInstalled();

function runOperator(script) {
    const operator = globalThis.__substore_workers_createDynamicFunction__({
        name: 'operator',
        script,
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
