'use strict';
/*
 * scripts/build-extension.js — emit browser-specific zero-warning MV3 manifest, HTML pages
 * (design tokens & panel CSS read directly from src/styles/{tokens,panel}.css), _locales, icons.
 */

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const META_SRC = path.join(SRC_DIR, 'userscript.meta.txt');
const TOKENS_CSS_SRC = path.join(SRC_DIR, 'styles', 'tokens.css');
const PANEL_CSS_SRC = path.join(SRC_DIR, 'styles', 'panel.css');

const argVal = (name, def) => {
  const hit = process.argv.find((a) => a.indexOf(`--${name}=`) === 0);
  return hit ? hit.split('=')[1].trim() : def;
};

const ASSETS_ONLY = process.argv.includes('--assets-only');
const VARIANT = argVal('variant', 'full');
const BROWSER = argVal('browser', 'chromium');
const OUT_ARG = argVal('out', '');

if (!['full', 'image', 'video'].includes(VARIANT)) {
  console.error('[build-extension] ERROR: 未知 --variant=' + VARIANT);
  process.exit(1);
}
if (!['chromium', 'firefox'].includes(BROWSER)) {
  console.error('[build-extension] ERROR: 未知 --browser=' + BROWSER);
  process.exit(1);
}

if (!ASSETS_ONLY) {
  execFileSync(process.execPath, [path.join(__dirname, 'build.mjs'), '--target=extension', `--variant=${VARIANT}`], {
    stdio: 'inherit',
  });
  process.exit(0);
}

const OUT_DIR = OUT_ARG
  ? path.resolve(OUT_ARG)
  : (BROWSER === 'firefox'
    ? path.join(ROOT, 'dist', 'firefox', VARIANT)
    : (VARIANT === 'full' ? path.join(ROOT, 'extension') : path.join(ROOT, 'dist', 'variants', VARIANT)));
const MANIFEST_OUT = path.join(OUT_DIR, 'manifest.json');

const ICON_SIZES = [16, 32, 48, 128];
const MAX_DESCRIPTION = 132;
const MAX_NAME_FIREFOX = 45;

function fail(msg) {
  console.error('[build-extension] ERROR: ' + msg);
  process.exit(1);
}

function parseMetadata(source) {
  const m = source.match(/\/\/ ==UserScript==([\s\S]*?)\/\/ ==\/UserScript==/);
  if (!m) fail('userscript metadata block not found in src/userscript.meta.txt');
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
  if (!cleaned || !/^\d+(\.\d+)*$/.test(cleaned)) fail('cannot derive MV3 version from @version "' + v + '"');
  return cleaned;
}

function clip(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > Math.floor(max * 0.6) ? cut.slice(0, space) : cut).trimEnd();
}

