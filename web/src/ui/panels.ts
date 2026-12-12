import {
  t,
  tBlueprint,
  tDeathReason,
  tFacilityKind,
  tPersonality,
  tPlanetKind,
  tTech,
  tTechCategory,
} from '../i18n/index.ts';
import { patchHtml } from './domPatch.ts';
import type {
  BlueprintSpec,
  ChartSelection,
  Command,
  GameEvent,
  PlayerView,
  RouteStop,
  StaticCatalog,
  TechCategory,
  TechId,
  TechSpec,
} from '../protocol.ts';

export type DrawerTab = 'ship' | 'tech' | 'nav' | 'combat' | 'log';

export interface PanelCallbacks {
  send(cmd: Command): void;
  selectSlot(index: number | null): void;
  getSelectedSlot(): number | null;
  clearSelection(): void;
}

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function formatSigned(n: number): string {
  const rounded = Math.abs(n) < 0.05 ? 0 : n;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(1)}`;
}

function hasTech(mask: number, tech: TechId, catalog: StaticCatalog): boolean {
  const idx = catalog.techs.findIndex((item) => item.id === tech);
  return idx >= 0 && (mask & (1 << idx)) !== 0;
}

function canResearch(mask: number, spec: TechSpec, catalog: StaticCatalog): boolean {
  if (hasTech(mask, spec.id, catalog)) return false;
  if (spec.prereq_a && !hasTech(mask, spec.prereq_a, catalog)) return false;
  if (spec.prereq_b && !hasTech(mask, spec.prereq_b, catalog)) return false;
  return true;
}

function blueprintSpec(catalog: StaticCatalog, id: string): BlueprintSpec | undefined {
  return catalog.blueprints.find((b) => b.id === id);
}

function formatRouteStop(stop: RouteStop, view: PlayerView): string {
  switch (stop.kind) {
    case 'waypoint':
      return t('nav.stop_waypoint', { x: Math.round(stop.x), y: Math.round(stop.y) });
    case 'orbit_star': {
      const s = view.stars.find((st) => st.id === stop.star_id);
      return t('nav.stop_orbit_star', { name: s?.name ?? `#${stop.star_id}`, r: Math.round(stop.radius) });
    }
    case 'orbit_planet': {
      const p = view.planets.find((pl) => pl.id === stop.planet_id);
      return t('nav.stop_orbit_planet', { name: p?.name ?? `#${stop.planet_id}`, r: Math.round(stop.radius) });
    }
    case 'dock_gate': {
      const g = view.gates.find((gt) => gt.id === stop.gate_id);
      return t('nav.stop_dock_gate', { name: g?.name ?? `#${stop.gate_id}` });
    }
    case 'follow_ship': {
      const c = view.civs.find((cv) => cv.id === stop.target_id);
      return t('nav.stop_follow', { name: c?.name ?? `#${stop.target_id}` });
    }
    case 'loot_debris':
      return t('nav.stop_loot');
  }
}

function formatEventText(ev: GameEvent): string {
  switch (ev.kind) {
    case 'tech_completed':
      return t('event.tech_completed', { tech: tTech(ev.tech) });
    case 'module_built':
      return t('event.module_built', { bp: tBlueprint(ev.blueprint) });
    case 'biomass_depleted':
      return t('event.biomass_depleted');
    case 'gate_activated':
      return t('event.gate_activated', { gate: ev.gate_name });
    case 'ship_destroyed':
      return t('event.ship_destroyed', { ship: ev.ship_name, reason: tDeathReason(ev.reason) });
    case 'ship_extracted':
      return t('event.ship_extracted', { ship: ev.ship_name });
    case 'loot_salvaged':
      return t('event.loot_salvaged', { bp: tBlueprint(ev.blueprint) });
    case 'under_attack':
      return t('event.under_attack', { attacker: ev.attacker_name });
    case 'wall_warning':
      return t('event.wall_warning');
  }
}

