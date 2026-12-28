import type { AbilityTargetMode, ActiveAbilityKind, ActiveAbilityState } from '../abilities.ts';
import { t } from '../i18n/index.ts';
import { patchHtml } from './domPatch.ts';
import { ICON_COLORS, ti, type TablerIconName } from './icons.ts';
import { renderResourceAmount, renderResourceTextHtml } from './resourceIcons.ts';
import { formatDurationYears, formatSpeedPerYear } from './timeFormat.ts';

const touchControls = window.matchMedia('(pointer: coarse)');

const ABILITY_META: Record<ActiveAbilityKind, { icon: TablerIconName; accent: string }> = {
  teleport: { icon: 'sparkles', accent: '#c084fc' },
  blackhole: { icon: 'atom-2', accent: '#f472b6' },
  torpedo: { icon: 'rocket', accent: ICON_COLORS.rocket },
};

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function abilityButton(ab: ActiveAbilityState, targeting: boolean): string {
  const { icon, accent } = ABILITY_META[ab.kind];
  const label = esc(t(`ability.${ab.kind}`));
  const ready = ab.status === 'ready';
  const cdPct = ab.status === 'cooldown'
    ? Math.max(0, Math.min(100, Math.round((1 - ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal)) * 100)))
    : ready ? 100 : 0;
  const statusHtml = ready
    ? `<span class="is-ready">${esc(t('ability.ready'))}</span>`
    : ab.status === 'staffing'
      ? `<span class="is-warn">${esc(t('ability.staffing'))}</span>`
      : ab.status === 'cooldown'
        ? `<span>${esc(formatDurationYears(ab.cooldownRemaining))}</span>`
        : ab.status === 'no_fuel'
          ? `<span class="is-warn">${renderResourceTextHtml(t('ability.no_fuel', { amount: Math.round(ab.fuelCost) }), 11)}</span>`
          : `<span>${esc(t('ship.slot_off'))}</span>`;
  const limit = ab.kind === 'torpedo' ? formatSpeedPerYear(ab.range) : `${Math.round(ab.range)}km`;
  const cost = ab.fuelCost > 0 ? renderResourceAmount('fuel', String(Math.round(ab.fuelCost)), 11) : '';
  return `<button
    type="button"
    class="ability-btn ${targeting ? 'is-targeting' : ''}"
    style="--ab-accent:${accent}"
    data-key="ab-${ab.kind}"
    data-ability="${ab.kind}"
    ${ready ? '' : 'disabled'}
    aria-pressed="${targeting}"
    title="${label} (${ab.hotkey})"
  >
    <span class="ability-btn-icon">${ti(icon, { size: 17, color: ready ? accent : '#68809b' })}</span>
    <span class="ability-btn-head"><span class="ability-btn-name">${label}</span><kbd>${ab.hotkey}</kbd></span>
    <span class="ability-btn-meta">${statusHtml}${cost}${ab.range > 0 ? `<span>${esc(limit)}</span>` : ''}</span>
    <span class="ability-btn-cd"><span style="width:${cdPct}%"></span></span>
  </button>`;
}

export function renderAbilityControls(
  bar: HTMLElement,
  banner: HTMLElement,
  abilities: readonly ActiveAbilityState[],
  mode: AbilityTargetMode,
): void {
  let html = '';
  for (const ab of abilities) {
    if (ab.status !== 'missing') html += abilityButton(ab, ab.kind === mode);
  }
  bar.hidden = !html;
  if (html) patchHtml(bar, html);
  banner.hidden = mode === 'none';
  if (mode !== 'none') {
    const hint = mode === 'torpedo' && touchControls.matches
      ? t('ability.targeting_torpedo_touch')
      : t(`ability.targeting_${mode}`);
    if (banner.textContent !== hint) banner.textContent = hint;
    banner.style.setProperty('--ab-accent', ABILITY_META[mode].accent);
  }
}