function main() {
  const meta = parseMetadata(fs.readFileSync(META_SRC, 'utf8'));
  if (!meta.version || !meta.name || !meta.description) fail('missing @version/@name/@description in userscript.meta.txt');
  const version = sanitizeVersion(meta.version);

  for (const [k, v] of Object.entries(meta)) {
    if (k === 'description' || k.indexOf('description:') === 0) {
      if (v.indexOf('(' + version + ',') === -1 && v.indexOf('(' + meta.version + ',') === -1) {
        fail('header ' + k + ' 版本号与 @version ' + version + ' 不同步');
      }
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const variantSuffix = VARIANT === 'image' ? ' (Image Only)' : (VARIANT === 'video' ? ' (Video Only)' : '');
  const extName = VARIANT === 'image'
    ? '智能图片反色 (Smart Image Invert)'
    : (VARIANT === 'video' ? '智能视频反色 (Smart Video Invert)' : (meta['name:ext'] || clip(meta.name, MAX_NAME_FIREFOX)));
  if (extName.length > MAX_NAME_FIREFOX) {
    fail('扩展显示名超过 Firefox 上限 ' + MAX_NAME_FIREFOX + ' 字符');
  }

  const manifest = {
    manifest_version: 3,
    name: extName,
    default_locale: 'zh_CN',
    version,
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
    host_permissions: ['<all_urls>'],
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
    const keyInfo = JSON.parse(fs.readFileSync(keyJsonPath, 'utf8'));
    if (!keyInfo || !keyInfo.key) fail('scripts/extension-key.json 缺少 key 字段');
    const { extensionIdFromKeyB64, publicKeyB64FromPrivatePem } = require('./build-crx.js');
    extId = extensionIdFromKeyB64(keyInfo.key);
    if (keyInfo.extensionId && keyInfo.extensionId !== extId) {
      fail('scripts/extension-key.json extensionId 与公钥推导不一致');
    }
    const pemPath = path.join(ROOT, 'crx-private-key.pem');
    if (fs.existsSync(pemPath)) {
      const pemPub = publicKeyB64FromPrivatePem(fs.readFileSync(pemPath, 'utf8'));
      if (pemPub !== keyInfo.key) fail('本机私钥与公钥不匹配');
    }
    if (BROWSER === 'chromium' && VARIANT === 'full') {
      manifest.key = keyInfo.key;
    }
    geckoId = VARIANT === 'full'
      ? (keyInfo.geckoId || null)
      : (keyInfo.geckoId ? keyInfo.geckoId.replace('@', `-${VARIANT}@`) : null);
  }
  if (!geckoId) fail('scripts/extension-key.json 缺少 geckoId');

  // Browser-specific zero-warning manifest fields
  if (BROWSER === 'chromium') {
    manifest.background = { service_worker: 'sw.js' };
  } else {
    manifest.background = { scripts: ['sw.js'] };
    manifest.browser_specific_settings = {
      gecko: {
        id: geckoId,
        data_collection_permissions: { required: ['none'], optional: ['technicalAndInteraction'] },
        strict_min_version: '140.0',
      },
      gecko_android: { strict_min_version: '142.0' },
    };
  }
  fs.writeFileSync(MANIFEST_OUT, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  // Read modular CSS directly from src/styles/{tokens,panel}.css (zero regex slicing)
  const tokenBlock = fs.readFileSync(TOKENS_CSS_SRC, 'utf8').trim();
  const panelCss = fs.readFileSync(PANEL_CSS_SRC, 'utf8').replace(
    '/* SVI_TOKENS_PLACEHOLDER */',
    '/* 设计 token 由上方 SVI_TOKEN_INJECT 占位注入，此处不再重复定义 */'
  );

  // Extract select options from compiled settings-schema.js
  const schemaSandbox = { window: {} };
  require('vm').runInNewContext(fs.readFileSync(path.join(OUT_DIR, 'settings-schema.js'), 'utf8'), schemaSandbox);
  const schemaList = schemaSandbox.window.SVI_SETTINGS_SCHEMA;
  if (!Array.isArray(schemaList) || !schemaList.length) fail('settings-schema.js 未导出 SVI_SETTINGS_SCHEMA');
  const schemaItemByKey = new Map();
  for (const g of schemaList) for (const it of g.items) schemaItemByKey.set(it.key, it);

  const popupSrcDir = path.join(__dirname, 'extension-src');
  let injectedImgFxOptions = 0;
  for (const f of ['popup.html', 'options.html']) {
    const from = path.join(popupSrcDir, f);
    let out = fs.readFileSync(from, 'utf8');
    if (!out.includes('/* SVI_TOKEN_INJECT */')) fail(f + ' missing /* SVI_TOKEN_INJECT */');
    out = out.replace('/* SVI_TOKEN_INJECT */', tokenBlock);
    out = out.replace(/<!-- SVI_SCHEMA_OPTIONS:([A-Za-z0-9_.]+) -->/g, (_, key) => {
      const item = schemaItemByKey.get(key);
      if (!item || item.kind !== 'select' || !Array.isArray(item.options)) fail('SVI_SCHEMA_OPTIONS:' + key + ' invalid');
      if (key === 'imgFxMode') injectedImgFxOptions++;
      return item.options.map((o) => '<option value="' + o[0] + '" data-i18n="schema.opt.' + key + '.' + o[0] + '">' + o[1] + '</option>').join('\n        ');
    });
    if (f === 'popup.html' && injectedImgFxOptions !== 1) fail('popup.html imgFxMode placeholder count != 1');
    if (out.includes('/* SVI_PANEL_CSS_INJECT */')) {
      out = out.replace('/* SVI_PANEL_CSS_INJECT */', panelCss);
    } else if (f === 'options.html') {
      fail('options.html missing /* SVI_PANEL_CSS_INJECT */');
    }
    fs.writeFileSync(path.join(OUT_DIR, f), out, 'utf8');
  }

  // Copy MV3 _locales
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

  // Copy icons when OUT_DIR != extension/
  const srcIcons = path.join(ROOT, 'extension', 'icons');
  const dstIcons = path.join(OUT_DIR, 'icons');
  if (path.resolve(dstIcons) !== path.resolve(srcIcons) && fs.existsSync(srcIcons)) {
    fs.mkdirSync(dstIcons, { recursive: true });
    for (const s of ICON_SIZES) {
      const f = path.join(srcIcons, `icon${s}.png`);
      if (fs.existsSync(f)) fs.copyFileSync(f, path.join(dstIcons, `icon${s}.png`));
    }
  }
  const missingIcons = ICON_SIZES.map((s) => path.join(OUT_DIR, 'icons', `icon${s}.png`)).filter((p) => !fs.existsSync(p));
  if (missingIcons.length) fail('missing icons — run: node scripts/gen-icons.js');

  console.log(`[build-extension] browser=${BROWSER} variant=${VARIANT} version=${version} extId=${extId || 'random'}`);
}

main();
