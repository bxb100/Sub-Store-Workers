const LINE_BREAK = /\r\n|[\n\r\u2028\u2029]/;
const PREVIEW_PATH = /^\/api\/preview\/(?:file|sub|collection)\/?(?:\?|$)/;

function sourceFrame(lines, line) {
    const first = Math.max(1, line - 2);
    const last = Math.min(lines.length, line + 2);
    const width = String(last).length;
    const frame = [];
    for (let number = first; number <= last; number++) {
        const text = lines[number - 1];
        const excerpt = text.length > 240 ? text.slice(0, 240) + '…' : text;
        const marker = number === line ? '>' : ' ';
        frame.push(`${marker} ${String(number).padStart(width)} | ${excerpt}`);
    }
    return frame.join('\n');
}

export function scriptDiagnostics(reason, wrapper, original, path) {
    if (typeof original !== 'string' || !original || typeof reason?.stack !== 'string') return { reason };

    // Each shortcut branch embeds a separate copy of the original script.
    const lines = original.split(LINE_BREAK);
    const starts = [];
    let offset = 0;
    let line = 1;
    while (offset < wrapper.length) {
        const start = wrapper.indexOf(original, offset);
        if (start === -1) break;
        line += wrapper.slice(offset, start).split(LINE_BREAK).length - 1;
        starts.push(line);
        line += lines.length - 1;
        offset = start + original.length;
    }
    function mapLine(generated) {
        const start = starts.find(first => generated >= first && generated < first + lines.length);
        return start === undefined ? undefined : generated - start + 1;
    }

    let firstLine;
    const stack = reason.stack.replace(/substore-wrapper\.js:(\d+)/g, (location, number) => {
        const mapped = mapLine(Number(number));
        if (!mapped) return location;
        firstLine ??= mapped;
        return `user-script.js:${mapped}`;
    });
    const result = { ...reason, stack };
    const syntaxLine = reason.fileName === 'substore-wrapper.js' && mapLine(reason.lineNumber);
    if (syntaxLine) {
        result.fileName = 'user-script.js';
        result.lineNumber = syntaxLine;
        firstLine ??= syntaxLine;
    }
    const frame = firstLine && PREVIEW_PATH.test(path) ? sourceFrame(lines, firstLine) : undefined;
    return { reason: result, frame };
}
