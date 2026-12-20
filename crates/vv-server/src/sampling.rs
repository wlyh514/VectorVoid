use vv_core::{GameWorld, NavMode, PlayerView, RoutePreview, RouteStop, ShipId, Vec2};

/// One cache per viewer. Only the trajectory is sampled at 5 Hz; visibility,
/// commands, and all other authoritative fields still update every frame.
#[derive(Default)]
pub struct ViewSampler(Option<Prediction>);

struct Prediction {
    epoch: u32,
    id: ShipId,
    tick: u64,
    mode: NavMode,
    manual_thrust: Option<Vec2>,
    cruise_speed: f64,
    route: Vec<RouteStop>,
    tech: u32,
    blackhole_count: usize,
    preview: RoutePreview,
}

impl ViewSampler {
    pub fn sample(&mut self, world: &GameWorld, epoch: u32, id: ShipId) -> PlayerView {
        let i = id as usize;
        let nav = &world.navs[i];
        let manual_thrust = (nav.mode == NavMode::Manual).then_some(world.physics[i].thrust);
        let tech = world.techs[i].completed_mask;
        let bh_count = world.blackholes.len();
        if let Some(cached) = &self.0 {
            if cached.epoch == epoch
                && cached.id == id
                && world.tick.wrapping_sub(cached.tick) < 12
                && cached.mode == nav.mode
                && cached.manual_thrust == manual_thrust
                && cached.cruise_speed == nav.cruise_speed
                && cached.route == nav.route
                && cached.tech == tech
                && cached.blackhole_count == bh_count
                && bh_count == 0
            {
                return world.build_player_view_with_preview(id, Some(&cached.preview));
            }
        }
        let view = world.build_player_view(id);
        self.0 = Some(Prediction {
            epoch,
            id,
            tick: world.tick,
            mode: nav.mode,
            manual_thrust,
            cruise_speed: nav.cruise_speed,
            route: nav.route.clone(),
            tech,
            blackhole_count: bh_count,
            preview: view.route_preview.clone(),
        });
        view
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use vv_core::{Command, MatchConfig};

    #[test]
    fn preview_reuses_only_current_viewer_and_navigation() {
        let mut world = GameWorld::new(MatchConfig::default());
        let mut sampler = ViewSampler::default();
        world.apply_command(0, Command::CutThrust);
        let first = sampler.sample(&world, 1, 0);
        world.step_ticks(3);
        let next = sampler.sample(&world, 1, 0);
        assert_eq!(first.route_preview.points, next.route_preview.points);
        assert_ne!(first.self_ship.pos, next.self_ship.pos);
        world.apply_command(0, Command::SetManualThrust { x: 1.0, y: 0.0 });
        for (epoch, viewer, ticks) in [(1, 0, 0), (1, 0, 12), (2, 0, 3), (2, 1, 0)] {
            world.step_ticks(ticks);
            let sampled = sampler.sample(&world, epoch, viewer);
            assert_eq!(
                sampled.route_preview.points,
                world.build_player_view(viewer).route_preview.points
            );
        }
    }
}
