import { t } from '../i18n/index.ts';
import type { BlueprintSpec, FacilityKind, PlayerView, StaticCatalog } from '../protocol.ts';
import { ti, type TablerIconName } from './icons.ts';
import { renderResourceTextHtml } from './resourceIcons.ts';
import { formatDurationYears, formatSignedPerYear, ratePerYear } from './timeFormat.ts';

export type ResourceFocus = 'all' | 'fuel' | 'biomass' | 'mineral' | 'population';
export type ProjectionHorizon = 60 | 120 | 300;

export interface ResourceSeriesKey {
  readonly id: Exclude<ResourceFocus, 'all'>;
  readonly label: string;
  readonly color: string;
  readonly current: number;
  readonly cap: number;
  readonly netRate: number;
}

export interface ProjectionPoint {
  readonly t: number;
  readonly fuel: number;
  readonly biomass: number;
  readonly mineral: number;
  readonly population: number;
}

export interface SeriesRunway {
  readonly id: Exclude<ResourceFocus, 'all'>;
  readonly status: 'growing' | 'draining' | 'full' | 'empty' | 'stable';
  readonly etaSec: number | null;
  readonly endValue: number;
}

export interface ProjectionModel {
  readonly horizonSec: ProjectionHorizon;
  readonly points: readonly ProjectionPoint[];
  readonly routeEtaSec: number | null;
  readonly biomassDepleteAt: number | null;
  readonly fuelDepleteAt: number | null;
  readonly runways: Record<Exclude<ResourceFocus, 'all'>, SeriesRunway>;
}

export interface PieSlice {
  readonly id: string;
  readonly label: string;
  readonly value: number;
  readonly color: string;
  readonly icon: TablerIconName;
  readonly share: number;
}

export interface FlowBreakdown {
  readonly incomeTotal: number;
  readonly expenseTotal: number;
  readonly net: number;
  readonly incomeSlices: readonly PieSlice[];
  readonly expenseSlices: readonly PieSlice[];
}

export const RESOURCE_COLORS: Record<Exclude<ResourceFocus, 'all'>, string> = {
  fuel: '#f2b66d',
  biomass: '#5ce0a0',
  mineral: '#df9b74',
  population: '#b38cf7',
};

export const RESOURCE_ICONS: Record<ResourceFocus, TablerIconName> = {
  all: 'chart-pie',
  fuel: 'flame',
  biomass: 'leaf',
  mineral: 'diamond',
  population: 'user',
};

