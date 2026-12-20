import { getLocale, t } from '../i18n/index.ts';
import type { InspectTarget } from '../kernel/types.ts';
import type { PlayerView } from '../protocol.ts';
import { ti } from './icons.ts';
import { formatYearClock } from './timeFormat.ts';

/**
 * Replay transport state handed in by the owner (main): where the recording
 * ends, whether it is advancing, and — while a long seek runs across frames —
 * the tick the viewer asked for so the thumb can sit there ahead of the view.
 */
export interface ReplayStripState {
  readonly end: number;
  readonly playing: boolean;
  readonly seeking?: number | null;
}

export interface InspectionControls {
  /**
   * Sync the strip with the published view. `target` is the kernel's inspect
   * target (null = player's own ship). `replay` is null while watching a live
   * match, non-null during replay playback. Un-hides the strip.
   */
  update(
    view: PlayerView,
    target: InspectTarget | null,
    replay: ReplayStripState | null,
    showReturnToRoom?: boolean,
  ): void;
  /** Hide the whole strip (player POV on a live match, or between sessions). */
  hide(): void;
}

/** vv-core runs 60 ticks per simulation second and 1 simulation second per in-game year. */
const SIM_HZ = 60;

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function civLabel(civ: PlayerView['civs'][number]): string {
  if (civ.extracted) return `${civ.name} (${t('inspect.pov_extracted')})`;
  if (!civ.alive) return `${civ.name} (${t('inspect.pov_destroyed')})`;
  return civ.name;
}

/**
 * Standalone inspector HUD strip: POV select (full galaxy / any civilization)
 * plus, during replay, a scrub slider and play/pause transport control.
 *
 * Mounts into `host`, else `#inspector-strip` from index.html, else a fresh
 * element on document.body (Storybook). Pure DOM binding — the owner keeps
 * replay play/pause & speed authority; this strip only reports intent through
 * the three callbacks.
 */
