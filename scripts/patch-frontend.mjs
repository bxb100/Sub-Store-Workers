#!/usr/bin/env node

import path from 'node:path';
import { patchFrontendDist } from '../patches/frontend.js';

const distDir = process.argv[2];
if (!distDir) {
    console.error('Usage: node scripts/patch-frontend.mjs <dist-dir>');
    process.exit(1);
}

const resolvedDir = path.resolve(distDir);
const { cssRevision, assetCacheName, gzipUpdated } = await patchFrontendDist(resolvedDir);
console.log(
    `Patched frontend dist at ${resolvedDir} (cssRevision=${cssRevision}, assetCacheName=${assetCacheName}, gzipUpdated=${gzipUpdated})`,
);
