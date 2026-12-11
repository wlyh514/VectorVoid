import type { AiPersonality, BlueprintId, DeathReason, FacilityKind, PlanetKind, TechCategory, TechId } from '../protocol.ts';

export type Locale = 'en' | 'zh-CN';

const en = {
  'app.title': 'Vector Void',
  'app.subtitle': 'Orbital extraction',
  'status.running': 'Live',
  'status.paused': 'Paused',
  'status.extracted': 'Extracted',
  'status.defeated': 'Signal lost',
  'status.wall_closing': 'Walls closing',
  'status.wall_grace': 'Walls open',
  'status.civs_alive': '{alive}/{total} civs',

  'kernel.local': 'Local WASM',
  'kernel.remote': 'Multiplayer',
  'kernel.connect_title': 'Session setup',
  'kernel.mode_local': 'Single-player (Local WASM)',
  'kernel.mode_remote': 'Multiplayer (Remote server)',
  'kernel.server_url': 'Server WebSocket URL',
  'kernel.civ_name': 'Civilization name',
  'kernel.civ_color': 'Hull theme',
  'kernel.ai_count': 'AI civilizations',
  'kernel.seed': 'Galaxy seed',
  'kernel.launch': 'Launch match',
  'kernel.cancel': 'Close',
  'kernel.connecting': 'Connecting...',
  'kernel.error': 'Connection failed: {msg}',

  'action.pause': 'Pause',
  'action.resume': 'Resume',
  'action.new_match': 'New match',
  'action.cut_thrust': 'Cut thrust',
  'action.snap_ship': 'Center on ship',
  'action.vectors': 'Acceleration vectors',
  'action.zoom_in': 'Zoom in',
  'action.zoom_out': 'Zoom out',
  'action.galaxy_view': 'Full galaxy view',
  'action.drawer_toggle': 'Command deck',

  'tab.ship': 'Ship',
  'tab.tech': 'Tech',
  'tab.nav': 'Nav',
  'tab.combat': 'Combat',
  'tab.log': 'Log',

  'telemetry.hull': 'Hull',
  'telemetry.speed': 'Speed',
  'telemetry.fuel': 'Fuel',
  'telemetry.biomass': 'Biomass',
  'telemetry.mineral': 'Minerals',
  'telemetry.pop': 'Population',

  'ship.pop_title': 'Active crew',
  'ship.pop_active': '{active} / {total} active ({perSlot}/slot)',
  'ship.biomass_depleted': 'Biomass depleted — crew offline. Orbit a habitable world.',
  'ship.slots_title': 'Facilities ({used}/{total})',
  'ship.slot_empty': 'Empty slot',
  'ship.slot_equipping': 'Equipping {sec}s',
  'ship.slot_on': 'On',
  'ship.slot_off': 'Off',
  'ship.unequip': 'Unequip',
  'ship.inventory_title': 'Module cargo ({count})',
  'ship.inventory_empty': 'No unequipped modules. Build one in the factory or loot debris.',
  'ship.equip_prompt': 'Equip',
  'ship.select_slot_hint': 'Select an empty slot or click Equip to install.',
  'ship.factory_title': 'Factory queue',
  'ship.factory_idle': 'Idle — select a blueprint to fabricate.',
  'ship.factory_build': 'Build',
  'ship.factory_locked': 'Locked',
  'ship.factory_cancel': 'Cancel',

  'tech.title': 'Research ({active}/{max} slots)',
  'tech.rate': 'Output {rate}/s',
  'tech.pulsar_boost': 'Pulsar +{pct}%',
  'tech.completed': 'Completed',
  'tech.researching': 'Researching',
  'tech.select': 'Research',
  'tech.stop': 'Stop',
  'tech.locked': 'Requires: {reqs}',
  'tech.gate_badge': 'Unlocks Warp Gate activation',
  'tech.bp_badge': 'Blueprint: {bp}',

  'nav.title': 'Flight plan',
  'nav.mode_manual': 'Manual thrust',
  'nav.mode_autopilot': 'Autopilot',
  'nav.cruise_speed': 'Cruising speed',
  'nav.fuel_est': 'Route fuel cost',
  'nav.fuel_ok': '{cost} fuel ({eta}s)',
  'nav.fuel_warn': 'Low fuel! Needs {cost} ({eta}s)',
  'nav.hazard_warn': 'Impact hazard on projected path!',
  'nav.route_stops': 'Waypoints & orders ({count})',
  'nav.route_empty': 'Drag from ship for manual thrust, click any star/planet/gate to orbit, or Shift+Click space to plot waypoints.',
  'nav.clear_route': 'Clear route',
  'nav.stop_waypoint': 'Waypoint ({x}, {y})',
  'nav.stop_orbit_star': 'Orbit {name} ({r} km)',
  'nav.stop_orbit_planet': 'Orbit {name} ({r} km)',
  'nav.stop_dock_gate': 'Dock {name}',
  'nav.stop_follow': 'Follow {name}',
  'nav.stop_loot': 'Loot debris',

  'combat.title': 'Tactical & weapons',
  'combat.auto_engage': 'Auto-engage contacts in range',
  'combat.jamming': 'Drone artillery jamming: {pct}%',
  'combat.target_none': 'No locked target',
  'combat.target_locked': 'Target: {name}',
  'combat.clear_target': 'Unlock',
  'combat.weapons_title': 'Weapon systems',
  'combat.no_weapons': 'No active weapon facilities.',
  'combat.ready': 'Ready',
  'combat.deploy_mine': 'Deploy mine',
  'combat.contacts_title': 'Sensor contacts ({count})',
  'combat.no_contacts': 'No ships detected within {range} km sensor range.',
  'combat.lock': 'Lock',
  'combat.follow': 'Pursue',
  'combat.pulsar_tag': 'Pulsar exposed',

  'inspect.orbit_star': 'Orbit star',
  'inspect.orbit_planet': 'Orbit & extract',
  'inspect.dock_gate': 'Dock at gate',
  'inspect.add_stop': '+ Queue stop',
  'inspect.lock_target': 'Attack target',
  'inspect.follow_ship': 'Follow',
  'inspect.loot_debris': 'Loot debris',
  'inspect.star_normal': 'Normal star — refills fuel',
  'inspect.star_pulsar': 'Rare Pulse Star — research boost, no fuel, exposes system',
  'inspect.gate_unknown': 'Status hidden (outside sensor range)',
  'inspect.gate_dormant': 'Dormant — requires Warp Gate Activation tech',
  'inspect.gate_activating': 'Activating ({pct}%)',
  'inspect.gate_active': 'ACTIVE — fly through to extract!',
  'inspect.debris_info': 'Fuel {f} / Bio {b} / Min {m} / Modules {mod}',

  'chart.hint': 'Drag ship: thrust · Drag map: pan · Click object: order · Shift+Click: waypoint · Scroll: zoom',
  'chart.vec_gravity': 'Gravity',
  'chart.vec_thrust': 'Thrust',
  'chart.vec_penalty': 'Drive penalty',
  'chart.vec_net': 'Net accel',
  'chart.sensor_ring': 'Sensor range',

  'log.title': 'Mission log',
  'log.civs_title': 'Civilizations',
  'log.alive': 'Active',
  'log.destroyed': 'Destroyed',
  'log.extracted': 'Extracted',

  'end.victory_title': 'Warp extraction complete',
  'end.victory_detail': '{name} passed through an activated warp gate in {time}.',
  'end.other_win_title': 'Rival civilization extracted',
  'end.other_win_detail': '{name} escaped through a warp gate before you.',
  'end.defeat_title': 'Signal lost',
  'end.defeat_hull': 'Your civilization vessel was destroyed in combat.',
  'end.defeat_star': 'Your vessel was consumed by a stellar core.',
  'end.defeat_wall': 'Your vessel was crushed by the closing Void Wall.',
  'end.play_again': 'Play again',

  'event.tech_completed': 'Research completed: {tech}',
  'event.module_built': 'Fabricated module: {bp}',
  'event.biomass_depleted': 'Biomass depleted! Active crew shut down.',
  'event.gate_activated': 'Warp gate activated: {gate}',
  'event.ship_destroyed': '{ship} destroyed ({reason})',
  'event.ship_extracted': '{ship} extracted via warp gate!',
  'event.loot_salvaged': 'Salvaged module from debris: {bp}',
  'event.under_attack': 'Under fire from {attacker}',
  'event.wall_warning': 'Warning: outside safe zone — taking Void Wall damage!',

  'planet.habitable': 'Habitable (Biomass)',
  'planet.rocky': 'Rocky (Minerals)',
  'planet.ringed': 'Ringed (Slingshot)',

  'personality.warlord': 'Warlord',
  'personality.archivist': 'Archivist',
  'personality.nomad': 'Nomad',
  'personality.sentinel': 'Gate Sentinel',
  'personality.fabricator': 'Fabricator',

  'cat.surveillance': 'Surveillance',
  'cat.efficiency': 'Systems',
  'cat.blueprints': 'Blueprints',
  'cat.extraction': 'Extraction',

  'kind.residential': 'Residential',
  'kind.research': 'Research',
  'kind.artillery': 'Artillery',
  'kind.drones': 'Drones',
  'kind.mine_launcher': 'Mine Launcher',
  'kind.storage': 'Storage',
  'kind.factory': 'Factory',

  'bp.habitat_module': 'Habitat District',
  'bp.bio_arcology': 'Bio-Arcology',
  'bp.research_lab': 'Research Station',
  'bp.quantum_observatory': 'Quantum Observatory',
  'bp.light_artillery': 'Light Artillery',
  'bp.rail_artillery': 'Rail Artillery',
  'bp.defense_drones': 'Defense Drones',
  'bp.swarm_drones': 'Swarm Drones',
  'bp.mine_launcher': 'Mine Launcher',
  'bp.cargo_hold': 'Storage Bay',
  'bp.deep_vault': 'Deep Vault',
  'bp.fabricator': 'Module Factory',
  'bp.heavy_fabricator': 'Heavy Factory',

  'tech.wideband_sensors': 'Wideband Sensors',
  'tech.deep_scan_array': 'Deep Scan Array',
  'tech.quantum_optics': 'Quantum Optics',
  'tech.ion_injectors': 'Ion Injectors',
  'tech.solar_collectors': 'Solar Collectors',
  'tech.closed_loop_bio': 'Closed-Loop Biosphere',
  'tech.core_drills': 'Core Drills',
  'tech.composite_hull': 'Composite Hull',
  'tech.rapid_fab': 'Rapid Fabrication',
  'tech.rail_ballistics': 'Rail Ballistics',
  'tech.swarm_guidance': 'Swarm Guidance',
  'tech.proximity_mines': 'Proximity Mines',
  'tech.ancient_cipher': 'Elder Cipher',
  'tech.warp_gate_activation': 'Warp Gate Activation',
} as const;

