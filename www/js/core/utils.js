/**
 * Utilitários partilhados VORTA (v2.7.1)
 */

export const APP_VERSION = '2.26.0';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
