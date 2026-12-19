use std::{sync::atomic::Ordering, time::Duration};
use tokio::{
    sync::{Mutex, Notify},
    time::{sleep_until, Instant},
};
use vv_core::{MatchConfig, ShipId, SIM_DT};

use crate::{
    session::{Match, PeerId},
    Metrics,
};

pub(crate) struct GameSession {
    pub game: Mutex<Option<Match>>,
    pub changed: Notify,
}

impl GameSession {
    pub fn new(game: Option<Match>) -> Self {
        Self {
            game: Mutex::new(game),
            changed: Notify::new(),
        }
    }

    pub fn expire(game: &mut Option<Match>) {
        if game
            .as_ref()
            .and_then(|game| game.terminal.as_ref())
            .is_some_and(|terminal| Instant::now() >= terminal.expires_at)
        {
            *game = None;
        }
    }

    pub async fn join_direct(
        &self,
        allocate_id: impl FnOnce() -> PeerId,
        config: MatchConfig,
        spectator: bool,
    ) -> Result<(PeerId, ShipId, bool), &'static str> {
        let mut slot = self.game.lock().await;
        Self::expire(&mut slot);
        let id = allocate_id();
        let (game, identity) = match &mut *slot {
            Some(game) => (game, Some((config.player_name, config.player_color))),
            empty => (empty.insert(Match::new(id, config)), None),
        };
        let was_empty = game.client_count() == 0;
        let (ship, host) = game.join(id, spectator, identity)?;
        if was_empty {
            self.changed.notify_one();
        }
        Ok((id, ship, host))
    }

    pub async fn leave_direct(&self, id: PeerId) {
        let mut slot = self.game.lock().await;
        if let Some(game) = slot.as_mut() {
            game.leave(id);
            if game.terminal.is_none() && game.client_count() == 0 {
                *slot = None;
                self.changed.notify_one();
            }
        }
    }

    /// Rooms have a dedicated clock task. The direct endpoint instead keeps its clock alive
    /// while idle so the next direct connection can create its own match.
    pub async fn run_clock(&self, metrics: &Metrics, persistent: bool) {
        let mut clock = Clock::new();
        loop {
            let state = {
                let mut slot = self.game.lock().await;
                Self::expire(&mut slot);
                match slot.as_ref() {
                    None if !persistent => return,
                    Some(game) => {
                        if let Some(terminal) = &game.terminal {
                            ClockState::Finished(terminal.expires_at)
                        } else if game.client_count() != 0 && !game.game.world().paused {
                            ClockState::Running(authority(game), game.game.world().years_per_second)
                        } else {
                            ClockState::Idle
                        }
                    }
                    _ => ClockState::Idle,
                }
            };
            let (authority_at_wake, speed) = match state {
                ClockState::Running(authority, speed) => (authority, speed),
                ClockState::Finished(expires) => {
                    tokio::select! {
                        _ = sleep_until(expires) => {}
                        _ = self.changed.notified() => {}
                    }
                    clock = Clock::new();
                    continue;
                }
                ClockState::Idle => {
                    self.changed.notified().await;
                    clock = Clock::new();
                    continue;
                }
            };

            // Slow simulations wake less frequently; fast ones accrue multiple ticks per 60Hz wake.
            let period = Duration::from_secs_f64(SIM_DT / speed.clamp(0.1, 1.0));
            clock.deadline += period;
            if clock.deadline + Duration::from_millis(250) < Instant::now() {
                clock.deadline = Instant::now();
            }
            tokio::select! {
                biased;
                _ = self.changed.notified() => {
                    clock = Clock::new();
                    continue;
                }
                _ = sleep_until(clock.deadline) => {}
            }
            let start = Instant::now();
            let mut slot = self.game.lock().await;
            let Some(game) = slot.as_mut() else {
                clock = Clock::new();
                continue;
            };
            if authority(game) != authority_at_wake || game.client_count() == 0 {
                clock = Clock::new();
                continue;
            }
            let steps = clock.due(start, speed);
            if steps != 0 {
                let actual_steps = game.step(steps);
                let elapsed = start.elapsed();
                drop(slot);
                metrics.ticks.fetch_add(actual_steps, Ordering::Relaxed);
                metrics.tick_ns.fetch_add(elapsed.as_nanos() as u64, Ordering::Relaxed);
                metrics.overruns.fetch_add(u64::from(elapsed > period), Ordering::Relaxed);
            }
        }
    }
}

type Authority = (PeerId, u32, u64);

fn authority(game: &Match) -> Authority {
    (game.id, game.epoch, game.clock_revision)
}

enum ClockState {
    Idle,
    Finished(Instant),
    Running(Authority, f64),
}

struct Clock {
    accrued: f64,
    last: Instant,
    deadline: Instant,
}

impl Clock {
    fn new() -> Self {
        let now = Instant::now();
        Self { accrued: 0.0, last: now, deadline: now }
    }

    fn due(&mut self, now: Instant, speed: f64) -> u32 {
        self.accrued += (now - self.last).as_secs_f64().min(0.25) * speed;
        self.last = now;
        let max_steps = (5.0 * speed).ceil().max(1.0) as u32;
        let due = (((self.accrued + 1e-5) / SIM_DT).floor().max(0.0) as u32).min(max_steps);
        self.accrued -= f64::from(due) * SIM_DT;
        due
    }
}
