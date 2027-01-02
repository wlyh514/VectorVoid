use crate::catalog::{ResourceKind, ResourcePool, TechId, ALL_RESOURCES};
use crate::math::Vec2;
use crate::ship::{ModuleItem, ShipEconomy, ShipId, ShipTech};
use serde::{Deserialize, Serialize};

pub const TORPEDO_TRIGGER_RADIUS: f64 = 78.0;
pub const TORPEDO_BLAST_RADIUS: f64 = 118.0;
pub const TORPEDO_DAMAGE: f64 = 68.0;
pub const TORPEDO_LIFETIME: f64 = 140.0;

pub const DEBRIS_LOOT_RADIUS: f64 = 145.0;
pub const DEBRIS_RESOURCE_SIPHON_RATE: f64 = 20.0; // units/yr when actively scavenging a resource entry
pub const DEBRIS_MODULE_SALVAGE_TIME: f64 = 3.2;
pub const DEBRIS_TECH_SALVAGE_BASE_TIME: f64 = 2.8;
pub const DEBRIS_TECH_SALVAGE_TIER_STEP: f64 = 0.6;
pub const DEBRIS_GATE_KEY_SALVAGE_TIME: f64 = 5.0;

pub const MINI_BLACKHOLE_RADIUS: f64 = 28.0;
/// 1.3× average star gravitational parameter (~1_260_000).
pub const MINI_BLACKHOLE_MU: f64 = 1_638_000.0;
/// Mini blackholes live for 4 game years (4.0 simulation seconds).
pub const MINI_BLACKHOLE_LIFETIME: f64 = 4.0;

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct MiniBlackhole {
    pub id: u32,
    pub owner: ShipId,
    pub pos: Vec2,
    pub radius: f64,
    pub mu: f64,
    pub remaining: f64,
    pub max_lifetime: f64,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct Torpedo {
    pub id: u32,
    pub owner: ShipId,
    pub pos: Vec2,
    pub vel: Vec2,
    pub lifetime: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProjectileKind {
    Artillery,
    DroneBeam,
    TorpedoBlast,
    TeleportBlink,
}

/// Visual + short-lived combat tracer / explosion effect synced to clients within sensor range.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct CombatTracer {
    pub id: u32,
    pub kind: ProjectileKind,
    pub attacker: ShipId,
    pub from: Vec2,
    pub to: Vec2,
    pub hit: bool,
    pub ttl: f64,
    pub max_ttl: f64,
}

/// A salvageable payload inside a debris field (resource reserve, module, or technology databank).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum SalvageItemKind {
    Resource { resource: ResourceKind },
    Module { module: ModuleItem },
    Tech { tech: TechId },
}

