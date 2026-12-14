use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
    routing::get,
    Router,
};
use futures_util::{SinkExt, StreamExt};
use prost::Message as _;
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::{Mutex, Notify},
    time::{interval, timeout, MissedTickBehavior},
};
use vv_core::{Command, GameWorld, MatchConfig, ShipId};
use vv_server::{
    wire::{client_frame, server_frame, ClientFrame, ServerFrame, Welcome},
    StreamState,
};

struct Session {
    world: GameWorld,
    epoch: u32,
    occupied: Vec<bool>,
    ticks: u64,
    tick_ns: u64,
    tick_overruns: u64,
    views: u64,
    view_ns: u64,
}

struct Server {
    session: Mutex<Session>,
    speed_notify: Notify,
    started: Instant,
    frames: AtomicU64,
    bytes: AtomicU64,
    resyncs: AtomicU64,
}

type Shared = Arc<Server>;

async fn metrics(State(state): State<Shared>) -> axum::Json<serde_json::Value> {
    let session = state.session.lock().await;
    let clients = session
        .occupied
        .iter()
        .filter(|&&occupied| occupied)
        .count();
    let (ticks, tick_ns, overruns) = (session.ticks, session.tick_ns, session.tick_overruns);
    let (views, view_ns) = (session.views, session.view_ns);
    drop(session);
    axum::Json(serde_json::json!({
        "uptime_seconds": state.started.elapsed().as_secs_f64(),
        "clients": clients,
        "simulation_steps_total": ticks,
        "simulation_step_ns_total": tick_ns,
        "simulation_overruns_total": overruns,
        "views_total": views,
        "view_build_ns_total": view_ns,
        "state_frames_total": state.frames.load(Ordering::Relaxed),
        "state_payload_bytes_total": state.bytes.load(Ordering::Relaxed),
        "resync_requests_total": state.resyncs.load(Ordering::Relaxed),
    }))
}

impl Session {
    fn claim(&mut self) -> Option<ShipId> {
        let index = self.occupied.iter().position(|&taken| !taken)?;
        self.occupied[index] = true;
        let meta = &mut self.world.metas[index];
        meta.is_human = true;
        meta.personality = None;
        Some(meta.id)
    }

    fn reset(&mut self, mut config: MatchConfig) {
        // A reset must not invalidate a live viewer ID or return it to the AI.
        if let Some(last) = self.occupied.iter().rposition(|&taken| taken) {
            config.ai_count = config.ai_count.max(last);
        }
        let mut next = GameWorld::new(config);
        self.occupied.resize(next.metas.len(), false);
        for (i, meta) in next.metas.iter_mut().enumerate() {
            if self.occupied[i] {
                meta.is_human = true;
                meta.personality = None;
                if i != 0 {
                    meta.name.clone_from(&self.world.metas[i].name);
                    meta.color.clone_from(&self.world.metas[i].color);
                }
            }
        }
        self.world = next;
        self.epoch = self.epoch.wrapping_add(1);
    }
}

#[tokio::main]
async fn main() {
    let world = GameWorld::new(MatchConfig::default());
    let state = Arc::new(Server {
        speed_notify: Notify::new(),
        started: Instant::now(),
        frames: AtomicU64::new(0),
        bytes: AtomicU64::new(0),
        resyncs: AtomicU64::new(0),
        session: Mutex::new(Session {
            occupied: vec![false; world.metas.len()],
            world,
            epoch: 1,
            ticks: 0,
            tick_ns: 0,
            tick_overruns: 0,
            views: 0,
            view_ns: 0,
        }),
    });
    let sim_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut accum = 0.0_f64;
        let mut last = Instant::now();
        let mut next_deadline = last;
        loop {
            let (yps, paused) = {
                let session = sim_state.session.lock().await;
                (session.world.years_per_second, session.world.paused)
            };
            if paused {
                sim_state.speed_notify.notified().await;
                last = Instant::now();
                next_deadline = last;
                accum = 0.0;
                continue;
            }
            // Game speed directly paces the tick clock: slower speeds stretch the
            // wakeup interval (SIM_DT / yps) to reduce CPU load, while speeds > 1x
            // wake at 60Hz and step the accumulated ticks per budget.
            let wake_period = Duration::from_secs_f64(vv_core::SIM_DT / yps.clamp(0.1, 1.0));
            let now_before = Instant::now();
            next_deadline += wake_period;
            if next_deadline + Duration::from_millis(250) < now_before {
                next_deadline = now_before;
            }
            tokio::select! {
                _ = tokio::time::sleep_until(tokio::time::Instant::from_std(next_deadline)) => {}
                _ = sim_state.speed_notify.notified() => {
                    last = Instant::now();
                    next_deadline = last;
                    accum = 0.0;
                    continue;
                }
            }
            let now = Instant::now();
            let elapsed_wall = (now - last).as_secs_f64().min(0.25);
            last = now;
            let start = Instant::now();
            let mut session = sim_state.session.lock().await;
            if session.world.paused {
                accum = 0.0;
                continue;
            }
            let speed = session.world.years_per_second;
            accum += elapsed_wall * speed;
            let max_steps = (5.0 * speed).ceil().max(1.0) as u32;
            let steps = (((accum + 1e-5) / vv_core::SIM_DT).floor().max(0.0) as u32).min(max_steps);
            if steps > 0 {
                accum -= f64::from(steps) * vv_core::SIM_DT;
                session.world.step_ticks(steps);
                let elapsed = start.elapsed();
                session.ticks += u64::from(steps);
                session.tick_ns += elapsed.as_nanos() as u64;
                session.tick_overruns += u64::from(elapsed > wake_period);
            }
        }
    });
    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/metrics", get(metrics))
        .route("/ws", get(ws_handler))
        .with_state(state);
    let port = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("Vector Void authoritative server listening on ws://{addr}/ws");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

