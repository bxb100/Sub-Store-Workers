# Sub-Store build patches

Workers and Deno share the same Vite adapter. Each build gets a fresh patch set. The adapter normalizes module IDs and passes paths relative to `sub-store/backend/src/` to the registry.

```mermaid
flowchart TD
    subgraph Before
        A[Vite plugin] --> B[Inline path checks and rewrites]
        A --> C[Per-file flags and counters]
        C --> D[Separate list of required files]
    end
    subgraph After
        T[Tests and build configs] --> V[Vite adapter]
        V --> P[Patch set]
        P --> R[Shared runtime rewrites]
        P --> F[File handlers]
        F --> M[Required patch registry]
        F --> O[CORS and Peggy]
        P --> E[Build verification]
        E --> M
    end
```

Add a required patch by pairing its exact path with its handler in `REQUIRED_PATCHES` in [patches/index.js](../patches/index.js). A handler receives the source after runtime rewrites and a failure callback. The registry counts successful changes. When a build loads backend code, each required handler must run exactly once. An existing Rollup error takes precedence over the count check.

Use `replaceRequired` for literal or regex substitutions. It inserts replacement text verbatim, including dollar signs. For function rewrites, `replaceFunctionBody` checks the signature and replaces only the body so adjacent exports survive. For grammars, see [Peggy precompilation](peggy-precompilation.md).

The processor patch passes the original script alongside each generated shortcut. QuickJS reports the original line as `user-script.js` and labels generated frames `substore-wrapper.js`. File, subscription, and collection previews include up to two lines on either side of the first mapped frame. Sub-Store also logs preview errors, including the excerpt. Errors without a source location retain their original reason.

Run `pnpm run test:substore-transform` and `node --test scripts/test-quickjs-errors.mjs` for fixture coverage and `deslop-please --lang js sub-store-workers/patches` for module dependencies. Verify upstream compatibility with `pnpm run build:workers` and `pnpm exec vite build --config vite.deno-substore.config.js`.

## Sub-Store Frontend dist patch

The Cloudflare Pages deployment workflow downloads the upstream `dist.zip` and runs `node scripts/patch-frontend.mjs frontend-dist/dist` via [patches/frontend.js](../patches/frontend.js):

- **Error toast layout (`css/main.css` and `css/main.css.gz`)**: Appends overrides for `.Toastify__toast--error` so desktop viewports (`>= 481px`) expand adaptively up to `min(760px, calc(100vw - 32px))` while keeping non-error toasts at `320px`, and constrains `.Toastify__toast-body > div:last-child` with `overflow-y: auto` and `overscroll-behavior: contain` up to `min(80vh, 800px)` (or `80dvh` when supported) so long error stacks stay scrollable instead of clipping.
- **PWA cache busting (`sw.js`)**: Recomputes the MD5 revision of `css/main.css` in Workbox `precacheAndRoute`, renames the runtime `CacheFirst` `asset-cache` to `asset-cache-<rev8>`, and appends `install` (`self.skipWaiting()`) and `activate` (`self.clients.claim()` plus deletion of unversioned `asset-cache` and stale `asset-cache-*` entries) listeners so open and already-installed PWAs pick up the new styles immediately.
- **CI cache key and Production deploy**: [scripts/check-updates.js](../scripts/check-updates.js) combines the upstream tag with `getFrontendPatchFingerprint()` (`<version>+patch-<hash>`) when tracking `.last-frontend-version` in [.github/workflows/deploy.yml](../.github/workflows/deploy.yml). `build-frontend` downloads, patches, and uploads the `sub-store-frontend-dist` artifact, and `deploy-frontend` downloads that artifact into a clean runner with no git checkout so Cloudflare Pages updates Production rather than a `multi-tenant` preview branch.

Run `pnpm run test:frontend-patch` to verify CSS injection, gzip sync, service worker precache/cache cleanup, and patch fingerprint stability.