export type MessageKey = keyof typeof en;

const zhCN: Record<MessageKey, string> = {
  'app.title': '矢量虚空',
  'app.subtitle': '星际轨道撤离',
  'status.running': '运行中',
  'status.paused': '已暂停',
  'status.extracted': '已撤离',
  'status.defeated': '信号丢失',
  'status.wall_closing': '死墙收缩中',
  'status.wall_grace': '安全准备期',
  'status.civs_alive': '{alive}/{total} 文明存活',

  'kernel.local': '本地 WASM',
  'kernel.remote': '多人联机',
  'kernel.connect_title': '对局配置',
  'kernel.mode_local': '单人模式 (本地 WASM 内核)',
  'kernel.mode_remote': '多人联机 (远程服务器内核)',
  'kernel.server_url': '服务器 WebSocket 地址',
  'kernel.civ_name': '文明名称',
  'kernel.civ_color': '舰体涂装',
  'kernel.ai_count': 'AI 文明数量',
  'kernel.seed': '星系种子',
  'kernel.launch': '启动对局',
  'kernel.cancel': '关闭',
  'kernel.connecting': '连接中...',
  'kernel.error': '连接失败: {msg}',

  'action.pause': '暂停',
  'action.resume': '继续',
  'action.new_match': '新对局',
  'action.cut_thrust': '关闭推进',
  'action.snap_ship': '居中飞船',
  'action.vectors': '加速度矢量',
  'action.zoom_in': '放大',
  'action.zoom_out': '缩小',
  'action.galaxy_view': '星系全景',
  'action.drawer_toggle': '指挥面板',

  'tab.ship': '飞船',
  'tab.tech': '科技',
  'tab.nav': '导航',
  'tab.combat': '战斗',
  'tab.log': '日志',

  'telemetry.hull': '船体',
  'telemetry.speed': '速度',
  'telemetry.fuel': '燃料',
  'telemetry.biomass': '生物质',
  'telemetry.mineral': '矿物',
  'telemetry.pop': '人口',

  'ship.pop_title': '活跃人口比例',
  'ship.pop_active': '{active} / {total} 活跃 ({perSlot}/设施)',
  'ship.biomass_depleted': '生物质耗尽——全员休眠。请环绕宜居行星采集。',
  'ship.slots_title': '设施槽位 ({used}/{total})',
  'ship.slot_empty': '空闲槽位',
  'ship.slot_equipping': '装配中 {sec}s',
  'ship.slot_on': '运行',
  'ship.slot_off': '停用',
  'ship.unequip': '卸下',
  'ship.inventory_title': '模块货舱 ({count})',
  'ship.inventory_empty': '暂无未装配模块，可在工厂制造或打捞残骸。',
  'ship.equip_prompt': '装配',
  'ship.select_slot_hint': '点击“装配”即可安装至空闲槽位。',
  'ship.factory_title': '工厂制造队列',
  'ship.factory_idle': '空闲 — 选择蓝图开始制造。',
  'ship.factory_build': '制造',
  'ship.factory_locked': '未解锁',
  'ship.factory_cancel': '取消',

  'tech.title': '科研项目 ({active}/{max} 并发)',
  'tech.rate': '科研产出 {rate}/s',
  'tech.pulsar_boost': '脉冲星 +{pct}%',
  'tech.completed': '已完成',
  'tech.researching': '研发中',
  'tech.select': '研发',
  'tech.stop': '停止',
  'tech.locked': '前置: {reqs}',
  'tech.gate_badge': '解锁跃迁门激活技术',
  'tech.bp_badge': '蓝图: {bp}',

  'nav.title': '航线规划',
  'nav.mode_manual': '手动推进',
  'nav.mode_autopilot': '自动驾驶',
  'nav.cruise_speed': '巡航速度',
  'nav.fuel_est': '预计航线耗油',
  'nav.fuel_ok': '{cost} 燃料 ({eta}s)',
  'nav.fuel_warn': '燃料不足！需 {cost} ({eta}s)',
  'nav.hazard_warn': '预测轨道存在撞击风险！',
  'nav.route_stops': '航点与指令 ({count})',
  'nav.route_empty': '拖拽飞船设置推力，点击恒星/行星/跃迁门规划轨道，Shift+点击添加航点。',
  'nav.clear_route': '清除航线',
  'nav.stop_waypoint': '航点 ({x}, {y})',
  'nav.stop_orbit_star': '环绕 {name} ({r} km)',
  'nav.stop_orbit_planet': '环绕 {name} ({r} km)',
  'nav.stop_dock_gate': '停靠 {name}',
  'nav.stop_follow': '追踪 {name}',
  'nav.stop_loot': '打捞残骸',

  'combat.title': '战术与武器',
  'combat.auto_engage': '自动攻击射程内目标',
  'combat.jamming': '无人机火炮干扰: {pct}%',
  'combat.target_none': '未锁定目标',
  'combat.target_locked': '锁定目标: {name}',
  'combat.clear_target': '取消锁定',
  'combat.weapons_title': '武器系统',
  'combat.no_weapons': '暂无运行中的武器设施。',
  'combat.ready': '就绪',
  'combat.deploy_mine': '布设水雷',
  'combat.contacts_title': '雷达接触 ({count})',
  'combat.no_contacts': '{range} km 侦测范围内暂无敌舰。',
  'combat.lock': '锁定',
  'combat.follow': '追击',
  'combat.pulsar_tag': '脉冲星暴露',

  'inspect.orbit_star': '环绕恒星',
  'inspect.orbit_planet': '环绕采集',
  'inspect.dock_gate': '停靠跃迁门',
  'inspect.add_stop': '+ 追加航点',
  'inspect.lock_target': '锁定攻击',
  'inspect.follow_ship': '跟随目标',
  'inspect.loot_debris': '前往打捞',
  'inspect.star_normal': '普通恒星 — 靠近补充燃料',
  'inspect.star_pulsar': '稀有脉冲星 — 科研倍增、无燃料、暴露星系内全部目标',
  'inspect.gate_unknown': '状态未知（位于侦测范围外）',
  'inspect.gate_dormant': '休眠 — 需完成“跃迁门激活”科技并停靠激活',
  'inspect.gate_activating': '激活中 ({pct}%)',
  'inspect.gate_active': '已激活 — 穿过即可撤离获胜！',
  'inspect.debris_info': '燃料 {f} / 生物质 {b} / 矿物 {m} / 模块 {mod}',

  'chart.hint': '拖拽飞船: 推力 · 拖拽空白: 平移 · 点击天体: 下令 · Shift+点击: 航点 · 滚轮: 缩放',
  'chart.vec_gravity': '引力',
  'chart.vec_thrust': '推力',
  'chart.vec_penalty': '高速损耗',
  'chart.vec_net': '合加速度',
  'chart.sensor_ring': '侦测范围',

  'log.title': '任务日志',
  'log.civs_title': '星系文明',
  'log.alive': '存活',
  'log.destroyed': '已毁灭',
  'log.extracted': '已撤离',

  'end.victory_title': '跃迁撤离成功',
  'end.victory_detail': '{name} 用时 {time} 穿过跃迁门成功撤离！',
  'end.other_win_title': '敌对文明率先撤离',
  'end.other_win_detail': '{name} 抢先穿过了已激活的跃迁门。',
  'end.defeat_title': '信号丢失',
  'end.defeat_hull': '你的文明母舰在战斗中被摧毁。',
  'end.defeat_star': '飞船坠入恒星核心。',
  'end.defeat_wall': '飞船被收缩的虚空死墙吞噬。',
  'end.play_again': '再来一局',

  'event.tech_completed': '科研完成: {tech}',
  'event.module_built': '模块制造完成: {bp}',
  'event.biomass_depleted': '生物质耗尽！活跃人口已全部休眠。',
  'event.gate_activated': '跃迁门已激活: {gate}',
  'event.ship_destroyed': '{ship} 已被摧毁 ({reason})',
  'event.ship_extracted': '{ship} 已通过跃迁门撤离！',
  'event.loot_salvaged': '从残骸打捞到模块: {bp}',
  'event.under_attack': '遭到 {attacker} 攻击',
  'event.wall_warning': '警告：已越出安全边界，正在承受死墙伤害！',

  'planet.habitable': '宜居行星 (生物质)',
  'planet.rocky': '岩石行星 (矿物)',
  'planet.ringed': '光环巨行星 (引力弹弓)',

  'personality.warlord': '好战者',
  'personality.archivist': '科研狂',
  'personality.nomad': '和平游牧',
  'personality.sentinel': '跃迁门守卫',
  'personality.fabricator': '工业巨擘',

  'cat.surveillance': '侦测',
  'cat.efficiency': '系统增益',
  'cat.blueprints': '模块蓝图',
  'cat.extraction': '撤离科技',

  'kind.residential': '居住区',
  'kind.research': '科研站',
  'kind.artillery': '火炮',
  'kind.drones': '无人机',
  'kind.mine_launcher': '布雷器',
  'kind.storage': '储藏室',
  'kind.factory': '工厂',

  'bp.habitat_module': '居住舱段',
  'bp.bio_arcology': '生态穹顶',
  'bp.research_lab': '科研站',
  'bp.quantum_observatory': '量子观测站',
  'bp.light_artillery': '轻型火炮',
  'bp.rail_artillery': '磁轨重炮',
  'bp.defense_drones': '防御无人机',
  'bp.swarm_drones': '蜂群无人机',
  'bp.mine_launcher': '水雷发射器',
  'bp.cargo_hold': '储藏舱',
  'bp.deep_vault': '深空货库',
  'bp.fabricator': '模块工厂',
  'bp.heavy_fabricator': '重型工厂',

  'tech.wideband_sensors': '宽频传感器',
  'tech.deep_scan_array': '深空扫描阵列',
  'tech.quantum_optics': '量子光学',
  'tech.ion_injectors': '离子喷注器',
  'tech.solar_collectors': '恒星收集器',
  'tech.closed_loop_bio': '闭环生态圈',
  'tech.core_drills': '地核钻机',
  'tech.composite_hull': '复合装甲',
  'tech.rapid_fab': '高速制造',
  'tech.rail_ballistics': '磁轨弹道学',
  'tech.swarm_guidance': '蜂群制导',
  'tech.proximity_mines': '近炸水雷',
  'tech.ancient_cipher': '远古密文',
  'tech.warp_gate_activation': '跃迁门激活协议',
};