function esc(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function findBlueprint(catalog: StaticCatalog, id: string): BlueprintSpec | undefined {
  return catalog.blueprints.find((b) => b.id === id);
}

/**
 * Forward-simulates Fuel, Biomass, Minerals, and Population over `horizonSec`
 * using the ship's current flow breakdown, coupled pop/biomass dynamics,
 * and active autopilot route fuel burn.
 */
export function computeResourceProjection(
  view: PlayerView,
  horizonSec: ProjectionHorizon,
  catalog?: StaticCatalog,
): ProjectionModel {
  const ship = view.self_ship;
  const flows = ship.rates.flows;
  const steps = 40;
  const dt = horizonSec / steps;

  const caps = {
    fuel: Math.max(1, ship.caps.fuel),
    biomass: Math.max(1, ship.caps.biomass),
    mineral: Math.max(1, ship.caps.mineral),
    population: Math.max(1, ship.max_population),
  };

  let fuel = ship.resources.fuel;
  let biomass = ship.resources.biomass;
  let mineral = ship.resources.mineral;
  let pop = ship.population;
  let activePop = ship.rates.active_population;

  const fuelIn = flows.fuel_in_solar + flows.fuel_in_planet + flows.fuel_in_debris;
  const fuelOutSteady = flows.fuel_out_facilities + flows.fuel_out_weapons;

  const firstStop = ship.route[0];
  const isTransitStop =
    firstStop !== undefined &&
    (firstStop.kind === 'waypoint' ||
      firstStop.kind === 'dock_gate' ||
      firstStop.kind === 'loot_debris' ||
      (!ship.orbit_captured && view.route_preview.estimated_fuel_cost > 4.5));
  const hasRouteBurn =
    ship.nav_mode === 'autopilot' &&
    isTransitStop &&
    view.route_preview.estimated_time > 0.5 &&
    view.route_preview.estimated_fuel_cost > 0.5;
  const routeEtaSec =
    hasRouteBurn && view.route_preview.estimated_time <= horizonSec
      ? view.route_preview.estimated_time
      : null;
  const routeBurnRate = hasRouteBurn
    ? view.route_preview.estimated_fuel_cost / Math.max(0.5, view.route_preview.estimated_time)
    : flows.fuel_out_engines;

  const bioIn = flows.biomass_in_planet + flows.biomass_in_debris;
  const bioPerActivePop =
    ship.rates.active_population > 0.05
      ? flows.biomass_out_crew / ship.rates.active_population
      : 0.042;
  const basePopGrowth = catalog?.base_pop_growth_rate ?? (ship.rates.pop_growth > 0 ? ship.rates.pop_growth : 0.28);
  const crewTransferRate = catalog?.crew_transfer_rate ?? 2.0;

  // Total workstation cap of currently open (non-Off) facilities bounds awake demand.
  let openWorkstations = 0;
  for (const slot of ship.slots) {
    if (slot.state === 'active' && slot.mode !== 'off') {
      const spec = catalog ? findBlueprint(catalog, slot.module.blueprint) : undefined;
      openWorkstations += spec?.workstations ?? Math.max(slot.target_workers, slot.workers);
    }
  }

  const minIn = flows.mineral_in_rocky + flows.mineral_in_ringed + flows.mineral_in_debris;
  const minOut = flows.mineral_out_repair + flows.mineral_out_weapons;

  let fuelDepleteAt: number | null = fuel <= 0.01 ? 0 : null;
  let biomassDepleteAt: number | null = biomass <= 0.01 ? 0 : null;
  let mineralDepleteAt: number | null = mineral <= 0.01 ? 0 : null;
  let fuelFullAt: number | null = fuel >= caps.fuel - 0.05 ? 0 : null;
  let biomassFullAt: number | null = biomass >= caps.biomass - 0.05 ? 0 : null;
  let mineralFullAt: number | null = mineral >= caps.mineral - 0.05 ? 0 : null;
  let popFullAt: number | null = pop >= caps.population - 0.05 ? 0 : null;

  const points: ProjectionPoint[] = [{ t: 0, fuel, biomass, mineral, population: pop }];

  for (let i = 1; i <= steps; i += 1) {
    const tCur = i * dt;
    const engineBurn = hasRouteBurn
      ? tCur <= view.route_preview.estimated_time
        ? routeBurnRate
        : 0
      : flows.fuel_out_engines;

    const prevFuel = fuel;
    fuel = clamp(fuel + (fuelIn - fuelOutSteady - engineBurn) * dt, 0, caps.fuel);
    if (fuelDepleteAt === null && prevFuel > 0.01 && fuel <= 0.01) {
      fuelDepleteAt = tCur;
    }
    if (fuelFullAt === null && prevFuel < caps.fuel - 0.05 && fuel >= caps.fuel - 0.05) {
      fuelFullAt = tCur;
    }

    const desiredBudget = biomass > 0.01 ? pop * ship.active_ratio : 0;
    const targetActive =
      desiredBudget <= 0
        ? 0
        : openWorkstations > 0
          ? Math.min(desiredBudget, openWorkstations)
          : Math.min(desiredBudget, 1);
    if (biomass <= 0.01) {
      activePop = 0;
    } else {
      const diff = targetActive - activePop;
      const step = Math.min(Math.abs(diff), crewTransferRate * dt);
      activePop += Math.sign(diff) * step;
    }

    const prevBio = biomass;
    biomass = clamp(biomass + (bioIn - activePop * bioPerActivePop) * dt, 0, caps.biomass);
    if (biomassDepleteAt === null && prevBio > 0.01 && biomass <= 0.01) {
      biomassDepleteAt = tCur;
    }
    if (biomassFullAt === null && prevBio < caps.biomass - 0.05 && biomass >= caps.biomass - 0.05) {
      biomassFullAt = tCur;
    }

    const prevMin = mineral;
    mineral = clamp(mineral + (minIn - minOut) * dt, 0, caps.mineral);
    if (mineralDepleteAt === null && prevMin > 0.01 && mineral <= 0.01) {
      mineralDepleteAt = tCur;
    }
    if (mineralFullAt === null && prevMin < caps.mineral - 0.05 && mineral >= caps.mineral - 0.05) {
      mineralFullAt = tCur;
    }

    const prevPop = pop;
    if (biomass > 1.0 && basePopGrowth > 0) {
      pop = clamp(pop + basePopGrowth * dt, 0, caps.population);
    }
    if (popFullAt === null && prevPop < caps.population - 0.05 && pop >= caps.population - 0.05) {
      popFullAt = tCur;
    }

    points.push({ t: tCur, fuel, biomass, mineral, population: pop });
  }

  const mkRunway = (
    id: Exclude<ResourceFocus, 'all'>,
    startVal: number,
    endVal: number,
    cap: number,
    rate: number,
    depleteAt: number | null,
    fullAt: number | null,
  ): SeriesRunway => {
    if (startVal <= 0.05 && rate <= 0.01) {
      return { id, status: 'empty', etaSec: 0, endValue: endVal };
    }
    if (startVal >= cap - 0.1 && rate >= -0.01) {
      return { id, status: 'full', etaSec: 0, endValue: endVal };
    }
    if (depleteAt !== null) {
      return { id, status: 'draining', etaSec: depleteAt, endValue: endVal };
    }
    if (fullAt !== null && rate > 0.02) {
      return { id, status: 'growing', etaSec: fullAt, endValue: endVal };
    }
    if (rate < -0.02) {
      const linearEta = startVal / Math.abs(rate);
      return { id, status: 'draining', etaSec: linearEta, endValue: endVal };
    }
    if (rate > 0.02) {
      const linearEta = (cap - startVal) / rate;
      return { id, status: 'growing', etaSec: linearEta, endValue: endVal };
    }
    return { id, status: 'stable', etaSec: null, endValue: endVal };
  };

  return {
    horizonSec,
    points,
    routeEtaSec,
    biomassDepleteAt,
    fuelDepleteAt,
    runways: {
      fuel: mkRunway('fuel', ship.resources.fuel, fuel, caps.fuel, ship.rates.fuel_net, fuelDepleteAt, fuelFullAt),
      biomass: mkRunway(
        'biomass',
        ship.resources.biomass,
        biomass,
        caps.biomass,
        ship.rates.biomass_net,
        biomassDepleteAt,
        biomassFullAt,
      ),
      mineral: mkRunway(
        'mineral',
        ship.resources.mineral,
        mineral,
        caps.mineral,
        ship.rates.mineral_net - flows.mineral_out_weapons,
        mineralDepleteAt,
        mineralFullAt,
      ),
      population: mkRunway(
        'population',
        ship.population,
        pop,
        caps.population,
        ship.rates.pop_growth,
        null,
        popFullAt,
      ),
    },
  };
}

function finalizeSlices(
  raw: Array<{ id: string; label: string; value: number; color: string; icon: TablerIconName }>,
): {
  total: number;
  slices: PieSlice[];
} {
  const filtered = raw.filter((r) => r.value > 0.004).sort((a, b) => b.value - a.value);
  const total = filtered.reduce((acc, item) => acc + item.value, 0);
  if (total <= 0) return { total: 0, slices: [] };
  return {
    total,
    slices: filtered.map((item) => ({
      ...item,
      share: item.value / total,
    })),
  };
}

/**
 * Computes categorized income and expense pie slices for the focused resource
 * (or combined economy overview).
 */
export function computeFlowBreakdown(
  view: PlayerView,
  catalog: StaticCatalog,
  focus: ResourceFocus,
): FlowBreakdown {
  const ship = view.self_ship;
  const flows = ship.rates.flows;

  // Sub-bucket active facility fuel upkeep and actual staffed workers by FacilityKind
  const upkeepByGroup = { research: 0, weapons: 0, repair: 0 };
  const workersByKind: Record<FacilityKind, number> = {
    research: 0,
    artillery: 0,
    drones: 0,
    torpedo_launcher: 0,
    repair: 0,
    teleporter: 0,
    blackhole_generator: 0,
  };
  let totalSlotWorkers = 0;

  for (const slot of ship.slots) {
    if (slot.state !== 'active') continue;
    const spec = findBlueprint(catalog, slot.module.blueprint);
    if (!spec) continue;
    if (slot.workers > 0.001) {
      workersByKind[spec.kind] += slot.workers;
      totalSlotWorkers += slot.workers;
    }
    if (slot.mode === 'off' || slot.workers <= 0.05) continue;
    if (spec.kind === 'research') upkeepByGroup.research += spec.fuel_upkeep;
    else if (spec.kind === 'repair') upkeepByGroup.repair += spec.fuel_upkeep;
    else upkeepByGroup.weapons += spec.fuel_upkeep;
  }

  // Scale facility upkeep buckets to match reported flows.fuel_out_facilities in case of mock fixture tweaks
  const rawUpkeepSum = upkeepByGroup.research + upkeepByGroup.weapons + upkeepByGroup.repair;
  const upkeepScale = rawUpkeepSum > 0.001 ? flows.fuel_out_facilities / rawUpkeepSum : 0;

  const rawIncome: Array<{ id: string; label: string; value: number; color: string; icon: TablerIconName }> = [];
  const rawExpense: Array<{ id: string; label: string; value: number; color: string; icon: TablerIconName }> = [];

  if (focus === 'fuel') {
    rawIncome.push(
      { id: 'solar', label: t('res.src_solar'), value: flows.fuel_in_solar, color: '#f2b66d', icon: 'sun' },
      { id: 'ringed', label: t('res.src_ringed_fuel'), value: flows.fuel_in_planet, color: '#4fd1c5', icon: 'world' },
      { id: 'debris', label: t('res.src_debris'), value: flows.fuel_in_debris, color: '#5ce0a0', icon: 'package' },
    );
    rawExpense.push(
      { id: 'engines', label: t('res.src_engines'), value: flows.fuel_out_engines, color: '#ef6c72', icon: 'engine' },
      { id: 'wfire', label: t('res.src_weapons_fire'), value: flows.fuel_out_weapons, color: '#f97393', icon: 'bolt' },
      { id: 'up-res', label: t('res.src_upkeep_research'), value: upkeepByGroup.research * upkeepScale, color: '#b38cf7', icon: 'microscope' },
      { id: 'up-wep', label: t('res.src_upkeep_weapons'), value: upkeepByGroup.weapons * upkeepScale, color: '#f28c6d', icon: 'target' },
      { id: 'up-repair', label: t('res.src_upkeep_repair'), value: upkeepByGroup.repair * upkeepScale, color: '#71aac9', icon: 'shield-half' },
    );
  } else if (focus === 'biomass') {
    rawIncome.push(
      { id: 'habitable', label: t('res.src_habitable'), value: flows.biomass_in_planet, color: '#5ce0a0', icon: 'leaf' },
      { id: 'debris', label: t('res.src_debris'), value: flows.biomass_in_debris, color: '#4fd1c5', icon: 'package' },
    );
    const totalCrew = Math.max(totalSlotWorkers, ship.rates.active_population);
    if (flows.biomass_out_crew > 0.004 && totalCrew > 0.01) {
      const perCrewBio = flows.biomass_out_crew / totalCrew;
      const weaponWorkers =
        workersByKind.artillery +
        workersByKind.drones +
        workersByKind.torpedo_launcher +
        workersByKind.teleporter +
        workersByKind.blackhole_generator;
      const standbyWorkers = Math.max(0, ship.rates.active_population - totalSlotWorkers);
      rawExpense.push(
        { id: 'crew-res', label: t('res.src_crew_research'), value: workersByKind.research * perCrewBio, color: '#b38cf7', icon: 'microscope' },
        { id: 'crew-wep', label: t('res.src_crew_weapons'), value: weaponWorkers * perCrewBio, color: '#ef6c72', icon: 'target' },
        { id: 'crew-repair', label: t('res.src_crew_repair'), value: workersByKind.repair * perCrewBio, color: '#71aac9', icon: 'shield-half' },
        { id: 'crew-standby', label: t('res.src_crew_standby'), value: standbyWorkers * perCrewBio, color: '#5ce0a0', icon: 'user' },
      );
    } else if (flows.biomass_out_crew > 0.004) {
      rawExpense.push({
        id: 'crew',
        label: t('res.src_crew_bio'),
        value: flows.biomass_out_crew,
        color: '#ef6c72',
        icon: 'user',
      });
    }
  } else if (focus === 'mineral') {
    rawIncome.push(
      { id: 'rocky', label: t('res.src_rocky'), value: flows.mineral_in_rocky, color: '#df9b74', icon: 'diamond' },
      { id: 'ringed', label: t('res.src_ringed_min'), value: flows.mineral_in_ringed, color: '#4fd1c5', icon: 'world' },
      { id: 'debris', label: t('res.src_debris'), value: flows.mineral_in_debris, color: '#5ce0a0', icon: 'package' },
    );
    rawExpense.push(
      { id: 'rep-min', label: t('res.src_repair_mineral'), value: flows.mineral_out_repair, color: '#71aac9', icon: 'shield-half' },
      { id: 'wep-min', label: t('res.src_artillery_mineral'), value: flows.mineral_out_weapons, color: '#ef6c72', icon: 'bolt' },
      { id: 'fab', label: t('res.src_factory_draw'), value: flows.factory_mineral_rate, color: '#c8a25a', icon: 'tool' },
    );
  } else if (focus === 'population') {
    rawIncome.push(
      { id: 'pop-growth', label: t('res.src_pop_growth'), value: Math.max(0, ship.rates.pop_growth), color: '#b38cf7', icon: 'user' },
    );
    rawExpense.push({
      id: 'crew-bio',
      label: t('res.src_crew_bio'),
      value: flows.biomass_out_crew,
      color: '#5ce0a0',
      icon: 'leaf',
    });
  } else {
    const debrisAll = flows.fuel_in_debris + flows.biomass_in_debris + flows.mineral_in_debris;
    rawIncome.push(
      { id: 'fuel-in', label: t('res.src_fuel_in'), value: flows.fuel_in_solar + flows.fuel_in_planet, color: '#f2b66d', icon: 'flame' },
      { id: 'bio-in', label: t('res.src_bio_in'), value: flows.biomass_in_planet, color: '#5ce0a0', icon: 'leaf' },
      { id: 'min-in', label: t('res.src_min_in'), value: flows.mineral_in_rocky + flows.mineral_in_ringed, color: '#df9b74', icon: 'diamond' },
      { id: 'debris-in', label: t('res.src_debris'), value: debrisAll, color: '#4fd1c5', icon: 'package' },
    );
    rawExpense.push(
      { id: 'engines', label: t('res.src_engines'), value: flows.fuel_out_engines, color: '#ef6c72', icon: 'engine' },
      { id: 'upkeep', label: t('res.src_upkeep_all'), value: flows.fuel_out_facilities, color: '#f2b66d', icon: 'tool' },
      { id: 'weapons', label: t('res.src_weapons_fire'), value: flows.fuel_out_weapons + flows.mineral_out_weapons, color: '#f97393', icon: 'bolt' },
      { id: 'repair', label: t('res.src_repair_mineral'), value: flows.mineral_out_repair, color: '#71aac9', icon: 'shield-half' },
      { id: 'crew', label: t('res.src_crew_bio'), value: flows.biomass_out_crew, color: '#5ce0a0', icon: 'user' },
      { id: 'factory', label: t('res.src_factory_draw'), value: flows.factory_mineral_rate, color: '#c8a25a', icon: 'box' },
    );
  }

  const inc = finalizeSlices(rawIncome);
  const exp = finalizeSlices(rawExpense);
  const net =
    focus === 'fuel'
      ? ship.rates.fuel_net
      : focus === 'biomass'
        ? ship.rates.biomass_net
        : focus === 'mineral'
          ? ship.rates.mineral_net
          : focus === 'population'
            ? ship.rates.pop_growth
            : inc.total - exp.total;

  return {
    incomeTotal: inc.total,
    expenseTotal: exp.total,
    net,
    incomeSlices: inc.slices,
    expenseSlices: exp.slices,
  };
}

function buildSmoothPath(coords: ReadonlyArray<{ x: number; y: number }>): string {
  if (coords.length === 0) return '';
  const first = coords[0];
  if (!first) return '';
  if (coords.length === 1) return `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;

  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < coords.length; i += 1) {
    const prev = coords[i - 1]!;
    const cur = coords[i]!;
    const midX = (prev.x + cur.x) * 0.5;
    d += ` Q ${prev.x.toFixed(1)} ${prev.y.toFixed(1)} ${midX.toFixed(1)} ${((prev.y + cur.y) * 0.5).toFixed(1)}`;
  }
  const last = coords[coords.length - 1]!;
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  return d;
}

function renderProjectionSvg(
  view: PlayerView,
  model: ProjectionModel,
  focus: ResourceFocus,
): string {
  const ship = view.self_ship;
  const W = 468;
  const H = 184;
  const padL = 38;
  const padR = 16;
  const padT = 18;
  const padB = 26;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const caps = {
    fuel: Math.max(1, ship.caps.fuel),
    biomass: Math.max(1, ship.caps.biomass),
    mineral: Math.max(1, ship.caps.mineral),
    population: Math.max(1, ship.max_population),
  };

  const toX = (tSec: number): number => padL + (tSec / model.horizonSec) * plotW;

  const yMax = focus === 'all' ? 100 : caps[focus];
  const toY = (val: number): number => padT + (1 - clamp(val / Math.max(1, yMax), 0, 1)) * plotH;

  // Gridlines & Y labels
  const gridTicks = [0, 0.25, 0.5, 0.75, 1];
  const gridHtml = gridTicks
    .map((frac) => {
      const y = padT + (1 - frac) * plotH;
      const val = Math.round(frac * yMax);
      const label = focus === 'all' ? `${val}%` : `${val}`;
      const isCap = frac === 1;
      return `<g>
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}"
          stroke="${isCap ? '#465d78' : '#1b2c42'}"
          stroke-width="${isCap ? '1' : '0.8'}"
          ${isCap ? 'stroke-dasharray="4 3"' : ''} />
        <text x="${padL - 6}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" fill="#7c93ae" font-size="9.5" font-family="var(--mono)">${label}</text>
      </g>`;
    })
    .join('');

  // X time axis labels (in game years)
  const xTicks = [0, 0.25, 0.5, 0.75, 1];
  const xAxisHtml = xTicks
    .map((frac) => {
      const sec = frac * model.horizonSec;
      const x = padL + frac * plotW;
      const label = frac === 0 ? '0' : `+${formatDurationYears(sec)}`;
      return `<text x="${x.toFixed(1)}" y="${H - 7}" text-anchor="${frac === 0 ? 'start' : frac === 1 ? 'end' : 'middle'}" fill="#7c93ae" font-size="9.5" font-family="var(--mono)">${esc(label)}</text>`;
    })
    .join('');

  // Danger floor band (0 - 15%)
  const dangerY = padT + 0.85 * plotH;
  const dangerBandHtml = `<rect x="${padL}" y="${dangerY.toFixed(1)}" width="${plotW}" height="${(0.15 * plotH).toFixed(1)}" fill="rgba(239, 108, 114, 0.08)" />`;

  // Route arrival marker
  let routeMarkerHtml = '';
  if (model.routeEtaSec !== null) {
    const rx = toX(model.routeEtaSec);
    routeMarkerHtml = `<g data-key="route-eta-marker">
      <line x1="${rx.toFixed(1)}" y1="${padT}" x2="${rx.toFixed(1)}" y2="${padT + plotH}" stroke="#4fd1c5" stroke-width="1" stroke-dasharray="3 3" opacity="0.75" />
      <text x="${Math.min(W - padR - 4, rx + 4).toFixed(1)}" y="${padT + 10}" fill="#4fd1c5" font-size="9" font-family="var(--mono)">${esc(t('res.route_eta'))}</text>
    </g>`;
  }

  // Curves
  const seriesKeys: Array<Exclude<ResourceFocus, 'all'>> =
    focus === 'all' ? ['fuel', 'biomass', 'mineral', 'population'] : [focus];

  const defsHtml = seriesKeys
    .map((key) => {
      const color = RESOURCE_COLORS[key];
      return `<linearGradient id="proj-grad-${key}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${color}" stop-opacity="${focus === 'all' ? '0.16' : '0.32'}" />
        <stop offset="100%" stop-color="${color}" stop-opacity="0.01" />
      </linearGradient>`;
    })
    .join('');

  const pathsHtml = seriesKeys
    .map((key) => {
      const color = RESOURCE_COLORS[key];
      const cap = caps[key];
      const coords = model.points.map((pt) => {
        const raw = pt[key];
        const yVal = focus === 'all' ? (raw / cap) * 100 : raw;
        return { x: toX(pt.t), y: toY(yVal) };
      });
      const lineD = buildSmoothPath(coords);
      const first = coords[0]!;
      const last = coords[coords.length - 1]!;
      const baseY = (padT + plotH).toFixed(1);
      const areaD = `${lineD} L ${last.x.toFixed(1)} ${baseY} L ${first.x.toFixed(1)} ${baseY} Z`;

      // Depletion marker dot
      let depleteDot = '';
      const depAt = key === 'fuel' ? model.fuelDepleteAt : key === 'biomass' ? model.biomassDepleteAt : null;
      if (depAt !== null && depAt > 0 && depAt <= model.horizonSec) {
        const dx = toX(depAt);
        const dy = toY(0);
        depleteDot = `<circle cx="${dx.toFixed(1)}" cy="${dy.toFixed(1)}" r="4" fill="#ef6c72" stroke="#0a1421" stroke-width="1.5" />`;
      }

      return `<g data-key="series-${key}">
        <path d="${areaD}" fill="url(#proj-grad-${key})" />
        <path d="${lineD}" fill="none" stroke="${color}" stroke-width="${focus === 'all' ? '1.9' : '2.4'}" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="${first.x.toFixed(1)}" cy="${first.y.toFixed(1)}" r="2.8" fill="${color}" />
        <circle cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="3.4" fill="${color}" stroke="#0a1421" stroke-width="1.4" />
        ${depleteDot}
      </g>`;
    })
    .join('');

  return `<svg class="proj-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('res.projection_title'))}" data-key="proj-svg">
    <defs>${defsHtml}</defs>
    ${dangerBandHtml}
    ${gridHtml}
    ${routeMarkerHtml}
    ${pathsHtml}
    ${xAxisHtml}
  </svg>`;
}

function polarToCart(cx: number, cy: number, r: number, angleRad: number): { x: number; y: number } {
  return {
    x: cx + r * Math.cos(angleRad),
    y: cy + r * Math.sin(angleRad),
  };
}

function donutArcPath(
  cx: number,
  cy: number,
  outerR: number,
  innerR: number,
  startAngle: number,
  endAngle: number,
): string {
  const o1 = polarToCart(cx, cy, outerR, startAngle);
  const o2 = polarToCart(cx, cy, outerR, endAngle);
  const i1 = polarToCart(cx, cy, innerR, endAngle);
  const i2 = polarToCart(cx, cy, innerR, startAngle);
  const largeArc = endAngle - startAngle > Math.PI ? 1 : 0;
  return [
    `M ${o1.x.toFixed(2)} ${o1.y.toFixed(2)}`,
    `A ${outerR} ${outerR} 0 ${largeArc} 1 ${o2.x.toFixed(2)} ${o2.y.toFixed(2)}`,
    `L ${i1.x.toFixed(2)} ${i1.y.toFixed(2)}`,
    `A ${innerR} ${innerR} 0 ${largeArc} 0 ${i2.x.toFixed(2)} ${i2.y.toFixed(2)}`,
    'Z',
  ].join(' ');
}

function renderPieSvg(
  slices: readonly PieSlice[],
  totalPerYear: number,
  sign: '+' | '-',
  accentColor: string,
  ariaLabel: string,
  key: string,
): string {
  const cx = 60;
  const cy = 60;
  const outerR = 52;
  const innerR = 33;

  let ringsHtml = '';
  if (slices.length === 0 || totalPerYear <= 0.004) {
    ringsHtml = `<circle cx="${cx}" cy="${cy}" r="${(outerR + innerR) * 0.5}" fill="none" stroke="#22354e" stroke-width="${outerR - innerR}" stroke-dasharray="4 4" />`;
  } else if (slices.length === 1) {
    const only = slices[0]!;
    ringsHtml = `<circle cx="${cx}" cy="${cy}" r="${(outerR + innerR) * 0.5}" fill="none" stroke="${only.color}" stroke-width="${outerR - innerR}" />`;
  } else {
    const gap = 0.032; // subtle radian gap between slices
    let cursor = -Math.PI * 0.5;
    ringsHtml = slices
      .map((sl) => {
        const sweep = sl.share * Math.PI * 2;
        const a0 = cursor + (sweep > gap * 2 ? gap * 0.5 : 0);
        const a1 = cursor + sweep - (sweep > gap * 2 ? gap * 0.5 : 0);
        cursor += sweep;
        if (a1 <= a0 + 0.002) return '';
        return `<path d="${donutArcPath(cx, cy, outerR, innerR, a0, a1)}" fill="${sl.color}" data-key="slice-${sl.id}" />`;
      })
      .join('');
  }

  const centerText = totalPerYear <= 0.004 ? '0.0' : `${sign}${totalPerYear.toFixed(1)}`;
  return `<svg class="pie-svg" viewBox="0 0 120 120" role="img" aria-label="${esc(ariaLabel)}" data-key="${key}">
    <circle cx="${cx}" cy="${cy}" r="${innerR - 2}" fill="#0a1320" />
    ${ringsHtml}
    <text x="${cx}" y="${cy - 1}" text-anchor="middle" fill="${totalPerYear <= 0.004 ? '#7c93ae' : accentColor}" font-size="14" font-weight="700" font-family="var(--mono)">${centerText}</text>
    <text x="${cx}" y="${cy + 13}" text-anchor="middle" fill="#7c93ae" font-size="9.5" font-family="var(--mono)">${esc(t('time.per_year'))}</text>
  </svg>`;
}

function formatRunwayBadge(runway: SeriesRunway): { text: string; tone: string } {
  switch (runway.status) {
    case 'empty':
      return { text: t('res.depleted'), tone: 'danger' };
    case 'full':
      return { text: t('res.at_cap'), tone: 'ok' };
    case 'draining':
      return {
        text: t('res.depletes_in', { dur: formatDurationYears(runway.etaSec ?? 0) }),
        tone: (runway.etaSec ?? 999) < 45 ? 'danger' : 'warn',
      };
    case 'growing':
      return {
        text: t('res.full_in', { dur: formatDurationYears(runway.etaSec ?? 0) }),
        tone: 'ok',
      };
    case 'stable':
      return { text: t('res.stable'), tone: 'muted' };
  }
}

export function renderResourcesPanelHtml(
  view: PlayerView,
  catalog: StaticCatalog,
  focus: ResourceFocus,
  horizon: ProjectionHorizon,
): string {
  const ship = view.self_ship;
  const perYear = t('time.per_year');
  const model = computeResourceProjection(view, horizon, catalog);
  const breakdown = computeFlowBreakdown(view, catalog, focus);

  const filterTabs: Array<{ id: ResourceFocus; label: string; color: string }> = [
    { id: 'all', label: t('res.filter_all'), color: '#e6b85c' },
    { id: 'fuel', label: t('res.filter_fuel'), color: RESOURCE_COLORS.fuel },
    { id: 'biomass', label: t('res.filter_biomass'), color: RESOURCE_COLORS.biomass },
    { id: 'mineral', label: t('res.filter_mineral'), color: RESOURCE_COLORS.mineral },
    { id: 'population', label: t('res.filter_population'), color: RESOURCE_COLORS.population },
  ];

  const filtersHtml = filterTabs
    .map(
      (f) => `<button type="button" class="res-filter-btn ${focus === f.id ? 'is-active' : ''}${f.id === 'all' ? '' : ' is-icon-only'}" data-key="res-f-${f.id}" data-action="set-res-focus" data-focus="${f.id}" title="${esc(f.label)}" aria-label="${esc(f.label)}">
        ${ti(RESOURCE_ICONS[f.id], { size: 14, color: f.color })}
        ${f.id === 'all' ? `<span>${esc(f.label)}</span>` : ''}
      </button>`,
    )
    .join('');

  const horizons: ProjectionHorizon[] = [60, 120, 300];
  const horizonBtnsHtml = horizons
    .map(
      (h) => `<button type="button" class="horizon-btn ${horizon === h ? 'is-active' : ''}" data-key="res-h-${h}" data-action="set-res-horizon" data-horizon="${h}">${esc(formatDurationYears(h))}</button>`,
    )
    .join('');

  const cardsData: Array<{
    id: Exclude<ResourceFocus, 'all'>;
    label: string;
    cur: number;
    cap: number;
    rate: number;
    color: string;
  }> = [
    { id: 'fuel', label: t('telemetry.fuel'), cur: ship.resources.fuel, cap: ship.caps.fuel, rate: ship.rates.fuel_net, color: RESOURCE_COLORS.fuel },
    { id: 'biomass', label: t('telemetry.biomass'), cur: ship.resources.biomass, cap: ship.caps.biomass, rate: ship.rates.biomass_net, color: RESOURCE_COLORS.biomass },
    { id: 'mineral', label: t('telemetry.mineral'), cur: ship.resources.mineral, cap: ship.caps.mineral, rate: ship.rates.mineral_net, color: RESOURCE_COLORS.mineral },
    { id: 'population', label: t('telemetry.pop'), cur: ship.population, cap: ship.max_population, rate: ship.rates.pop_growth, color: RESOURCE_COLORS.population },
  ];

  const summaryCardsHtml = cardsData
    .map((c) => {
      const runway = model.runways[c.id];
      const badge = formatRunwayBadge(runway);
      const pct = Math.min(100, Math.round((c.cur / Math.max(1, c.cap)) * 100));
      const isSel = focus === c.id;
      const rateYr = ratePerYear(c.rate);
      return `<button type="button" class="res-kpi ${isSel ? 'is-focused' : ''}" data-key="kpi-${c.id}" data-action="set-res-focus" data-focus="${c.id}" title="${esc(c.label)}">
        <div class="res-kpi-top">
          <span class="res-kpi-label">${ti(RESOURCE_ICONS[c.id], { size: 13, color: c.color })}</span>
          <span class="rate-num ${rateYr > 0.04 ? 'pos' : rateYr < -0.04 ? 'neg' : ''}">${formatSignedPerYear(c.rate)}${esc(perYear)}</span>
        </div>
        <div class="res-kpi-val">
          <strong>${c.cur.toFixed(0)}</strong><span class="tel-sub">/${Math.round(c.cap)}</span>
          <span class="res-end-val">→${runway.endValue.toFixed(0)}</span>
        </div>
        <div class="mini-bar"><span style="width:${pct}%;background:${c.color}"></span></div>
        <div class="res-kpi-foot">
          <span class="runway-tag ${badge.tone}">${esc(badge.text)}</span>
        </div>
      </button>`;
    })
    .join('');

  const focusToken =
    focus === 'fuel'
      ? '{fuel}'
      : focus === 'biomass'
        ? '{biomass}'
        : focus === 'mineral'
          ? '{mineral}'
          : '{pop}';
  const focusCap =
    focus === 'fuel'
      ? Math.round(ship.caps.fuel)
      : focus === 'biomass'
        ? Math.round(ship.caps.biomass)
        : focus === 'mineral'
          ? Math.round(ship.caps.mineral)
          : Math.round(ship.max_population);

  const horizonLabel = formatDurationYears(horizon);
  const projSubHtml =
    focus === 'all'
      ? esc(t('res.projection_sub_all', { dur: horizonLabel }))
      : renderResourceTextHtml(
          t('res.projection_sub_single', { name: focusToken, dur: horizonLabel, cap: focusCap }),
          12,
        );

  const incomeTotalYr = ratePerYear(breakdown.incomeTotal);
  const expenseTotalYr = ratePerYear(breakdown.expenseTotal);
  const netYr = ratePerYear(breakdown.net);

  const renderLegend = (slices: readonly PieSlice[], sign: '+' | '-', emptyTitle: string, emptyHint: string) => {
    if (slices.length === 0) {
      return `<div class="pie-empty" data-key="pie-empty-${sign}">
        <div>${esc(emptyTitle)}</div>
        <span class="muted-tiny">${esc(emptyHint)}</span>
      </div>`;
    }
    return `<div class="pie-legend" data-key="pie-legend-${sign}">${slices
      .map(
        (sl) => `<div class="pie-legend-row" data-key="leg-${sign}-${sl.id}">
          ${ti(sl.icon, { size: 12, color: sl.color })}
          <span class="pie-leg-name">${renderResourceTextHtml(sl.label, 12)}</span>
          <span class="mono-val">${sign}${ratePerYear(sl.value).toFixed(2)}${esc(perYear)}</span>
          <span class="pie-leg-pct">${Math.round(sl.share * 100)}%</span>
        </div>`,
      )
      .join('')}</div>`;
  };

  return `
    <div class="res-filter-bar" data-key="res-filters">${filtersHtml}</div>

    <div class="res-kpi-grid" data-key="res-kpis">${summaryCardsHtml}</div>

    <section class="panel-block res-chart-block" data-key="res-projection">
      <div class="block-head">
        <div>
          <h3>${esc(t('res.projection_title'))}</h3>
          <p class="block-sub">${projSubHtml}</p>
        </div>
        <div class="horizon-group" data-key="res-horizons">${horizonBtnsHtml}</div>
      </div>
      <div class="proj-canvas-wrap">
        ${renderProjectionSvg(view, model, focus)}
      </div>
    </section>

    <section class="panel-block res-pie-section" data-key="res-breakdown">
      <div class="block-head">
        <h3>${esc(t('res.income_title'))} / ${esc(t('res.expense_title'))}</h3>
        ${
          focus === 'all'
            ? `<div class="res-all-net-strip" title="${esc(t('res.all_flows_hint'))}">
                <span class="res-net-pill" style="--pill-c:${RESOURCE_COLORS.fuel}">${ti('flame', { size: 11, color: RESOURCE_COLORS.fuel })}${formatSignedPerYear(ship.rates.fuel_net)}</span>
                <span class="res-net-pill" style="--pill-c:${RESOURCE_COLORS.biomass}">${ti('leaf', { size: 11, color: RESOURCE_COLORS.biomass })}${formatSignedPerYear(ship.rates.biomass_net)}</span>
                <span class="res-net-pill" style="--pill-c:${RESOURCE_COLORS.mineral}">${ti('diamond', { size: 11, color: RESOURCE_COLORS.mineral })}${formatSignedPerYear(ship.rates.mineral_net)}</span>
              </div>`
            : `<span class="mono-val ${netYr > 0.04 ? 'pos' : netYr < -0.04 ? 'neg' : ''}">${esc(t('res.net_balance'))}: ${formatSignedPerYear(breakdown.net)}${esc(perYear)}</span>`
        }
      </div>
      <div class="pie-split-grid">
        <div class="pie-card" data-key="pie-card-in">
          <div class="pie-card-title">
            <span>${esc(t('res.income_title'))}</span>
            ${focus === 'all' ? '' : `<span class="rate-num pos">+${incomeTotalYr.toFixed(2)}${esc(perYear)}</span>`}
          </div>
          <div class="pie-body">
            ${renderPieSvg(breakdown.incomeSlices, incomeTotalYr, '+', '#5ce0a0', t('res.income_title'), 'pie-svg-in')}
            ${renderLegend(breakdown.incomeSlices, '+', t('res.no_income'), t('res.no_income_hint'))}
          </div>
        </div>
        <div class="pie-card" data-key="pie-card-out">
          <div class="pie-card-title">
            <span>${esc(t('res.expense_title'))}</span>
            ${focus === 'all' ? '' : `<span class="rate-num neg">-${expenseTotalYr.toFixed(2)}${esc(perYear)}</span>`}
          </div>
          <div class="pie-body">
            ${renderPieSvg(breakdown.expenseSlices, expenseTotalYr, '-', '#ef6c72', t('res.expense_title'), 'pie-svg-out')}
            ${renderLegend(breakdown.expenseSlices, '-', t('res.no_expense'), t('res.no_expense_hint'))}
          </div>
        </div>
      </div>
    </section>
  `;
}
