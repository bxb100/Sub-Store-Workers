# Peggy precompilation

Workers and Deno share the Peggy transform in [patches/backend.js](../patches/backend.js). Sub-Store 2.44.52 imports `setLoonInterfaceOption` from the Loon parser and also passes it to the grammar through the parser options. Replacing the whole module drops both uses.

```mermaid
flowchart LR
    A[Upstream parser module] --> B[Replace entire module] --> C[Default export only]
    A --> D[Precompile the grammar in place] --> E[Original exports and parser callbacks]
```

The transform removes the Peggy import and raw grammar, then substitutes the generated source for `peggy.generate(grammars)`. The upstream wrapper controls lazy initialization, callback injection, and result processing for Loon, Surge, and QX.

Run `pnpm run test:substore-transform` to check the exported helper and its use inside a grammar. Run `pnpm run build:workers` with the target backend release to verify that Rollup resolves the imports.