const PROTOCOL: &str = "vv.protobuf.v2";

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.protocols([PROTOCOL]).on_upgrade(move |socket| async move {
        if socket.protocol().is_some() {
            handle_socket(socket, state).await;
        }
    })
}

async fn handle_socket(mut socket: WebSocket, state: Shared) {
    let assigned = state.session.lock().await.claim();
    let body = match assigned {
        Some(id) => server_frame::Body::Welcome(Welcome {
            ship_id: id.into(),
            catalog: Some(GameWorld::static_catalog().into()),
        }),
        None => server_frame::Body::Error("Match full".into()),
    };
    let bytes = ServerFrame { body: Some(body) }.encode_to_vec();
    let sent = timeout(
        Duration::from_secs(5),
        socket.send(Message::Binary(bytes.into())),
    )
    .await;
    let Some(id) = assigned else { return };
    if matches!(sent, Ok(Ok(()))) {
        serve_player(socket, &state, id).await;
    }
    state.session.lock().await.occupied[id as usize] = false;
}

async fn serve_player(socket: WebSocket, state: &Shared, id: ShipId) {
    let (mut sender, mut receiver) = socket.split();
    let resync = AtomicBool::new(false);
    let outgoing = async {
        let mut stream = StreamState::default();
        let mut timer = interval(Duration::from_millis(50));
        let mut sampler = vv_server::sampling::ViewSampler::default();
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            let force = resync.swap(false, Ordering::Relaxed);
            let (epoch, view) = {
                let mut session = state.session.lock().await;
                let start = Instant::now();
                let view = sampler.sample(&session.world, session.epoch, id);
                session.view_ns += start.elapsed().as_nanos() as u64;
                session.views += 1;
                (session.epoch, view)
            };
            let bytes = stream.encode(epoch, view.into(), force);
            let size = bytes.len() as u64;
            // Sample again only after flushing. Never enqueue a chain of stale deltas.
            let send = sender.send(Message::Binary(bytes.into()));
            if !matches!(timeout(Duration::from_secs(5), send).await, Ok(Ok(()))) {
                break;
            }
            state.frames.fetch_add(1, Ordering::Relaxed);
            state.bytes.fetch_add(size, Ordering::Relaxed);
        }
    };
    let incoming = async {
        use client_frame::Body;
        while let Some(Ok(message)) = receiver.next().await {
            let bytes = match message {
                Message::Binary(bytes) => bytes,
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => break,
            };
            let Ok(ClientFrame { body: Some(body) }) = ClientFrame::decode(bytes) else {
                break;
            };
            match body {
                Body::Join(join) => {
                    let mut session = state.session.lock().await;
                    let meta = &mut session.world.metas[id as usize];
                    meta.name = join.name;
                    meta.color = join.color;
                }
                Body::ResetMatch(config) => {
                    if id != 0 {
                        continue;
                    }
                    let Ok(config) = config.try_into() else { break };
                    state.session.lock().await.reset(config);
                    state.speed_notify.notify_one();
                }
                Body::Command(command) => {
                    let Ok(command) = command.try_into() else {
                        break;
                    };
                    let paces_clock = matches!(
                        command,
                        Command::SetPaused { .. } | Command::SetGameSpeed { .. }
                    );
                    if id != 0 && paces_clock {
                        continue;
                    }
                    state.session.lock().await.world.apply_command(id, command);
                    if paces_clock {
                        state.speed_notify.notify_one();
                    }
                }
                Body::Resync(_) => {
                    state.resyncs.fetch_add(1, Ordering::Relaxed);
                    resync.store(true, Ordering::Relaxed);
                }
            }
        }
    };
    tokio::select! { _ = outgoing => {}, _ = incoming => {} }
}
