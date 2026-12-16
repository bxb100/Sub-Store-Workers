export function replaceRequired(source, pattern, replacement, fail) {
    const result = source.replace(pattern, () => replacement);
    if (result === source) fail(`missing patch target ${pattern}`);
    return result;
}
