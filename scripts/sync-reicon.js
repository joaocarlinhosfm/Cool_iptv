/**
 * VORTA · Gerador de Sprite SVG Offline a partir de Reicon (https://reicon.dev/docs/vanilla)
 *
 * Uso (no Codespace ou localmente):
 *   npm install -D reicon
 *   npm run icons:sync
 *
 * Mantém a arquitetura "zero build step" da Android WebView: gera os <symbol>
 * diretamente em www/index.html entre REICON_SPRITE:START e REICON_SPRITE:END,
 * com pares Outline (strokeWidth 1.5) e Filled (fill="currentColor").
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const INDEX_PATH = path.resolve(__dirname, '../www/index.html');
const START_MARKER = '<!-- REICON_SPRITE:START -->';
const END_MARKER = '<!-- REICON_SPRITE:END -->';

export const REICON_ICON_MAP = [
  { id: 'i-home', candidates: ['Home', 'House'], weight: 'Outline' },
  { id: 'i-home-filled', candidates: ['Home', 'House'], weight: 'Filled' },
  { id: 'i-jogos', candidates: ['Trophy', 'Football', 'SoccerBall', 'Award'], weight: 'Outline' },
  { id: 'i-jogos-filled', candidates: ['Trophy', 'Football', 'SoccerBall', 'Award'], weight: 'Filled' },
  { id: 'i-cinema', candidates: ['Film', 'Clapperboard', 'Video'], weight: 'Outline' },
  { id: 'i-cinema-filled', candidates: ['Film', 'Clapperboard', 'Video'], weight: 'Filled' },
  { id: 'i-channels', candidates: ['Tv', 'Monitor', 'Display'], weight: 'Outline' },
  { id: 'i-channels-filled', candidates: ['Tv', 'Monitor', 'Display'], weight: 'Filled' },
  { id: 'i-perfil', candidates: ['User', 'UserCircle', 'Person'], weight: 'Outline' },
  { id: 'i-perfil-filled', candidates: ['User', 'UserCircle', 'Person'], weight: 'Filled' },
  { id: 'i-server', candidates: ['Server', 'Database'], weight: 'Outline' },
  { id: 'i-link', candidates: ['Link', 'Link2'], weight: 'Outline' },
  { id: 'i-folder', candidates: ['Folder', 'FolderOpen'], weight: 'Outline' },
  { id: 'i-chev', candidates: ['ChevronRight'], weight: 'Outline' },
  { id: 'i-chev-up', candidates: ['ChevronUp'], weight: 'Outline' },
  { id: 'i-chev-down', candidates: ['ChevronDown'], weight: 'Outline' },
  { id: 'i-back', candidates: ['ChevronLeft', 'ArrowLeft'], weight: 'Outline' },
  { id: 'i-close', candidates: ['X', 'Close'], weight: 'Outline' },
  { id: 'i-search', candidates: ['Search', 'MagnifyingGlass'], weight: 'Outline' },
  { id: 'i-menu', candidates: ['Menu', 'AlignLeft'], weight: 'Outline' },
  { id: 'i-eye', candidates: ['Eye'], weight: 'Outline' },
  { id: 'i-sync', candidates: ['RefreshCw', 'Refresh', 'RotateCw'], weight: 'Outline' },
  { id: 'i-trash', candidates: ['Trash2', 'Trash'], weight: 'Outline' },
  { id: 'i-plus', candidates: ['Plus'], weight: 'Outline' },
  { id: 'i-check', candidates: ['Check'], weight: 'Outline' },
  { id: 'i-star', candidates: ['Star'], weight: 'Outline' },
  { id: 'i-star-filled', candidates: ['Star'], weight: 'Filled' },
  { id: 'i-bookmark', candidates: ['Bookmark'], weight: 'Outline' },
  { id: 'i-bookmark-filled', candidates: ['Bookmark'], weight: 'Filled' },
  { id: 'i-play', candidates: ['Play'], weight: 'Filled' },
  { id: 'i-pause', candidates: ['Pause'], weight: 'Filled' },
  { id: 'i-skip-prev', candidates: ['SkipBack'], weight: 'Filled' },
  { id: 'i-skip-next', candidates: ['SkipForward'], weight: 'Filled' },
  { id: 'i-settings', candidates: ['Settings', 'Cog'], weight: 'Outline' },
  { id: 'i-lock', candidates: ['Lock'], weight: 'Outline' },
  { id: 'i-unlock', candidates: ['Unlock', 'LockOpen'], weight: 'Outline' },
  { id: 'i-aspect', candidates: ['Maximize2', 'Maximize', 'Expand'], weight: 'Outline' },
  { id: 'i-sun', candidates: ['Sun'], weight: 'Outline' },
  { id: 'i-volume', candidates: ['Volume2', 'Volume'], weight: 'Outline' },
  { id: 'i-info', candidates: ['Info', 'InfoCircle'], weight: 'Outline' },
  { id: 'i-ch-stack', candidates: ['Layers', 'LayoutGrid'], weight: 'Outline' },
  { id: 'i-clock', candidates: ['Clock'], weight: 'Outline' },
  { id: 'i-filter', candidates: ['Filter', 'SlidersHorizontal'], weight: 'Outline' },
  { id: 'i-tune', candidates: ['Sliders', 'SlidersHorizontal'], weight: 'Outline' },
  { id: 'i-trophy', candidates: ['Trophy', 'Award'], weight: 'Outline' },
  { id: 'i-shield', candidates: ['ShieldCheck', 'Shield'], weight: 'Outline' },
  { id: 'i-arrow-right', candidates: ['ArrowRight'], weight: 'Outline' },
  { id: 'i-more', candidates: ['MoreHorizontal', 'Ellipsis'], weight: 'Outline' },
  { id: 'i-calendar', candidates: ['Calendar'], weight: 'Outline' },
  { id: 'i-heart', candidates: ['Heart'], weight: 'Outline' },
  { id: 'i-heart-filled', candidates: ['Heart'], weight: 'Filled' },
  { id: 'i-check-circle', candidates: ['CheckCircle', 'CheckCircle2'], weight: 'Outline' },
  { id: 'i-check-circle-filled', candidates: ['CheckCircle', 'CheckCircle2'], weight: 'Filled' }
];

export function extractSymbolFromReiconSvg(id, rawSvg, weight = 'Outline') {
  const vbMatch = String(rawSvg || '').match(/viewBox="([^"]+)"/i);
  const viewBox = vbMatch ? vbMatch[1] : '0 0 24 24';
  const innerMatch = String(rawSvg || '').match(/<svg[^>]*>([\s\S]*?)<\/svg>/i);
  if (!innerMatch) return null;
  let inner = innerMatch[1].replace(/\s+/g, ' ').trim();
  if (weight === 'Filled') {
    inner = inner.replace(/<(path|circle|rect|polygon)(?![^>]*fill=)/gi, '<$1 fill="currentColor" stroke="none"');
  }
  return `    <symbol id="${id}" viewBox="${viewBox}">${inner}</symbol>`;
}

async function run() {
  let reiconMod;
  try {
    reiconMod = await import('reicon');
  } catch {
    console.error('[VORTA] Pacote "reicon" não instalado. Executa: npm install -D reicon && npm run icons:sync');
    process.exit(1);
  }

  const html = fs.readFileSync(INDEX_PATH, 'utf8');
  const startIdx = html.indexOf(START_MARKER);
  const endIdx = html.indexOf(END_MARKER);
  if (startIdx < 0 || endIdx < 0 || endIdx <= startIdx) {
    throw new Error('Marcadores REICON_SPRITE não encontrados em www/index.html');
  }

  const existingBlock = html.slice(startIdx + START_MARKER.length, endIdx);
  const existingById = new Map();
  for (const m of existingBlock.matchAll(/<symbol\s+id="([^"]+)"[^>]*>[\s\S]*?<\/symbol>/g)) {
    existingById.set(m[1], `    ${m[0].trim()}`);
  }

  const lines = [];
  let synced = 0;
  for (const entry of REICON_ICON_MAP) {
    let iconFn = null;
    for (const name of entry.candidates) {
      if (reiconMod[name] && typeof reiconMod[name].toSvg === 'function') {
        iconFn = reiconMod[name];
        break;
      }
    }
    if (iconFn) {
      const svgStr = iconFn.toSvg({
        size: 24,
        color: 'currentColor',
        weight: entry.weight,
        strokeWidth: 1.5
      });
      const sym = extractSymbolFromReiconSvg(entry.id, svgStr, entry.weight);
      if (sym) {
        lines.push(sym);
        synced += 1;
        continue;
      }
    }
    if (existingById.has(entry.id)) {
      lines.push(existingById.get(entry.id));
    }
  }

  const nextHtml =
    html.slice(0, startIdx + START_MARKER.length) +
    '
' +
    lines.join('
') +
    '
    ' +
    html.slice(endIdx);

  fs.writeFileSync(INDEX_PATH, nextHtml, 'utf8');
  console.log(`[VORTA] Sprite Reicon atualizado em www/index.html (${synced}/${REICON_ICON_MAP.length} sincronizados via reicon).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run().catch((err) => {
    console.error('[VORTA] Erro ao sincronizar Reicon:', err?.message || err);
    process.exit(1);
  });
}
