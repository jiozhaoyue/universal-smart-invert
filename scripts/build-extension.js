'use strict';
/*
 * scripts/build-extension.js — emit MV3 extension manifest, HTML pages (with design tokens,
 * panel CSS & schema select options injected directly from src/*.ts), _locales, and icons.
 *
 * When invoked standalone (`node scripts/build-extension.js`), delegates to `scripts/build.mjs
 * --target=extension` so all 7 TypeScript extension bundles (content.js, sw.js, popup.js,
 * options.js, ui-controls.js, settings-schema.js, i18n.js) are compiled first.
 * When invoked by `scripts/build.mjs` with `--assets-only`, emits manifest + static assets directly.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const META_SRC = path.join(SRC_DIR, 'userscript.meta.txt');
const STYLES_SRC = path.join(SRC_DIR, 'core', 'styles.ts');
const SCHEMA_SRC = path.join(SRC_DIR, 'core', 'ui-controls-schema.ts');

const ASSETS_ONLY = process.argv.includes('--assets-only');
const VARIANT_ARG = process.argv.find((a) => a.indexOf('--variant=') === 0);
const VARIANT = VARIANT_ARG ? VARIANT_ARG.split('=')[1].trim() : 'full';
if (['full', 'image', 'video'].indexOf(VARIANT) === -1) {
  console.error('[build-extension] ERROR: 未知 --variant=' + VARIANT + ' (仅支持 full | image | video)');
  process.exit(1);
}

// Standalone invocation: run the full TS->esbuild extension pipeline via build.mjs
if (!ASSETS_ONLY) {
  execFileSync(process.execPath, [path.join(__dirname, 'build.mjs'), '--target=extension', `--variant=${VARIANT}`], {
    stdio: 'inherit',
  });
  process.exit(0);
}

const OUT_DIR = VARIANT === 'full' ? path.join(ROOT, 'extension') : path.join(ROOT, 'dist', 'variants', VARIANT);
const MANIFEST_OUT = path.join(OUT_DIR, 'manifest.json');

const ICON_SIZES = [16, 32, 48, 128];
const MAX_DESCRIPTION = 132; // Chrome limit for manifest.description
const MAX_NAME_FIREFOX = 45; // Firefox limit for manifest.name (stricter than Chrome)

function fail(msg) {
  console.error('[build-extension] ERROR: ' + msg);
  process.exit(1);
}

function parseMetadata(source) {
  const m = source.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  if (!m) fail('userscript metadata block (==UserScript==) not found in src/userscript.meta.txt');
  const out = {};
  const re = /^\/\/\s*@([^\s]+)\s+(.*)$/gm;
  let match;
  while ((match = re.exec(m[1])) !== null) {
    const key = match[1].trim();
    const value = match[2].trim();
    if (out[key] === undefined) out[key] = value;
  }
  return out;
}

function sanitizeVersion(v) {
  const cleaned = String(v || '').replace(/-(?:alpha|beta|rc|pre)\.?(\d+)/i, '.$1').replace(/[^0-9.]/g, '').replace(/^\.+|\.+$/g, '');
  if (!cleaned || !/^\d+(\.\d+)*$/.test(cleaned)) fail('cannot derive an MV3 version from @version "' + v + '"');
  return cleaned;
}

function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > Math.floor(max * 0.6) ? cut.slice(0, space) : cut).trimEnd();
}

function main() {
  const metaSource = fs.readFileSync(META_SRC, 'utf8');
  const meta = parseMetadata(metaSource);

  if (!meta.version) fail('@version not found in src/userscript.meta.txt');
  if (!meta.name) fail('@name not found in src/userscript.meta.txt');
  if (!meta.description) fail('@description not found in src/userscript.meta.txt');
  const version = sanitizeVersion(meta.version);

  for (const [k, v] of Object.entries(meta)) {
    if (k === 'description' || k.indexOf('description:') === 0) {
      if (v.indexOf('(' + version + ',') === -1 && v.indexOf('(' + meta.version + ',') === -1) {
        fail('header ' + k + ' 的内嵌版本号与 @version ' + version + ' 不同步: ' + v.slice(0, 60));
      }
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const variantSuffix = VARIANT === 'image' ? ' (Image Only)' : (VARIANT === 'video' ? ' (Video Only)' : '');
  const extName = VARIANT === 'image'
    ? '智能图片反色 (Smart Image Invert)'
    : (VARIANT === 'video' ? '智能视频反色 (Smart Video Invert)' : (meta['name:ext'] || clip(meta.name, MAX_NAME_FIREFOX)));
  if (extName.length > MAX_NAME_FIREFOX) {
    fail('扩展显示名超过 Firefox 上限 ' + MAX_NAME_FIREFOX + ' 字符 (当前 ' + extName.length + '): "' + extName + '"');
  }

  const manifest = {
    manifest_version: 3,
    name: extName,
    default_locale: 'zh_CN',
    version: version,
    description: clip(meta.description + variantSuffix, MAX_DESCRIPTION),
    icons: {},
    action: {
      default_popup: 'popup.html',
      default_title: extName,
      default_icon: {},
    },
    options_ui: {
      page: 'options.html',
      open_in_tab: true,
    },
    permissions: ['storage'],
    content_scripts: [
      {
        matches: ['<all_urls>', 'file://*/*'],
        js: ['content.js'],
        run_at: 'document_start',
        all_frames: true,
      },
    ],
  };
  for (const size of ICON_SIZES) {
    manifest.icons[String(size)] = `icons/icon${size}.png`;
    manifest.action.default_icon[String(size)] = `icons/icon${size}.png`;
  }

  let extId = null;
  let geckoId = null;
  const keyJsonPath = path.join(__dirname, 'extension-key.json');
  if (fs.existsSync(keyJsonPath)) {
    let keyInfo;
    try {
      keyInfo = JSON.parse(fs.readFileSync(keyJsonPath, 'utf8'));
    } catch (e) {
      fail('scripts/extension-key.json 不是合法 JSON: ' + e.message);
    }
    if (!keyInfo || !keyInfo.key) fail('scripts/extension-key.json 缺少 key 字段');
    const { extensionIdFromKeyB64, publicKeyB64FromPrivatePem } = require('./build-crx.js');
    extId = extensionIdFromKeyB64(keyInfo.key);
    if (keyInfo.extensionId && keyInfo.extensionId !== extId) {
      fail('scripts/extension-key.json 自身不自洽: extensionId=' + keyInfo.extensionId + ' 但 key 推导出 ' + extId);
    }
    const pemPath = path.join(ROOT, 'crx-private-key.pem');
    if (fs.existsSync(pemPath)) {
      const pemPub = publicKeyB64FromPrivatePem(fs.readFileSync(pemPath, 'utf8'));
      if (pemPub !== keyInfo.key) {
        fail('本机签名私钥与 key 文件里的公钥不匹配');
      }
    }
    manifest.key = keyInfo.key;
    geckoId = VARIANT === 'full'
      ? (keyInfo.geckoId || null)
      : (keyInfo.geckoId ? keyInfo.geckoId.replace('@', `-${VARIANT}@`) : null);
  }
  if (!geckoId) {
    fail('scripts/extension-key.json 缺少 geckoId —— Firefox MV3 签名必需');
  }

  manifest.browser_specific_settings = {
    gecko: {
      id: geckoId,
      data_collection_permissions: { required: ['none'] },
      strict_min_version: '140.0',
    },
    gecko_android: { strict_min_version: '142.0' },
  };
  manifest.host_permissions = ['<all_urls>'];
  manifest.background = { service_worker: 'sw.js', scripts: ['sw.js'] };
  if (VARIANT !== 'full' && manifest.key) delete manifest.key;
  fs.writeFileSync(MANIFEST_OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Inject design tokens + panel CSS directly from src/core/styles.ts (single canonical source)
  const stylesSource = fs.readFileSync(STYLES_SRC, 'utf8');
  let tokenLines = 0;
  const tokenBlock = (() => {
    const m = /\/\* v6\.4-TOKENS-START \*\/([\s\S]*?)\/\* v6\.4-TOKENS-END \*\//.exec(stylesSource);
    if (!m) fail('design tokens not found in src/core/styles.ts (expected v6.4-TOKENS-START/END)');
    tokenLines = m[1].trim().split('\n').length;
    return m[1];
  })();

  const panelCss = (() => {
    const m = /(?:const|var) css = `([\s\S]*?)`;/.exec(stylesSource);
    if (!m) fail('panel CSS template not found in src/core/styles.ts');
    const stripped = m[1].replace(/\/\* v6\.4-TOKENS-START \*\/[\s\S]*?\/\* v6\.4-TOKENS-END \*\//,
      '/* 设计 token 由上方 SVI_TOKEN_INJECT 占位注入，此处不再重复定义 */');
    if (stripped === m[1]) fail('panel CSS 里没找到 v6.4-TOKENS 块');
    return stripped;
  })();

  // Extract select options for popup.html directly from compiled settings-schema.js
  const schemaOutPath = path.join(OUT_DIR, 'settings-schema.js');
  const schemaSandbox = { window: {} };
  require('vm').runInNewContext(fs.readFileSync(schemaOutPath, 'utf8'), schemaSandbox);
  const schemaList = schemaSandbox.window.SVI_SETTINGS_SCHEMA;
  if (!Array.isArray(schemaList) || !schemaList.length) {
    fail('settings-schema.js 未导出 SVI_SETTINGS_SCHEMA');
  }
  const schemaItemByKey = new Map();
  for (const g of schemaList) for (const it of g.items) schemaItemByKey.set(it.key, it);

  const HTML_FILES = ['popup.html', 'options.html'];
  const popupSrcDir = path.join(__dirname, 'extension-src');
  let injectedImgFxOptions = 0;
  for (const f of HTML_FILES) {
    const from = path.join(popupSrcDir, f);
    if (!fs.existsSync(from)) fail('HTML source missing: ' + path.relative(ROOT, from));
    let out = fs.readFileSync(from, 'utf8');
    if (out.indexOf('/* SVI_TOKEN_INJECT */') < 0) {
      fail(f + ' is missing /* SVI_TOKEN_INJECT */ placeholder');
    }
    out = out.replace('/* SVI_TOKEN_INJECT */', tokenBlock.trim());
    if (f === 'popup.html' && out.indexOf('<!-- SVI_SCHEMA_OPTIONS:imgFxMode -->') < 0) {
      fail('popup.html is missing <!-- SVI_SCHEMA_OPTIONS:imgFxMode --> placeholder');
    }
    out = out.replace(/<!-- SVI_SCHEMA_OPTIONS:([A-Za-z0-9_.]+) -->/g, (whole, key) => {
      const item = schemaItemByKey.get(key);
      if (!item || item.kind !== 'select' || !Array.isArray(item.options)) {
        fail('SVI_SCHEMA_OPTIONS:' + key + ' — schema 中无此 select 项');
      }
      if (key === 'imgFxMode') injectedImgFxOptions++;
      return item.options.map((o) => '<option value="' + o[0] + '" data-i18n="schema.opt.' + key + '.' + o[0] + '">' + o[1] + '</option>').join('\n        ');
    });
    if (f === 'popup.html' && injectedImgFxOptions !== 1) {
      fail('popup.html 的 imgFxMode 占位注入了 ' + injectedImgFxOptions + ' 次 (应为 1)');
    }
    if (out.indexOf('/* SVI_PANEL_CSS_INJECT */') >= 0) {
      out = out.replace('/* SVI_PANEL_CSS_INJECT */', panelCss);
    } else if (f === 'options.html') {
      fail('options.html is missing /* SVI_PANEL_CSS_INJECT */ placeholder');
    }
    fs.writeFileSync(path.join(OUT_DIR, f), out, 'utf8');
  }

  // Copy MV3 official i18n _locales
  const localesSrc = path.join(popupSrcDir, '_locales');
  if (fs.existsSync(localesSrc)) {
    for (const loc of fs.readdirSync(localesSrc)) {
      const srcMsg = path.join(localesSrc, loc, 'messages.json');
      if (!fs.existsSync(srcMsg)) continue;
      const dstDir = path.join(OUT_DIR, '_locales', loc);
      fs.mkdirSync(dstDir, { recursive: true });
      fs.writeFileSync(path.join(dstDir, 'messages.json'), fs.readFileSync(srcMsg, 'utf8'), 'utf8');
    }
  }

  // Copy icons for non-full variants
  if (VARIANT !== 'full') {
    const srcIcons = path.join(ROOT, 'extension', 'icons');
    const dstIcons = path.join(OUT_DIR, 'icons');
    if (fs.existsSync(srcIcons)) {
      fs.mkdirSync(dstIcons, { recursive: true });
      for (const s of ICON_SIZES) {
        const f = path.join(srcIcons, `icon${s}.png`);
        if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dstIcons, `icon${s}.png`));
      }
    }
  }
  const missingIcons = ICON_SIZES
    .map((s) => path.join(OUT_DIR, 'icons', `icon${s}.png`))
    .filter((p) => !fs.existsSync(p));
  if (missingIcons.length) {
    fail('missing icons (' + missingIcons.map((p) => path.relative(ROOT, p)).join(', ') + ') — run: node scripts/gen-icons.js');
  }

  console.log('[build-extension] variant=' + VARIANT + ' version=' + version + ' extId=' + (extId || 'random') + ' tokens=' + tokenLines + 'L');
}

main();
