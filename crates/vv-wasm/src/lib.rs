use std::alloc::{alloc, dealloc, Layout};
use std::cell::RefCell;
use std::slice;
use vv_core::{Command, GameWorld, MatchConfig, Playback, RecordedMatch, ShipId};

const LOCAL_SHIP: ShipId = 0;

enum ViewTarget {
    Player,
    Map(ShipId),
    Civ(ShipId),
}

enum SessionMode {
    Live {
        game: RecordedMatch,
        spectator: bool,
    },
    Replay(Playback),
}

struct Session {
    mode: SessionMode,
    target: ViewTarget,
}

impl Session {
    fn world(&self) -> &GameWorld {
        match &self.mode {
            SessionMode::Live { game, .. } => game.world(),
            SessionMode::Replay(playback) => playback.world(),
        }
    }

    fn local_ship_active(&self) -> bool {
        let ship = &self.world().physics[LOCAL_SHIP as usize];
        ship.alive && !ship.extracted
    }

    fn can_inspect(&self) -> bool {
        !matches!(
            &self.mode,
            SessionMode::Live {
                spectator: false, ..
            }
        ) || !self.local_ship_active()
    }

    fn write_view(&self) -> usize {
        let world = self.world();
        let view = match self.target {
            ViewTarget::Player => world.build_player_view(LOCAL_SHIP),
            ViewTarget::Map(focus) => world.build_map_inspector_view(focus),
            ViewTarget::Civ(ship) => world.build_inspector_view(Some(ship)),
        };
        write_json_out(&view)
    }

    fn write_history(&self) -> usize {
        let world = self.world();
        let history = match self.target {
            ViewTarget::Player => world.build_view_history(Some(LOCAL_SHIP), LOCAL_SHIP),
            ViewTarget::Map(focus) => world.build_view_history(None, focus),
            ViewTarget::Civ(ship) => world.build_view_history(Some(ship), ship),
        };
        write_json_out(&history)
    }
}

// WASM is single-threaded; thread_local RefCell gives safe interior mutability without unsafe statics.
thread_local! {
    static SESSION: RefCell<Option<Session>> = const { RefCell::new(None) };
    static OUT_BUF: RefCell<Vec<u8>> = RefCell::new(Vec::with_capacity(64 * 1024));
}

#[no_mangle]
pub extern "C" fn vv_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let layout = Layout::from_size_align(len, 1).expect("valid layout");
    // SAFETY: layout has non-zero size.
    unsafe { alloc(layout) }
}

#[no_mangle]
pub extern "C" fn vv_dealloc(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    let layout = Layout::from_size_align(len, 1).expect("valid layout");
    // SAFETY: ptr was allocated by vv_alloc with the same len and align=1.
    unsafe { dealloc(ptr, layout) }
}

#[no_mangle]
pub extern "C" fn vv_out_ptr() -> *const u8 {
    OUT_BUF.with(|buf| buf.borrow().as_ptr())
}

#[no_mangle]
pub extern "C" fn vv_out_len() -> usize {
    OUT_BUF.with(|buf| buf.borrow().len())
}

fn write_json_out<T: serde::Serialize>(value: &T) -> usize {
    OUT_BUF.with(|buf| {
        let mut out = buf.borrow_mut();
        out.clear();
        let _ = serde_json::to_writer(&mut *out, value);
        out.len()
    })
}

fn read_input_slice<'a>(ptr: *const u8, len: usize) -> &'a [u8] {
    if ptr.is_null() || len == 0 {
        &[]
    } else {
        // SAFETY: caller provides a valid pointer and length inside WASM linear memory.
        unsafe { slice::from_raw_parts(ptr, len) }
    }
}

#[no_mangle]
pub extern "C" fn vv_static_catalog() -> usize {
    let catalog = GameWorld::static_catalog();
    write_json_out(&catalog)
}

#[no_mangle]
pub extern "C" fn vv_init(cfg_ptr: *const u8, cfg_len: usize, spectator: u32) -> i32 {
    let bytes = read_input_slice(cfg_ptr, cfg_len);
    let config: MatchConfig = if bytes.is_empty() {
        MatchConfig::default()
    } else {
        match serde_json::from_slice(bytes) {
            Ok(c) => c,
            Err(_) => return 0,
        }
    };
    let spectator = spectator != 0;
    let mut game = RecordedMatch::new(config);
    let target = if spectator {
        game.set_ship_controller(LOCAL_SHIP, false);
        ViewTarget::Map(LOCAL_SHIP)
    } else {
        ViewTarget::Player
    };
    SESSION.with(|state| {
        *state.borrow_mut() = Some(Session {
            mode: SessionMode::Live { game, spectator },
            target,
        });
    });
    1
}

