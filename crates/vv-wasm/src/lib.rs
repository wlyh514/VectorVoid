use std::alloc::{alloc, dealloc, Layout};
use std::cell::RefCell;
use std::slice;
use vv_core::{Command, GameWorld, MatchConfig};

// WASM is single-threaded; thread_local RefCell gives safe interior mutability without unsafe statics.
thread_local! {
    static WORLD: RefCell<Option<GameWorld>> = const { RefCell::new(None) };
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
pub extern "C" fn vv_init(cfg_ptr: *const u8, cfg_len: usize) -> i32 {
    let bytes = read_input_slice(cfg_ptr, cfg_len);
    let config: MatchConfig = if bytes.is_empty() {
        MatchConfig::default()
    } else {
        match serde_json::from_slice(bytes) {
            Ok(c) => c,
            Err(_) => return 0,
        }
    };
    WORLD.with(|w| {
        *w.borrow_mut() = Some(GameWorld::new(config));
    });
    1
}

#[no_mangle]
pub extern "C" fn vv_step(ticks: u32) {
    WORLD.with(|w| {
        if let Some(world) = w.borrow_mut().as_mut() {
            world.step_ticks(ticks);
        }
    });
}

#[no_mangle]
pub extern "C" fn vv_apply_command(ship_id: u16, cmd_ptr: *const u8, cmd_len: usize) -> i32 {
    let bytes = read_input_slice(cmd_ptr, cmd_len);
    let Ok(cmd) = serde_json::from_slice::<Command>(bytes) else {
        return 0;
    };
    WORLD.with(|w| {
        if let Some(world) = w.borrow_mut().as_mut() {
            world.apply_command(ship_id, cmd);
            1
        } else {
            0
        }
    })
}

#[no_mangle]
pub extern "C" fn vv_get_view(ship_id: u16) -> usize {
    WORLD.with(|w| {
        let borrow = w.borrow();
        let Some(world) = borrow.as_ref() else {
            return 0;
        };
        let view = world.build_player_view(ship_id);
        write_json_out(&view)
    })
}
