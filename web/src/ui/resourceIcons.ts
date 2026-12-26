import { t, type MessageKey } from '../i18n/index.ts';
import { ti, type TablerIconName } from './icons.ts';

export type InlineResourceKey = 'fuel' | 'biomass' | 'mineral' | 'pop' | 'research' | 'gate_cipher';

export interface InlineResourceSpec {
  readonly icon: TablerIconName;
  readonly color: string;
  readonly labelKey: MessageKey;
}

export const INLINE_RESOURCE_META: Record<InlineResourceKey, InlineResourceSpec> = {
  fuel: { icon: 'flame', color: '#f2b66d', labelKey: 'telemetry.fuel' },
  biomass: { icon: 'leaf', color: '#5ce0a0', labelKey: 'telemetry.biomass' },
  mineral: { icon: 'diamond', color: '#df9b74', labelKey: 'telemetry.mineral' },
  pop: { icon: 'user', color: '#b38cf7', labelKey: 'telemetry.pop' },
  research: { icon: 'microscope', color: '#4fd1c5', labelKey: 'tab.tech' },
  gate_cipher: { icon: 'aperture', color: '#38e8ff', labelKey: 'sp.kind.gate_cipher' },
};

const RESOURCE_KEYS: readonly InlineResourceKey[] = [
  'fuel',
  'biomass',
  'mineral',
  'pop',
  'research',
  'gate_cipher',
];

function escHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

/** Renders a single inline colored resource icon with localized tooltip/aria-label. */
export function renderResourceIcon(key: InlineResourceKey, size = 13): string {
  const meta = INLINE_RESOURCE_META[key];
  const label = t(meta.labelKey);
  return `<span class="res-inline-icon" title="${escHtml(label)}" aria-label="${escHtml(label)}">${ti(meta.icon, { size, color: meta.color })}</span>`;
}

/** Renders an inline icon + tabular value chip (e.g. fuel cost, cap bonus, stat). */
export function renderResourceAmount(
  key: InlineResourceKey,
  value: string,
  size = 12,
): string {
  const meta = INLINE_RESOURCE_META[key];
  const label = t(meta.labelKey);
  return `<span class="res-inline-val" title="${escHtml(label)}">${ti(meta.icon, { size, color: meta.color })}${escHtml(value)}</span>`;
}

/** Escapes text and replaces `{fuel}`, `{biomass}`, `{mineral}`, `{pop}`, `{research}` with inline icons. */
export function renderResourceTextHtml(text: string, size = 13): string {
  let html = escHtml(text);
  for (const key of RESOURCE_KEYS) {
    const token = `{${key}}`;
    if (html.includes(token)) {
      html = html.replaceAll(token, renderResourceIcon(key, size));
    }
  }
  return html;
}

/** Replaces `{fuel}`, `{biomass}`, `{mineral}`, `{pop}`, `{research}` with localized names for plain-text attributes. */
export function formatResourceTextPlain(text: string): string {
  let out = text;
  for (const key of RESOURCE_KEYS) {
    const token = `{${key}}`;
    if (out.includes(token)) {
      out = out.replaceAll(token, t(INLINE_RESOURCE_META[key].labelKey));
    }
  }
  return out;
}
