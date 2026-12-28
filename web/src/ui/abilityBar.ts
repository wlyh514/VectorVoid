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

function statusMeta(ab: ActiveAbilityState, targeting: boolean): {
  readonly html: string;
  readonly tone: 'targeting' | 'ready' | 'cooldown' | 'warn' | 'muted';
} {
  if (targeting) {
    return { html: esc(t('ability.targeting')), tone: 'targeting' };
  }
  switch (ab.status) {
    case 'ready':
      return { html: esc(t('ability.ready')), tone: 'ready' };
    case 'cooldown':
      return { html: esc(formatDurationYears(ab.cooldownRemaining)), tone: 'cooldown' };
    case 'no_fuel':
      return {
        html: renderResourceTextHtml(t('ability.no_fuel', { amount: Math.round(ab.fuelCost) }), 11),
        tone: 'warn',
      };
    case 'staffing':
      return { html: esc(t('ability.staffing')), tone: 'warn' };
    default:
      return { html: esc(t('ship.slot_off')), tone: 'muted' };
  }
}

function abilitySpecsHtml(ab: ActiveAbilityState): string {
  const parts: string[] = [];
  if (ab.fuelCost > 0) {
    parts.push(`<span class="ability-spec">${renderResourceAmount('fuel', String(Math.round(ab.fuelCost)), 11)}</span>`);
  }
  if (ab.range > 0) {
    const limit = ab.kind === 'torpedo'
      ? formatSpeedPerYear(ab.range)
      : t('ability.range', { range: Math.round(ab.range) });
    parts.push(`<span class="ability-spec">${esc(limit)}</span>`);
  }
  parts.push(`<span class="ability-spec">${esc(t('ability.cooldown', { dur: formatDurationYears(ab.cooldownTotal) }))}</span>`);
  if (ab.duration > 0) {
    parts.push(`<span class="ability-spec">${esc(t('ability.duration', { dur: formatDurationYears(ab.duration) }))}</span>`);
  }
  return parts.join('');
}

function abilitySlot(ab: ActiveAbilityState, targeting: boolean, tipPrefix: string): string {
  const { icon, accent } = ABILITY_META[ab.kind];
  const label = esc(t(`ability.${ab.kind}`));
  const desc = esc(t(`ability.desc_${ab.kind}`));
  const ready = ab.status === 'ready';
  const onCooldown = ab.status === 'cooldown';
  const cdPct = onCooldown
    ? Math.max(0, Math.min(100, Math.round((1 - ab.cooldownRemaining / Math.max(0.1, ab.cooldownTotal)) * 100)))
    : ready ? 100 : 0;
  const fillPct = onCooldown ? cdPct : 0;
  const status = statusMeta(ab, targeting);
  const tipId = `${tipPrefix}-${ab.kind}`;
  const cdText = onCooldown ? esc(formatDurationYears(ab.cooldownRemaining)) : '';
  const inlineStatusHtml = onCooldown
    ? `<span class="ability-btn-cd">${cdText}</span>`
    : !ready
      ? `<span class="ability-btn-state is-${status.tone}">${status.html}</span>`
      : '';
  const btnClasses = [
    'ability-btn',
    ready ? 'is-ready' : 'is-unavailable',
    targeting ? 'is-targeting' : '',
    `status-${ab.status}`,
  ].filter(Boolean).join(' ');

  return `<div class="ability-slot" data-key="ab-${ab.kind}" style="--ab-accent:${accent}">
    <button
      type="button"
      class="${btnClasses}"
      data-ability="${ab.kind}"
      data-status="${ab.status}"
      aria-disabled="${!ready}"
      aria-pressed="${targeting}"
      aria-describedby="${tipId}"
      aria-label="${label} (${ab.hotkey})"
    >
      <span class="ability-btn-fill" style="height:${fillPct}%"></span>
      <span class="ability-btn-icon">${ti(icon, { size: 20, color: ready || targeting ? accent : '#68809b' })}</span>
      <span class="ability-btn-label">${label}</span>
      ${inlineStatusHtml}
      <span class="ability-btn-dot" aria-hidden="true"></span>
      <kbd class="ability-btn-key">${ab.hotkey}</kbd>
      <span class="ability-btn-bar"><span style="width:${cdPct}%"></span></span>
    </button>
    <div class="ability-popover" id="${tipId}" role="tooltip">
      <div class="ability-pop-head">
        <span class="ability-pop-title">${label}</span>
        <kbd class="ability-pop-key">${ab.hotkey}</kbd>
        <span class="ability-pop-status is-${status.tone}">${status.html}</span>
      </div>
      <p class="ability-pop-desc">${desc}</p>
      <div class="ability-pop-specs">${abilitySpecsHtml(ab)}</div>
    </div>
  </div>`;
}

export function renderAbilityControls(
  bar: HTMLElement,
  banner: HTMLElement,
  abilities: readonly ActiveAbilityState[],
  mode: AbilityTargetMode,
): void {
  const tipPrefix = bar.id ? `${bar.id}-tip` : 'ab-tip';
  let html = '';
  for (const ab of abilities) {
    if (ab.status !== 'missing') html += abilitySlot(ab, ab.kind === mode, tipPrefix);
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
