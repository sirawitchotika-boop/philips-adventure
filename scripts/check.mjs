import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import vm from 'node:vm';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const EXPECTED_THREE_SHA256 = '9274bbcec8d96168626c732b5d31c775aa8cfb7eaa0599bec0c175908a2c1ce2';

function fail(msg) {
  console.error(`FAIL: ${msg}`);
  process.exitCode = 1;
}

function ok(msg) {
  console.log(`OK: ${msg}`);
}

// 1. Verify index.html exists and has valid inline scripts + zero external URLs in script/style/link
const htmlPath = path.join(ROOT, 'index.html');
if (!fs.existsSync(htmlPath)) {
  fail('index.html missing');
  process.exit(1);
}
const html = fs.readFileSync(htmlPath, 'utf8');

const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
let scriptCount = 0;
let m;
while ((m = scriptRegex.exec(html)) !== null) {
  const attrs = m[1] || '';
  const body = m[2] || '';
  const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
  if (srcMatch) {
    const src = srcMatch[1];
    if (/^https?:\/\//i.test(src) || src.startsWith('//')) {
      fail(`External script URL found in index.html: ${src}`);
    } else if (!fs.existsSync(path.join(ROOT, src.replace(/^\.\//, '')))) {
      fail(`Local script file missing: ${src}`);
    } else {
      ok(`Local script verified: ${src}`);
    }
  } else if (body.trim()) {
    scriptCount++;
    try {
      new vm.Script(body, { filename: `index.html#script-${scriptCount}` });
      ok(`Inline script #${scriptCount} syntax valid`);
    } catch (err) {
      fail(`Inline script #${scriptCount} syntax error: ${err.message}`);
    }
  }
}
if (scriptCount === 0) fail('No inline <script> blocks found in index.html');

// Check external stylesheet / link / @import URLs
const linkRegex = /<link\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
while ((m = linkRegex.exec(html)) !== null) {
  const href = m[1];
  if (/^https?:\/\//i.test(href) || href.startsWith('//')) {
    fail(`External <link> URL found in index.html: ${href}`);
  } else if (!fs.existsSync(path.join(ROOT, href.replace(/^\.\//, '')))) {
    fail(`Local <link> file missing: ${href}`);
  } else {
    ok(`Local link verified: ${href}`);
  }
}

const cssImportRegex = /@import\s+(?:url\()?["']?(https?:)?\/\//i;
if (cssImportRegex.test(html)) {
  fail('External CSS @import URL found in index.html');
}

// Check style/src URLs for any accidental external script/style/font/img refs
if (/https?:\/\/cdnjs\.cloudflare\.com/i.test(html)) {
  fail('Leftover cdnjs URL found in index.html');
}

// 2. Verify vendor/three.min.js checksum
const threePath = path.join(ROOT, 'vendor/three.min.js');
if (!fs.existsSync(threePath)) {
  fail('vendor/three.min.js missing');
} else {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(threePath)).digest('hex');
  if (sha !== EXPECTED_THREE_SHA256) {
    fail(`vendor/three.min.js sha256 mismatch: got ${sha}, expected ${EXPECTED_THREE_SHA256}`);
  } else {
    ok(`vendor/three.min.js sha256 matches r128 (${sha.slice(0, 12)}...)`);
  }
}

// 3. Verify sw.js syntax and pre-cache list
const swPath = path.join(ROOT, 'sw.js');
if (!fs.existsSync(swPath)) {
  fail('sw.js missing');
} else {
  const swCode = fs.readFileSync(swPath, 'utf8');
  try {
    new vm.Script(swCode, { filename: 'sw.js' });
    ok('sw.js syntax valid');
  } catch (err) {
    fail(`sw.js syntax error: ${err.message}`);
  }
  const precacheMatch = swCode.match(/PRECACHE_URLS\s*=\s*\[([\s\S]*?)\]/);
  if (!precacheMatch) {
    fail('sw.js PRECACHE_URLS array not found');
  } else {
    const urls = [...precacheMatch[1].matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1]);
    if (urls.length === 0) fail('sw.js PRECACHE_URLS is empty');
    for (const u of urls) {
      const rel = u === './' ? 'index.html' : u.replace(/^\.\//, '');
      const full = path.join(ROOT, rel);
      if (!fs.existsSync(full)) {
        fail(`sw.js precache file missing: ${u}`);
      } else {
        ok(`sw.js precache exists: ${u}`);
      }
    }
  }
}

// 4. Verify manifest.webmanifest JSON and icon files
const manifestPath = path.join(ROOT, 'manifest.webmanifest');
if (!fs.existsSync(manifestPath)) {
  fail('manifest.webmanifest missing');
} else {
  try {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!manifest.name || !manifest.short_name) fail('manifest missing name/short_name');
    if (!Array.isArray(manifest.icons) || manifest.icons.length === 0) fail('manifest missing icons');
    for (const icon of manifest.icons) {
      const p = path.join(ROOT, icon.src.replace(/^\.\//, ''));
      if (!fs.existsSync(p)) {
        fail(`manifest icon missing: ${icon.src}`);
      } else if (fs.statSync(p).size === 0) {
        fail(`manifest icon empty: ${icon.src}`);
      } else {
        ok(`manifest icon verified: ${icon.src} (${icon.sizes} ${icon.purpose || 'any'})`);
      }
    }
  } catch (err) {
    fail(`manifest.webmanifest invalid JSON: ${err.message}`);
  }
}

if (process.exitCode) {
  console.error('Checks FAILED.');
} else {
  console.log('All automated checks PASSED.');
}