export function createInspectionControls(
  onTarget: (target: InspectTarget) => void,
  onSeek: (tick: number) => void,
  onToggle: () => void,
  host?: HTMLElement,
  onReturnToRoom?: () => void,
): InspectionControls {
  const mount =
    host ??
    document.getElementById('inspector-strip') ??
    document.body.appendChild(document.createElement('div'));

  const strip = document.createElement('div');
  strip.className = 'inspector-strip';
  strip.innerHTML = `
    <div class="strip-bar" role="toolbar" aria-label="${esc(t('inspect.strip_label'))}">
      <div class="strip-pov">
        <span class="strip-pov-icon" aria-hidden="true">${ti('eye', { size: 15, color: '#c8a25a' })}</span>
        <span class="pov-world" hidden aria-hidden="true">${ti('world', { size: 14, color: '#c8a25a' })}</span>
        <span class="pov-dot" hidden aria-hidden="true"></span>
        <select class="pov-select"></select>
        <span class="strip-anchor" hidden></span>
      </div>
      <div class="strip-replay" hidden>
        <span class="strip-sep" aria-hidden="true"></span>
        <span class="strip-pos mono-val"></span>
        <input class="strip-slider" type="range" min="0" max="0" step="1" value="0" />
        <span class="strip-end mono-val"></span>
        <button class="strip-toggle" type="button"></button>
      </div>
      <button class="strip-return-room" type="button" hidden>
        ${ti('server', { size: 13 })}
        <span class="strip-return-room-label"></span>
      </button>
    </div>
  `;
  mount.appendChild(strip);

  const bar = strip.querySelector<HTMLElement>('.strip-bar')!;
  const povSelect = strip.querySelector<HTMLSelectElement>('.pov-select')!;
  const povDot = strip.querySelector<HTMLElement>('.pov-dot')!;
  const povWorld = strip.querySelector<HTMLElement>('.pov-world')!;
  const anchorEl = strip.querySelector<HTMLElement>('.strip-anchor')!;
  const replayGroup = strip.querySelector<HTMLElement>('.strip-replay')!;
  const posEl = strip.querySelector<HTMLElement>('.strip-pos')!;
  const slider = strip.querySelector<HTMLInputElement>('.strip-slider')!;
  const endEl = strip.querySelector<HTMLElement>('.strip-end')!;
  const toggleBtn = strip.querySelector<HTMLButtonElement>('.strip-toggle')!;
  const returnRoomBtn = strip.querySelector<HTMLButtonElement>('.strip-return-room')!;
  const returnRoomLabel = strip.querySelector<HTMLElement>('.strip-return-room-label')!;

  let optionKeys: string[] = [];
  let lastAnchorName: string | null = null;
  let lastPlaying: boolean | null = null;
  let lastEnd: number | null = null;
  let lastLocale = '';
  let lastPosText = '';
  let lastSliderVal = '';
  /** In-flight target selected by the user; prevents stale remote frames from snapping <select> back. */
  let pendingValue: string | null = null;
  let pendingUntil = 0;
  /** True between the viewer grabbing the thumb and releasing / committing. */
  let scrubbing = false;

  const endScrub = (): void => {
    scrubbing = false;
  };

  povSelect.addEventListener('change', () => {
    const value = povSelect.value;
    pendingValue = value;
    pendingUntil = performance.now() + 750;
    onTarget(value === 'map' ? 'map' : Number(value));
  });

  slider.addEventListener('pointerdown', () => {
    scrubbing = true;
    window.addEventListener('pointerup', endScrub, { once: true });
    window.addEventListener('pointercancel', endScrub, { once: true });
  });
  slider.addEventListener('input', () => {
    scrubbing = true;
    const text = formatYearClock(Number(slider.value) / SIM_HZ);
    if (text !== lastPosText) {
      lastPosText = text;
      posEl.textContent = text;
    }
  });
  slider.addEventListener('change', () => {
    scrubbing = false;
    onSeek(Number(slider.value));
  });
  slider.addEventListener('blur', endScrub);

  toggleBtn.addEventListener('click', () => {
    onToggle();
  });
  returnRoomBtn.addEventListener('click', () => {
    onReturnToRoom?.();
  });

  function syncOptions(view: PlayerView): void {
    const desired: { value: string; label: string }[] = [
      { value: 'map', label: t('inspect.pov_map') },
      ...view.civs.map((c) => ({ value: String(c.id), label: civLabel(c) })),
    ];
    const keysChanged =
      desired.length !== optionKeys.length ||
      desired.some((entry, idx) => entry.value !== optionKeys[idx]);

    if (keysChanged) {
      const prevValue = povSelect.value;
      optionKeys = desired.map((d) => d.value);
      povSelect.replaceChildren(
        ...desired.map((d) => {
          const opt = document.createElement('option');
          opt.value = d.value;
          opt.textContent = d.label;
          return opt;
        }),
      );
      if (optionKeys.includes(prevValue)) {
        povSelect.value = prevValue;
      }
      return;
    }

    for (let i = 0; i < desired.length; i += 1) {
      const opt = povSelect.options[i];
      const label = desired[i]!.label;
      if (opt && opt.textContent !== label) {
        opt.textContent = label;
      }
    }
  }

  function syncMark(view: PlayerView, target: InspectTarget | null): void {
    if (target === 'map') {
      povWorld.hidden = false;
      povDot.hidden = true;
      return;
    }
    const civId = target ?? view.civs.find((c) => c.is_self)?.id ?? view.self_ship.id;
    const civ = view.civs.find((c) => c.id === civId);
    povWorld.hidden = true;
    povDot.hidden = false;
    povDot.style.background = civ?.color ?? 'var(--brass)';
  }

  return {
    update(view, target, replay, showReturnToRoom = false) {
      mount.hidden = false;
      syncOptions(view);
      returnRoomBtn.hidden = !showReturnToRoom || !onReturnToRoom;

      const selfCivId = view.civs.find((c) => c.is_self)?.id ?? view.self_ship.id;
      const value = target === null ? String(selfCivId) : target === 'map' ? 'map' : String(target);
      if (pendingValue !== null) {
        if (value === pendingValue || performance.now() >= pendingUntil) {
          pendingValue = null;
        }
      }
      if (pendingValue === null && povSelect.value !== value) {
        povSelect.value = value;
      }
      const effectiveTarget: InspectTarget | null =
        pendingValue === null ? target : pendingValue === 'map' ? 'map' : Number(pendingValue);
      syncMark(view, effectiveTarget);

      // Full-map view anchors the ordinary HUD/panels to the focused ship —
      // name it so its telemetry is never mistaken for galaxy-wide totals.
      const showAnchor = effectiveTarget === 'map';
      anchorEl.hidden = !showAnchor;
      const locale = getLocale();
      const localeChanged = locale !== lastLocale;
      if (showAnchor) {
        const name = view.self_ship.name;
        if (name !== lastAnchorName || localeChanged) {
          lastAnchorName = name;
          anchorEl.textContent = t('inspect.panels_anchor', { name });
        }
      } else {
        lastAnchorName = null;
      }

      if (localeChanged) {
        lastLocale = locale;
        povSelect.setAttribute('aria-label', t('inspect.pov_label'));
        bar.setAttribute('aria-label', t('inspect.strip_label'));
        slider.setAttribute('aria-label', t('inspect.replay_position'));
        returnRoomLabel.textContent = t('lobby.return_to_room');
      }

      replayGroup.hidden = replay === null;
      if (replay === null) return;

      if (replay.end !== lastEnd) {
        lastEnd = replay.end;
        slider.max = String(Math.max(0, replay.end));
        endEl.textContent = formatYearClock(Math.max(0, replay.end) / SIM_HZ);
      }
      if (!scrubbing) {
        const displayTick = replay.seeking ?? view.tick;
        const sliderVal = String(displayTick);
        if (sliderVal !== lastSliderVal) {
          lastSliderVal = sliderVal;
          slider.value = sliderVal;
        }
        const posText = formatYearClock(
          replay.seeking !== null && replay.seeking !== undefined
            ? replay.seeking / SIM_HZ
            : view.time_years,
        );
        if (posText !== lastPosText) {
          lastPosText = posText;
          posEl.textContent = posText;
        }
      }

      if (replay.playing !== lastPlaying || localeChanged) {
        lastPlaying = replay.playing;
        toggleBtn.innerHTML = ti(replay.playing ? 'player-pause' : 'player-play', { size: 14 });
        const toggleLabel = t(replay.playing ? 'inspect.replay_pause' : 'inspect.replay_play');
        toggleBtn.setAttribute('aria-label', toggleLabel);
        toggleBtn.title = toggleLabel;
      }
    },

    hide() {
      mount.hidden = true;
      scrubbing = false;
      pendingValue = null;
      pendingUntil = 0;
    },
  };
}