export function renderDrawerPanel(
  container: HTMLElement,
  tab: DrawerTab,
  view: PlayerView,
  catalog: StaticCatalog,
  selectedSlot: number | null,
): void {
  const ship = view.self_ship;

  if (tab === 'ship') {
    const usedSlots = ship.slots.filter((s) => s.state !== 'empty').length;
    const popPct = Math.round(ship.active_ratio * 100);

    const slotsHtml = ship.slots
      .map((slot, i) => {
        const sel = selectedSlot === i ? ' is-selected' : '';
        if (slot.state === 'empty') {
          return `<div class="slot-card is-empty${sel}" data-key="slot-${i}" data-action="select-slot" data-slot="${i}">
            <span class="slot-idx">${i + 1}</span>
            <span class="slot-name">${esc(t('ship.slot_empty'))}</span>
          </div>`;
        }
        if (slot.state === 'equipping') {
          const pct = Math.round(((slot.total - slot.remaining) / Math.max(0.1, slot.total)) * 100);
          return `<div class="slot-card is-equipping${sel}" data-key="slot-${i}" data-action="select-slot" data-slot="${i}">
            <div class="slot-top">
              <span class="slot-idx">${i + 1}</span>
              <span class="slot-name">${esc(tBlueprint(slot.module.blueprint))}</span>
            </div>
            <div class="slot-sub">${esc(t('ship.slot_equipping', { sec: slot.remaining.toFixed(1) }))}</div>
            <div class="mini-bar"><span style="width:${pct}%"></span></div>
          </div>`;
        }
        const spec = blueprintSpec(catalog, slot.module.blueprint);
        const kindTag = spec ? tFacilityKind(spec.kind) : '';
        return `<div class="slot-card is-active ${slot.enabled ? '' : 'is-off'}${sel}" data-key="slot-${i}" data-action="select-slot" data-slot="${i}">
          <div class="slot-top">
            <span class="slot-idx">${i + 1}</span>
            <span class="slot-name">${esc(tBlueprint(slot.module.blueprint))}</span>
          </div>
          <div class="slot-sub">${esc(kindTag)}</div>
          <div class="slot-actions">
            <button type="button" class="chip-btn ${slot.enabled ? 'is-on' : ''}" data-key="toggle-${i}" data-action="toggle-slot" data-slot="${i}" data-enabled="${slot.enabled ? '0' : '1'}">${esc(slot.enabled ? t('ship.slot_on') : t('ship.slot_off'))}</button>
            <button type="button" class="chip-btn" data-key="unequip-${i}" data-action="unequip-slot" data-slot="${i}">${esc(t('ship.unequip'))}</button>
          </div>
        </div>`;
      })
      .join('');

    const invHtml =
      ship.inventory.length === 0
        ? `<p class="muted-note" data-key="inv-empty">${esc(t('ship.inventory_empty'))}</p>`
        : `<div class="item-list" data-key="inv-list">${ship.inventory
            .map(
              (item) => `<div class="item-row" data-key="item-${item.item_id}">
                <div>
                  <strong>${esc(tBlueprint(item.blueprint))}</strong>
                  <span class="meta-pill">${esc(tFacilityKind(blueprintSpec(catalog, item.blueprint)?.kind ?? 'storage'))}</span>
                </div>
                <button type="button" class="btn-sm primary" data-action="equip-item" data-item="${item.item_id}">${esc(t('ship.equip_prompt'))}</button>
              </div>`,
            )
            .join('')}</div>`;

    const queueHtml =
      ship.factory_queue.length === 0
        ? `<p class="muted-note" data-key="queue-empty">${esc(t('ship.factory_idle'))}</p>`
        : `<div class="queue-list" data-key="queue-list">${ship.factory_queue
            .map((bp, idx) => {
              const spec = blueprintSpec(catalog, bp);
              const pct =
                idx === 0 && spec ? Math.min(100, Math.round((ship.factory_progress / spec.build_work) * 100)) : 0;
              return `<div class="queue-row" data-key="queue-${idx}-${bp}">
                <div class="queue-main">
                  <span>${esc(tBlueprint(bp))}</span>
                  ${idx === 0 ? `<div class="mini-bar" data-key="queue-bar"><span style="width:${pct}%"></span></div>` : ''}
                </div>
                <button type="button" class="chip-btn" data-action="cancel-queue" data-index="${idx}">${esc(t('ship.factory_cancel'))}</button>
              </div>`;
            })
            .join('')}</div>`;

    const blueprintsHtml = catalog.blueprints
      .map((bp) => {
        const unlocked = !bp.unlock_tech || hasTech(ship.completed_tech_mask, bp.unlock_tech, catalog);
        const affordable =
          ship.resources.mineral >= bp.build_cost.mineral &&
          ship.resources.fuel >= bp.build_cost.fuel &&
          ship.resources.biomass >= bp.build_cost.biomass;
        const costParts: string[] = [];
        if (bp.build_cost.mineral > 0) costParts.push(`${bp.build_cost.mineral}M`);
        if (bp.build_cost.fuel > 0) costParts.push(`${bp.build_cost.fuel}F`);
        if (bp.build_cost.biomass > 0) costParts.push(`${bp.build_cost.biomass}B`);

        return `<div class="bp-row ${unlocked ? '' : 'is-locked'}" data-key="bp-${bp.id}">
          <div class="bp-info">
            <div class="bp-title">${esc(tBlueprint(bp.id))} <span class="tier-tag">T${bp.tier}</span></div>
            <div class="bp-meta">${esc(tFacilityKind(bp.kind))} · ${esc(costParts.join(' '))} · ${bp.equip_time}s</div>
          </div>
          <button type="button" class="btn-sm" data-action="queue-bp" data-bp="${bp.id}" ${!unlocked || !affordable ? 'disabled' : ''}>
            ${esc(unlocked ? t('ship.factory_build') : t('ship.factory_locked'))}
          </button>
        </div>`;
      })
      .join('');

    patchHtml(
      container,
      `
      <section class="panel-block" data-key="ship-pop">
        <div class="block-head">
          <h3>${esc(t('ship.pop_title'))}</h3>
          <span class="mono-val">${popPct}%</span>
        </div>
        <input class="range-input" type="range" min="0" max="100" step="5" value="${popPct}" data-range="pop-ratio" />
        <div class="block-sub">${esc(
          t('ship.pop_active', {
            active: ship.rates.active_population.toFixed(1),
            total: ship.population.toFixed(1),
            perSlot: ship.rates.workers_per_slot.toFixed(1),
          }),
        )}</div>
        ${ship.biomass_depleted ? `<div class="alert-banner danger" data-key="biomass-alert">${esc(t('ship.biomass_depleted'))}</div>` : ''}
      </section>

      <section class="panel-block" data-key="ship-slots">
        <div class="block-head">
          <h3>${esc(t('ship.slots_title', { used: usedSlots, total: ship.slots.length }))}</h3>
        </div>
        <div class="slot-grid">${slotsHtml}</div>
      </section>

      <section class="panel-block" data-key="ship-inventory">
        <div class="block-head">
          <h3>${esc(t('ship.inventory_title', { count: ship.inventory.length }))}</h3>
        </div>
        ${invHtml}
      </section>

      <section class="panel-block" data-key="ship-factory">
        <div class="block-head">
          <h3>${esc(t('ship.factory_title'))}</h3>
        </div>
        ${queueHtml}
        <div class="bp-list" data-key="bp-list">${blueprintsHtml}</div>
      </section>
    `,
    );
    return;
  }

  if (tab === 'tech') {
    const categories: TechCategory[] = ['extraction', 'surveillance', 'efficiency', 'blueprints'];
    const pulsarPct = Math.round(ship.rates.pulsar_bonus * 100);

    const groupsHtml = categories
      .map((cat) => {
        const items = catalog.techs.filter((item) => item.category === cat);
        const cards = items
          .map((spec) => {
            const idx = catalog.techs.indexOf(spec);
            const done = hasTech(ship.completed_tech_mask, spec.id, catalog);
            const active = ship.active_projects.includes(spec.id);
            const avail = canResearch(ship.completed_tech_mask, spec, catalog);
            const prog = ship.tech_progress[idx] ?? 0;
            const pct = done ? 100 : Math.min(100, Math.round((prog / Math.max(1, spec.cost)) * 100));

            const badges: string[] = [];
            if (spec.unlocks_gate_activation) badges.push(t('tech.gate_badge'));
            if (spec.unlocks_blueprint) badges.push(t('tech.bp_badge', { bp: tBlueprint(spec.unlocks_blueprint) }));
            if (spec.sensor_bonus > 0) badges.push(`+${spec.sensor_bonus} km`);
            if (spec.fuel_efficiency_bonus > 0) badges.push(`+${Math.round(spec.fuel_efficiency_bonus * 100)}% fuel eff`);
            if (spec.solar_refuel_bonus > 0) badges.push(`+${Math.round(spec.solar_refuel_bonus * 100)}% solar`);
            if (spec.bio_efficiency_bonus > 0) badges.push(`+${Math.round(spec.bio_efficiency_bonus * 100)}% bio eff`);
            if (spec.mining_bonus > 0) badges.push(`+${Math.round(spec.mining_bonus * 100)}% mining`);
            if (spec.max_hp_bonus > 0) badges.push(`+${spec.max_hp_bonus} HP`);
            if (spec.research_bonus > 0) badges.push(`+${Math.round(spec.research_bonus * 100)}% research`);

            const reqs: string[] = [];
            if (spec.prereq_a && !hasTech(ship.completed_tech_mask, spec.prereq_a, catalog)) {
              reqs.push(tTech(spec.prereq_a));
            }
            if (spec.prereq_b && !hasTech(ship.completed_tech_mask, spec.prereq_b, catalog)) {
              reqs.push(tTech(spec.prereq_b));
            }

            return `<div class="tech-card ${done ? 'is-done' : active ? 'is-active' : avail ? '' : 'is-locked'} ${spec.unlocks_gate_activation ? 'is-special' : ''}" data-key="tech-${spec.id}">
              <div class="tech-top">
                <strong>${esc(tTech(spec.id))}</strong>
                <span class="mono-val">${done ? '✓' : `${pct}%`}</span>
              </div>
              <div class="tech-badges">${badges.map((b) => `<span>${esc(b)}</span>`).join('')}</div>
              ${reqs.length > 0 ? `<div class="tech-reqs" data-key="tech-reqs">${esc(t('tech.locked', { reqs: reqs.join(', ') }))}</div>` : ''}
              <div class="mini-bar" data-key="tech-bar"><span style="width:${pct}%"></span></div>
              ${
                done
                  ? ''
                  : `<div class="tech-actions" data-key="tech-actions">
                      <span class="muted-tiny">${prog.toFixed(0)} / ${spec.cost}</span>
                      <button type="button" class="btn-sm ${active ? 'is-on' : 'primary'}" data-action="toggle-tech" data-tech="${spec.id}" ${!avail && !active ? 'disabled' : ''}>
                        ${esc(active ? t('tech.stop') : t('tech.select'))}
                      </button>
                    </div>`
              }
            </div>`;
          })
          .join('');

        return `<section class="panel-block" data-key="tech-cat-${cat}">
          <div class="block-head"><h3>${esc(tTechCategory(cat))}</h3></div>
          <div class="tech-list">${cards}</div>
        </section>`;
      })
      .join('');

    patchHtml(
      container,
      `
      <section class="panel-block" data-key="tech-summary">
        <div class="block-head">
          <h3>${esc(t('tech.title', { active: ship.active_projects.length, max: ship.max_research_projects }))}</h3>
          <span class="mono-val">${esc(t('tech.rate', { rate: ship.rates.research_rate.toFixed(2) }))}</span>
        </div>
        ${pulsarPct > 0 ? `<div class="alert-banner pulsar" data-key="pulsar-alert">${esc(t('tech.pulsar_boost', { pct: pulsarPct }))}</div>` : ''}
      </section>
      ${groupsHtml}
    `,
    );
    return;
  }

  if (tab === 'nav') {
    const preview = view.route_preview;
    const stopsHtml =
      ship.route.length === 0
        ? `<p class="muted-note" data-key="route-empty">${esc(t('nav.route_empty'))}</p>`
        : `<div class="route-list" data-key="route-list">${ship.route
            .map(
              (stop, idx) => `<div class="route-row" data-key="route-${idx}">
                <span class="slot-idx">${idx + 1}</span>
                <span class="route-label">${esc(formatRouteStop(stop, view))}</span>
                <button type="button" class="chip-btn" data-action="remove-stop" data-index="${idx}">×</button>
              </div>`,
            )
            .join('')}</div>`;

    patchHtml(
      container,
      `
      <section class="panel-block" data-key="nav-ctrl">
        <div class="block-head">
          <h3>${esc(t('nav.title'))}</h3>
          <span class="meta-pill ${ship.nav_mode === 'autopilot' ? 'cyan' : ''}">
            ${esc(ship.nav_mode === 'autopilot' ? t('nav.mode_autopilot') : t('nav.mode_manual'))}
          </span>
        </div>

        <label class="range-label">
          <span>${esc(t('nav.cruise_speed'))}</span>
          <span class="mono-val">${Math.round(ship.cruise_speed)} km/s</span>
        </label>
        <input class="range-input" type="range" min="42" max="158" step="4" value="${Math.round(ship.cruise_speed)}" data-range="cruise-speed" />

        <div class="metric-box ${preview.runs_out_of_fuel ? 'is-warn' : ''}">
          <span>${esc(t('nav.fuel_est'))}</span>
          <strong>${esc(
            preview.runs_out_of_fuel
              ? t('nav.fuel_warn', {
                  cost: preview.estimated_fuel_cost.toFixed(1),
                  eta: preview.estimated_time.toFixed(0),
                })
              : t('nav.fuel_ok', {
                  cost: preview.estimated_fuel_cost.toFixed(1),
                  eta: preview.estimated_time.toFixed(0),
                }),
          )}</strong>
        </div>
        ${preview.impact_hazard ? `<div class="alert-banner danger" data-key="hazard-alert">${esc(t('nav.hazard_warn'))}</div>` : ''}
      </section>

      <section class="panel-block" data-key="nav-route">
        <div class="block-head">
          <h3>${esc(t('nav.route_stops', { count: ship.route.length }))}</h3>
          ${
            ship.route.length > 0
              ? `<button type="button" class="chip-btn" data-key="clear-route-btn" data-action="clear-route">${esc(t('nav.clear_route'))}</button>`
              : ''
          }
        </div>
        ${stopsHtml}
      </section>
    `,
    );
    return;
  }

  if (tab === 'combat') {
    const lockedContact = view.contacts.find((c) => c.id === ship.target_ship);
    const weaponRows: string[] = [];
    let hasReadyMine = false;

    ship.slots.forEach((slot, i) => {
      if (slot.state !== 'active') return;
      const spec = blueprintSpec(catalog, slot.module.blueprint);
      if (!spec?.weapon) return;
      const cd = ship.weapon_cooldowns[i] ?? 0;
      const pct = cd <= 0 ? 100 : Math.max(0, Math.round((1 - cd / spec.weapon.cooldown) * 100));
      if (spec.kind === 'mine_launcher' && slot.enabled && cd <= 0) hasReadyMine = true;

      weaponRows.push(`<div class="weapon-row" data-key="weapon-${i}">
        <div class="weapon-main">
          <div class="weapon-title">
            <strong>${esc(tBlueprint(slot.module.blueprint))}</strong>
            <span class="mono-val">${cd <= 0 ? esc(t('combat.ready')) : `${cd.toFixed(1)}s`}</span>
          </div>
          <div class="mini-bar"><span style="width:${pct}%"></span></div>
        </div>
        <button type="button" class="chip-btn ${slot.enabled ? 'is-on' : ''}" data-action="toggle-slot" data-slot="${i}" data-enabled="${slot.enabled ? '0' : '1'}">
          ${esc(slot.enabled ? t('ship.slot_on') : t('ship.slot_off'))}
        </button>
      </div>`);
    });

    const contactsHtml =
      view.contacts.length === 0
        ? `<p class="muted-note" data-key="contacts-empty">${esc(t('combat.no_contacts', { range: Math.round(ship.sensor_range) }))}</p>`
        : `<div class="contact-list" data-key="contacts-list">${view.contacts
            .map((c) => {
              const dist = Math.hypot(c.pos.x - ship.pos.x, c.pos.y - ship.pos.y);
              const locked = ship.target_ship === c.id;
              return `<div class="contact-card ${locked ? 'is-locked-target' : ''}" data-key="contact-${c.id}">
                <div class="contact-top">
                  <span class="civ-dot" style="background:${esc(c.color)}"></span>
                  <strong>${esc(c.name)}</strong>
                  <span class="mono-val">${Math.round(dist)} km</span>
                </div>
                <div class="contact-meta">
                  <span>HP ${Math.round(c.hp)}/${Math.round(c.max_hp)}</span>
                  ${c.personality ? `<span data-key="pers">${esc(tPersonality(c.personality))}</span>` : ''}
                  ${c.exposed_by_pulsar ? `<span class="pulsar-tag" data-key="pulsar">${esc(t('combat.pulsar_tag'))}</span>` : ''}
                </div>
                <div class="contact-actions">
                  <button type="button" class="btn-sm ${locked ? 'danger' : 'primary'}" data-action="lock-target" data-ship="${c.id}">${esc(t('combat.lock'))}</button>
                  <button type="button" class="btn-sm" data-action="follow-ship" data-ship="${c.id}">${esc(t('combat.follow'))}</button>
                </div>
              </div>`;
            })
            .join('')}</div>`;

    patchHtml(
      container,
      `
      <section class="panel-block" data-key="combat-ctrl">
        <div class="block-head">
          <h3>${esc(t('combat.title'))}</h3>
          <span class="meta-pill">${esc(t('combat.jamming', { pct: Math.round(ship.drone_jamming * 100) }))}</span>
        </div>

        <label class="toggle-row">
          <input type="checkbox" data-toggle="auto-engage" ${ship.auto_engage ? 'checked' : ''} />
          <span>${esc(t('combat.auto_engage'))}</span>
        </label>

        <div class="metric-box">
          <span>${esc(lockedContact ? t('combat.target_locked', { name: lockedContact.name }) : t('combat.target_none'))}</span>
          ${
            ship.target_ship !== null
              ? `<button type="button" class="chip-btn" data-key="clear-target-btn" data-action="clear-target">${esc(t('combat.clear_target'))}</button>`
              : ''
          }
        </div>
      </section>

      <section class="panel-block" data-key="combat-weapons">
        <div class="block-head">
          <h3>${esc(t('combat.weapons_title'))}</h3>
          <button type="button" class="btn-sm primary" data-action="deploy-mine" ${hasReadyMine ? '' : 'disabled'}>${esc(t('combat.deploy_mine'))}</button>
        </div>
        ${weaponRows.length > 0 ? `<div class="weapon-list" data-key="weapon-list">${weaponRows.join('')}</div>` : `<p class="muted-note" data-key="weapons-empty">${esc(t('combat.no_weapons'))}</p>`}
      </section>

      <section class="panel-block" data-key="combat-contacts">
        <div class="block-head">
          <h3>${esc(t('combat.contacts_title', { count: view.contacts.length }))}</h3>
        </div>
        ${contactsHtml}
      </section>
    `,
    );
    return;
  }

  // Log & Civilizations tab
  const civsHtml = view.civs
    .map((c) => {
      const stateText = c.extracted ? t('log.extracted') : c.alive ? t('log.alive') : t('log.destroyed');
      const cls = c.extracted ? 'cyan' : c.alive ? '' : 'danger';
      return `<div class="civ-row" data-key="civ-${c.id}">
        <span class="civ-dot" style="background:${esc(c.color)}"></span>
        <span class="civ-name">${esc(c.name)}</span>
        <span class="meta-pill ${cls}">${esc(stateText)}</span>
      </div>`;
    })
    .join('');

  const eventsHtml = [...view.events]
    .reverse()
    .map(
      (ev, revIdx) => `<div class="event-row" data-key="ev-${view.events.length - 1 - revIdx}">
        <span class="mono-val">${formatTime(ev.time)}</span>
        <span>${esc(formatEventText(ev))}</span>
      </div>`,
    )
    .join('');

  patchHtml(
    container,
    `
    <section class="panel-block" data-key="log-civs">
      <div class="block-head"><h3>${esc(t('log.civs_title'))}</h3></div>
      <div class="civ-list">${civsHtml}</div>
    </section>
    <section class="panel-block" data-key="log-events">
      <div class="block-head"><h3>${esc(t('log.title'))}</h3></div>
      <div class="event-list">${eventsHtml || '<p class="muted-note" data-key="events-empty">—</p>'}</div>
    </section>
  `,
  );
}