#[no_mangle]
pub extern "C" fn vv_step(ticks: u32) {
    SESSION.with(|state| {
        if let Some(session) = state.borrow_mut().as_mut() {
            match &mut session.mode {
                SessionMode::Live { game, .. } => game.step_ticks(ticks),
                SessionMode::Replay(playback) => playback.step_ticks(ticks),
            }
        }
    });
}

#[no_mangle]
pub extern "C" fn vv_apply_command(cmd_ptr: *const u8, cmd_len: usize) -> i32 {
    let bytes = read_input_slice(cmd_ptr, cmd_len);
    let Ok(cmd) = serde_json::from_slice::<Command>(bytes) else {
        return 0;
    };
    SESSION.with(|state| {
        let mut state = state.borrow_mut();
        let Some(session) = state.as_mut() else {
            return 0;
        };
        let can_pilot = matches!(session.target, ViewTarget::Player) && session.local_ship_active();
        let SessionMode::Live { game, spectator } = &mut session.mode else {
            return 0;
        };
        let clock = matches!(
            cmd,
            Command::SetPaused { .. } | Command::SetGameSpeed { .. }
        );
        if !clock && (*spectator || !can_pilot) {
            return 0;
        }
        game.apply_command(LOCAL_SHIP, cmd);
        1
    })
}

#[no_mangle]
pub extern "C" fn vv_get_view() -> usize {
    SESSION.with(|state| state.borrow().as_ref().map_or(0, Session::write_view))
}

/// Select an inspector view and return its snapshot. -1 selects the full map.
#[no_mangle]
pub extern "C" fn vv_inspect(target: i32) -> usize {
    SESSION.with(|state| {
        let mut state = state.borrow_mut();
        let Some(session) = state.as_mut() else {
            return 0;
        };
        if !session.can_inspect() {
            return 0;
        }
        let ship = if target == -1 {
            None
        } else {
            let Ok(ship) = ShipId::try_from(target) else {
                return 0;
            };
            if usize::from(ship) >= session.world().metas.len() {
                return 0;
            }
            Some(ship)
        };
        session.target = match ship {
            None => ViewTarget::Map(LOCAL_SHIP),
            Some(ship) => ViewTarget::Civ(ship),
        };
        session.write_view()
    })
}

/// Select the full-galaxy view anchored to `focus` for ship panels, and return its snapshot.
#[no_mangle]
pub extern "C" fn vv_inspect_map(focus: u16) -> usize {
    SESSION.with(|state| {
        let mut state = state.borrow_mut();
        let Some(session) = state.as_mut() else {
            return 0;
        };
        if !session.can_inspect() || usize::from(focus) >= session.world().metas.len() {
            return 0;
        }
        session.target = ViewTarget::Map(focus);
        session.write_view()
    })
}

/// Serialize the explored fog stamps and movement traces for the current viewpoint.
#[no_mangle]
pub extern "C" fn vv_get_history() -> usize {
    SESSION.with(|state| state.borrow().as_ref().map_or(0, Session::write_history))
}

#[no_mangle]
pub extern "C" fn vv_get_recording() -> usize {
    SESSION.with(|state| {
        let state = state.borrow();
        let Some(Session {
            mode: SessionMode::Live { game, .. },
            ..
        }) = state.as_ref()
        else {
            return 0;
        };
        let Some(bytes) = game.recording_bytes() else {
            return 0;
        };
        let len = bytes.len();
        OUT_BUF.with(|buf| *buf.borrow_mut() = bytes);
        len
    })
}

#[no_mangle]
pub extern "C" fn vv_load_replay(ptr: *const u8, len: usize) -> i32 {
    let Ok(playback) = Playback::from_bytes(read_input_slice(ptr, len)) else {
        return 0;
    };
    SESSION.with(|state| {
        *state.borrow_mut() = Some(Session {
            mode: SessionMode::Replay(playback),
            target: ViewTarget::Map(LOCAL_SHIP),
        });
    });
    1
}

#[no_mangle]
pub extern "C" fn vv_replay_end_tick() -> u64 {
    SESSION.with(|state| match state.borrow().as_ref().map(|session| &session.mode) {
        Some(SessionMode::Replay(playback)) => playback.end_tick(),
        _ => 0,
    })
}

fn with_playback_mut(f: impl FnOnce(&mut Playback)) {
    SESSION.with(|state| {
        if let Some(Session {
            mode: SessionMode::Replay(playback),
            ..
        }) = state.borrow_mut().as_mut()
        {
            f(playback);
        }
    });
}

#[no_mangle]
pub extern "C" fn vv_seek(tick: u64) {
    with_playback_mut(|playback| playback.seek(tick));
}

#[no_mangle]
pub extern "C" fn vv_seek_toward(tick: u64, budget: u32) {
    with_playback_mut(|playback| playback.seek_toward(tick, budget));
}