impl SalvageItemKind {
    #[inline]
    pub fn salvage_time(&self, resources: &ResourcePool) -> f64 {
        match *self {
            Self::Resource { resource } => {
                (resources.get(resource) / DEBRIS_RESOURCE_SIPHON_RATE).max(0.1)
            }
            Self::Module { .. } => DEBRIS_MODULE_SALVAGE_TIME,
            Self::Tech { tech } => {
                if tech == TechId::WarpGateActivation {
                    DEBRIS_GATE_KEY_SALVAGE_TIME
                } else {
                    DEBRIS_TECH_SALVAGE_BASE_TIME
                        + f64::from(tech.spec().tier) * DEBRIS_TECH_SALVAGE_TIER_STEP
                }
            }
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct SalvageItem {
    /// Stable ID within this debris field, preserved across reorders and partial looting.
    pub salvage_id: u32,
    pub item: SalvageItemKind,
}

/// Floating powerless debris left behind when a ship is destroyed (hp <= 0).
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DebrisField {
    pub id: u32,
    pub original_ship_name: String,
    pub color: String,
    pub pos: Vec2,
    pub vel: Vec2,
    pub resources: ResourcePool,
    #[serde(default)]
    pub initial_resources: ResourcePool,
    pub items: Vec<SalvageItem>,
    /// Per-civilization custom scavenging priority order (list of `salvage_id`s).
    #[serde(default)]
    pub salvage_orders: Vec<(ShipId, Vec<u32>)>,
    #[serde(default)]
    pub active_looter: Option<ShipId>,
    #[serde(default)]
    pub active_salvage_id: Option<u32>,
    pub salvage_progress: f64,
}

impl DebrisField {
    /// Append resource entries (fuel, biomass, mineral) with >= 0.25 units to `items`.
    pub fn push_resource_items(
        items: &mut Vec<SalvageItem>,
        next_salvage_id: &mut u32,
        resources: &ResourcePool,
    ) {
        for resource in ALL_RESOURCES {
            if resources.get(resource) >= 0.25 {
                items.push(SalvageItem {
                    salvage_id: *next_salvage_id,
                    item: SalvageItemKind::Resource { resource },
                });
                *next_salvage_id += 1;
            }
        }
    }

    pub fn is_empty(&self) -> bool {
        self.resources.fuel < 0.25
            && self.resources.biomass < 0.25
            && self.resources.mineral < 0.25
            && self.items.is_empty()
    }

    pub fn module_count(&self) -> usize {
        self.items
            .iter()
            .filter(|entry| matches!(entry.item, SalvageItemKind::Module { .. }))
            .count()
    }

    /// Resolve this debris's visible items in `ship_id`'s scavenging order.
    /// Already-unlocked technologies for `ship_id` are hidden from this viewer's list.
    pub fn ordered_items_for(&self, ship_id: ShipId, tech: &ShipTech) -> Vec<SalvageItem> {
        let is_visible_item = |entry: &SalvageItem| match entry.item {
            SalvageItemKind::Tech { tech: tid } => !tech.has(tid),
            SalvageItemKind::Resource { resource } => self.resources.get(resource) >= 0.25,
            SalvageItemKind::Module { .. } => true,
        };

        if let Some((_, custom)) = self.salvage_orders.iter().find(|(sid, _)| *sid == ship_id) {
            let mut ordered = Vec::with_capacity(self.items.len());
            for &sid in custom {
                if let Some(&entry) = self
                    .items
                    .iter()
                    .find(|e| e.salvage_id == sid && is_visible_item(e))
                {
                    if !ordered.iter().any(|e: &SalvageItem| e.salvage_id == sid) {
                        ordered.push(entry);
                    }
                }
            }
            for &entry in &self.items {
                if is_visible_item(&entry)
                    && !ordered
                        .iter()
                        .any(|e: &SalvageItem| e.salvage_id == entry.salvage_id)
                {
                    ordered.push(entry);
                }
            }
            return ordered;
        }

        let mut ordered: Vec<SalvageItem> = self
            .items
            .iter()
            .copied()
            .filter(is_visible_item)
            .collect();
        ordered.sort_by_key(|entry| match entry.item {
            SalvageItemKind::Tech { tech: tid } if tid == TechId::WarpGateActivation => 0u8,
            SalvageItemKind::Tech { .. } => 1u8,
            SalvageItemKind::Module { .. } => 2u8,
            SalvageItemKind::Resource { .. } => 3u8,
        });
        ordered
    }

    /// First item in `ship_id`'s scavenging order that can actually be salvaged right now
    /// (skips unlocked techs and resources for which the ship's storage is already full).
    pub fn next_salvageable_for(
        &self,
        ship_id: ShipId,
        tech: &ShipTech,
        econ: &ShipEconomy,
    ) -> Option<SalvageItem> {
        let can_take = |entry: &SalvageItem| match entry.item {
            SalvageItemKind::Tech { tech: tid } => !tech.has(tid),
            SalvageItemKind::Resource { resource } => {
                self.resources.get(resource) >= 0.25
                    && (econ.caps.get(resource) - econ.resources.get(resource)) > 0.05
            }
            SalvageItemKind::Module { .. } => true,
        };

        if let Some((_, custom)) = self.salvage_orders.iter().find(|(sid, _)| *sid == ship_id) {
            for &sid in custom {
                if let Some(&entry) = self
                    .items
                    .iter()
                    .find(|e| e.salvage_id == sid && can_take(e))
                {
                    return Some(entry);
                }
            }
            for &entry in &self.items {
                if !custom.contains(&entry.salvage_id) && can_take(&entry) {
                    return Some(entry);
                }
            }
            return None;
        }

        let mut best: Option<(u8, SalvageItem)> = None;
        for &entry in &self.items {
            if !can_take(&entry) {
                continue;
            }
            let rank = match entry.item {
                SalvageItemKind::Tech { tech: tid } if tid == TechId::WarpGateActivation => 0u8,
                SalvageItemKind::Tech { .. } => 1u8,
                SalvageItemKind::Module { .. } => 2u8,
                SalvageItemKind::Resource { .. } => 3u8,
            };
            if best.is_none_or(|(b, _)| rank < b) {
                best = Some((rank, entry));
            }
        }
        best.map(|(_, entry)| entry)
    }

    /// Set a player-specific scavenging order, deduplicating and preserving any remaining
    /// (including currently hidden) items so nothing is lost.
    pub fn set_order_for(&mut self, ship_id: ShipId, requested: &[u32]) {
        let mut sanitized = Vec::with_capacity(self.items.len());
        for &sid in requested {
            if self.items.iter().any(|e| e.salvage_id == sid) && !sanitized.contains(&sid) {
                sanitized.push(sid);
            }
        }
        for entry in &self.items {
            if !sanitized.contains(&entry.salvage_id) {
                sanitized.push(entry.salvage_id);
            }
        }
        if let Some((_, existing)) = self
            .salvage_orders
            .iter_mut()
            .find(|(sid, _)| *sid == ship_id)
        {
            *existing = sanitized;
        } else {
            self.salvage_orders.push((ship_id, sanitized));
        }
    }

    /// Remove a salvaged item and prune its ID from all per-ship orders.
    pub fn remove_item(&mut self, salvage_id: u32) -> Option<SalvageItem> {
        let pos = self.items.iter().position(|e| e.salvage_id == salvage_id)?;
        let item = self.items.remove(pos);
        for (_, order) in &mut self.salvage_orders {
            order.retain(|&id| id != salvage_id);
        }
        Some(item)
    }
}