export function renderContextInspector(
  el: HTMLElement,
  selection: ChartSelection,
  view: PlayerView,
): void {
  if (selection.kind === 'none') {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const ship = view.self_ship;

  if (selection.kind === 'star') {
    const s = view.stars.find((st) => st.id === selection.starId);
    if (!s) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(s.pos.x - ship.pos.x, s.pos.y - ship.pos.y);
    const defaultR = Math.round(s.radius + 115);
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        <strong>${esc(s.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect">×</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(s.is_pulsar ? t('inspect.star_pulsar') : t('inspect.star_normal'))}</p>
      <div class="inspect-actions" data-key="inspect-actions-star">
        <button type="button" class="btn-sm primary" data-action="order-orbit-star" data-id="${s.id}" data-radius="${defaultR}">${esc(t('inspect.orbit_star'))}</button>
        <button type="button" class="btn-sm" data-action="queue-orbit-star" data-id="${s.id}" data-radius="${defaultR}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'planet') {
    const p = view.planets.find((pl) => pl.id === selection.planetId);
    if (!p) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(p.pos.x - ship.pos.x, p.pos.y - ship.pos.y);
    const defaultR = Math.round(Math.max(46, p.radius * 2.1 + 26));
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        <strong>${esc(p.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect">×</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(tPlanetKind(p.kind))}</p>
      <div class="inspect-actions" data-key="inspect-actions-planet">
        <button type="button" class="btn-sm primary" data-action="order-orbit-planet" data-id="${p.id}" data-radius="${defaultR}">${esc(t('inspect.orbit_planet'))}</button>
        <button type="button" class="btn-sm" data-action="queue-orbit-planet" data-id="${p.id}" data-radius="${defaultR}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'gate') {
    const g = view.gates.find((gt) => gt.id === selection.gateId);
    if (!g) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(g.pos.x - ship.pos.x, g.pos.y - ship.pos.y);
    let desc = t('inspect.gate_unknown');
    if (g.status?.state === 'dormant') desc = t('inspect.gate_dormant');
    else if (g.status?.state === 'activating')
      desc = t('inspect.gate_activating', { pct: Math.round((g.status.progress / 20) * 100) });
    else if (g.status?.state === 'active') desc = t('inspect.gate_active');

    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        <strong>${esc(g.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect">×</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(desc)}</p>
      <div class="inspect-actions" data-key="inspect-actions-gate">
        <button type="button" class="btn-sm primary" data-action="order-dock-gate" data-id="${g.id}">${esc(t('inspect.dock_gate'))}</button>
        <button type="button" class="btn-sm" data-action="queue-dock-gate" data-id="${g.id}">${esc(t('inspect.add_stop'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'contact') {
    const c = view.contacts.find((co) => co.id === selection.shipId);
    if (!c) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(c.pos.x - ship.pos.x, c.pos.y - ship.pos.y);
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        <strong>${esc(c.name)}</strong>
        <span class="mono-val">${Math.round(dist)} km · HP ${Math.round(c.hp)}/${Math.round(c.max_hp)}</span>
        <button type="button" class="close-x" data-action="close-inspect">×</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(c.personality ? tPersonality(c.personality) : 'Civilization')}</p>
      <div class="inspect-actions" data-key="inspect-actions-contact">
        <button type="button" class="btn-sm danger" data-action="lock-target" data-ship="${c.id}">${esc(t('inspect.lock_target'))}</button>
        <button type="button" class="btn-sm primary" data-action="follow-ship" data-ship="${c.id}">${esc(t('inspect.follow_ship'))}</button>
      </div>
    `,
    );
    return;
  }

  if (selection.kind === 'debris') {
    const d = view.debris.find((db) => db.id === selection.debrisId);
    if (!d) {
      el.hidden = true;
      return;
    }
    const dist = Math.hypot(d.pos.x - ship.pos.x, d.pos.y - ship.pos.y);
    patchHtml(
      el,
      `
      <div class="inspect-head" data-key="inspect-head">
        <strong>${esc(d.original_ship_name)}</strong>
        <span class="mono-val">${Math.round(dist)} km</span>
        <button type="button" class="close-x" data-action="close-inspect">×</button>
      </div>
      <p class="inspect-desc" data-key="inspect-desc">${esc(
        t('inspect.debris_info', {
          f: Math.round(d.resources.fuel),
          b: Math.round(d.resources.biomass),
          m: Math.round(d.resources.mineral),
          mod: d.module_count,
        }),
      )}</p>
      <div class="inspect-actions" data-key="inspect-actions-debris">
        <button type="button" class="btn-sm primary" data-action="order-loot" data-id="${d.id}">${esc(t('inspect.loot_debris'))}</button>
      </div>
    `,
    );
  }
}

export function bindPanelActions(
  root: HTMLElement,
  getView: () => PlayerView | null,
  cb: PanelCallbacks,
): void {
  root.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const btn = target?.closest<HTMLElement>('[data-action]') ?? null;
    if (!btn) return;
    if (btn instanceof HTMLButtonElement && btn.disabled) return;
    const view = getView();
    if (!view) return;
    const action = btn.dataset['action'];

    switch (action) {
      case 'select-slot': {
        const idx = Number(btn.dataset['slot']);
        cb.selectSlot(cb.getSelectedSlot() === idx ? null : idx);
        break;
      }
      case 'toggle-slot': {
        event.stopPropagation();
        const idx = Number(btn.dataset['slot']);
        const enabled = btn.dataset['enabled'] === '1';
        cb.send({ type: 'toggle_slot', slot_index: idx, enabled });
        break;
      }
      case 'unequip-slot': {
        event.stopPropagation();
        const idx = Number(btn.dataset['slot']);
        cb.send({ type: 'unequip_slot', slot_index: idx });
        break;
      }
      case 'equip-item': {
        const itemId = Number(btn.dataset['item']);
        const chosen = cb.getSelectedSlot();
        const emptyIdx = view.self_ship.slots.findIndex((s) => s.state === 'empty');
        const targetSlot = chosen !== null ? chosen : emptyIdx >= 0 ? emptyIdx : 0;
        cb.send({ type: 'equip_module', slot_index: targetSlot, item_id: itemId });
        break;
      }
      case 'queue-bp': {
        const bp = btn.dataset['bp'];
        if (bp) cb.send({ type: 'queue_factory', blueprint: bp as BlueprintSpec['id'] });
        break;
      }
      case 'cancel-queue': {
        const idx = Number(btn.dataset['index']);
        cb.send({ type: 'cancel_factory_queue', queue_index: idx });
        break;
      }
      case 'toggle-tech': {
        const tid = btn.dataset['tech'] as TechId | undefined;
        if (!tid) return;
        const current = [...view.self_ship.active_projects];
        const pos = current.indexOf(tid);
        if (pos >= 0) {
          current.splice(pos, 1);
        } else {
          if (current.length >= view.self_ship.max_research_projects) {
            current.shift();
          }
          current.push(tid);
        }
        cb.send({ type: 'set_research_projects', projects: current });
        break;
      }
      case 'clear-route':
        cb.send({ type: 'clear_route' });
        break;
      case 'remove-stop': {
        const idx = Number(btn.dataset['index']);
        const next = view.self_ship.route.filter((_, i) => i !== idx);
        cb.send({ type: 'set_route', stops: next });
        break;
      }
      case 'lock-target': {
        const sid = Number(btn.dataset['ship']);
        const next = view.self_ship.target_ship === sid ? null : sid;
        cb.send({ type: 'set_target_ship', target_id: next });
        break;
      }
      case 'clear-target':
        cb.send({ type: 'set_target_ship', target_id: null });
        break;
      case 'follow-ship': {
        const sid = Number(btn.dataset['ship']);
        cb.send({
          type: 'set_route',
          stops: [{ kind: 'follow_ship', target_id: sid, stand_off: 360 }],
        });
        break;
      }
      case 'deploy-mine': {
        const h = view.self_ship.heading + Math.PI;
        cb.send({ type: 'deploy_mine', dir_x: Math.cos(h), dir_y: Math.sin(h) });
        break;
      }
      case 'close-inspect':
        cb.clearSelection();
        break;
      case 'order-orbit-star':
      case 'queue-orbit-star': {
        const id = Number(btn.dataset['id']);
        const radius = Number(btn.dataset['radius']) || 200;
        const stop: RouteStop = { kind: 'orbit_star', star_id: id, radius, direction: 1 };
        cb.send(action === 'order-orbit-star' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-orbit-planet':
      case 'queue-orbit-planet': {
        const id = Number(btn.dataset['id']);
        const radius = Number(btn.dataset['radius']) || 64;
        const stop: RouteStop = { kind: 'orbit_planet', planet_id: id, radius, direction: 1 };
        cb.send(action === 'order-orbit-planet' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-dock-gate':
      case 'queue-dock-gate': {
        const id = Number(btn.dataset['id']);
        const stop: RouteStop = { kind: 'dock_gate', gate_id: id };
        cb.send(action === 'order-dock-gate' ? { type: 'set_route', stops: [stop] } : { type: 'push_route_stop', stop });
        break;
      }
      case 'order-loot': {
        const id = Number(btn.dataset['id']);
        cb.send({ type: 'set_route', stops: [{ kind: 'loot_debris', debris_id: id }] });
        break;
      }
    }
  });

  root.addEventListener('input', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.dataset['range'] === 'pop-ratio') {
      cb.send({ type: 'set_active_pop_ratio', ratio: Number(input.value) / 100 });
    } else if (input.dataset['range'] === 'cruise-speed') {
      cb.send({ type: 'set_cruise_speed', speed: Number(input.value) });
    }
  });

  root.addEventListener('change', (event) => {
    const input = event.target as HTMLInputElement;
    if (input.dataset['toggle'] === 'auto-engage') {
      cb.send({ type: 'set_auto_engage', enabled: input.checked });
    }
  });
}