const dictionaries: Record<Locale, Record<MessageKey, string>> = {
  en,
  'zh-CN': zhCN,
};

let currentLocale: Locale =
  typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh')
    ? 'zh-CN'
    : 'en';

const listeners = new Set<() => void>();

export function getLocale(): Locale {
  return currentLocale;
}

export function setLocale(locale: Locale): void {
  if (currentLocale === locale) return;
  currentLocale = locale;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = locale;
  }
  for (const fn of listeners) fn();
}

export function onLocaleChange(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function t(key: MessageKey, params?: Record<string, string | number>): string {
  const template = dictionaries[currentLocale][key] ?? en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_, k: string) => {
    const val = params[k];
    return val === undefined ? `{${k}}` : String(val);
  });
}

export function tBlueprint(id: BlueprintId): string {
  return t(`bp.${id}` as MessageKey);
}

export function tTech(id: TechId): string {
  return t(`tech.${id}` as MessageKey);
}

export function tFacilityKind(kind: FacilityKind): string {
  return t(`kind.${kind}` as MessageKey);
}

export function tPlanetKind(kind: PlanetKind): string {
  return t(`planet.${kind}` as MessageKey);
}

export function tPersonality(p: AiPersonality): string {
  return t(`personality.${p}` as MessageKey);
}

export function tTechCategory(c: TechCategory): string {
  return t(`cat.${c}` as MessageKey);
}

export function tDeathReason(reason: DeathReason): string {
  switch (reason) {
    case 'hull_destroyed':
      return t('end.defeat_hull');
    case 'star_impact':
      return t('end.defeat_star');
    case 'death_wall':
      return t('end.defeat_wall');
  }
}
