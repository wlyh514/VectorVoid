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

mod session;

use session::Match;
use vv_core::{GameWorld, MatchConfig, ShipId};
use vv_server::{
    wire::{client_frame, server_frame, ClientFrame, ServerFrame, Welcome},
    StreamState,
};

#[derive(Default)]
struct Session {
    game: Option<Match>,
    next_peer: u64,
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
    let clients = session.game.as_ref().map_or(0, Match::client_count);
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
    fn expire(&mut self) {
        if self.game.as_ref().and_then(|game| game.terminal.as_ref())
            .is_some_and(|terminal| tokio::time::Instant::now() >= terminal.expires_at)
        {
            self.game = None;
        }
    }

    fn join(
        &mut self,
        config: MatchConfig,
        spectator: bool,
    ) -> Result<(u64, ShipId, bool, bool), &'static str> {
        self.expire();
        let id = self.next_peer;
        let (game, identity) = match &mut self.game {
            Some(game) => (game, Some((config.player_name, config.player_color))),
            empty => (empty.insert(Match::new(id, config)), None),
        };
        let (ship, host) = game.join(id, spectator, identity)?;
        self.next_peer += 1;
        Ok((id, ship, host, game.id == id))
    }

    fn leave(&mut self, id: u64) {
        if let Some(game) = &mut self.game {
            game.leave(id);
            if game.terminal.is_none() && game.client_count() == 0 {
                self.game = None;
            }
        }
    }
}

#[tokio::main]
async fn main() {
    let session = Mutex::new(Session::default());
    let state = Arc::new(Server {
        speed_notify: Notify::new(),
        started: Instant::now(),
        frames: AtomicU64::new(0),
        bytes: AtomicU64::new(0),
        resyncs: AtomicU64::new(0),
        session,
    });
    let sim_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut accum = 0.0_f64;
        let mut last = Instant::now();
        let mut next_deadline = last;
        loop {
            let clock = {
                let mut session = sim_state.session.lock().await;
                session.expire();
                session.game.as_ref().map(|game| {
                    let world = game.game.world();
                    (game.id, game.epoch, world.years_per_second, world.paused, game.terminal.as_ref().map(|terminal| terminal.expires_at))
                })
            };
            let (id, epoch, yps) = match clock {
                Some((id, epoch, yps, false, None)) => (id, epoch, yps),
                sleeping => {
                    if let Some((_, _, _, _, Some(expires))) = sleeping {
                        tokio::select! {
                            _ = tokio::time::sleep_until(expires) => {}
                            _ = sim_state.speed_notify.notified() => {}
                        }
                    } else {
                        sim_state.speed_notify.notified().await;
                    }
                    last = Instant::now();
                    next_deadline = last;
                    accum = 0.0;
                    continue;
                }
            };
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
            let Some(game) = &mut session.game else { continue };
            if (game.id, game.epoch) != (id, epoch) || game.game.world().paused {
                accum = 0.0;
                continue;
            }
            let speed = game.game.world().years_per_second;
            accum += elapsed_wall * speed;
            let max_steps = (5.0 * speed).ceil().max(1.0) as u32;
            let steps = (((accum + 1e-5) / vv_core::SIM_DT).floor().max(0.0) as u32).min(max_steps);
            if steps > 0 {
                accum -= f64::from(steps) * vv_core::SIM_DT;
                let actual_steps = game.step(steps);
                let elapsed = start.elapsed();
                session.ticks += actual_steps;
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

const PROTOCOL: &str = "vv.protobuf.v3";
const SOCKET_TIMEOUT: Duration = Duration::from_secs(5);

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.protocols([PROTOCOL]).max_message_size(64 * 1024).on_upgrade(move |socket| async move {
        if socket.protocol().is_some() {
            handle_socket(socket, state).await;
        }
    })
}

async fn handle_socket(mut socket: WebSocket, state: Shared) {
    let Ok(Some(config)) = timeout(SOCKET_TIMEOUT, async {
        while let Some(Ok(message)) = socket.recv().await {
            match message {
                Message::Binary(bytes) => {
                    let Ok(ClientFrame { body: Some(client_frame::Body::Join(join)) }) = ClientFrame::decode(bytes) else { break };
                    return Some(join);
                }
                Message::Ping(_) | Message::Pong(_) => continue,
                _ => break,
            }
        }
        None
    }).await else { return };
    let assigned = match config.config.and_then(|config| config.try_into().ok()) {
        Some(settings) => state.session.lock().await.join(settings, config.spectator),
        None => Err("Invalid match configuration"),
    };
    let body = match assigned {
        Ok((_, ship, host, starting)) => {
            if starting {
                state.speed_notify.notify_one();
            }
            server_frame::Body::Welcome(Welcome {
                ship_id: ship.into(),
                catalog: Some(GameWorld::static_catalog().into()),
                host,
            })
        }
        Err(error) => server_frame::Body::Error(error.into()),
    };
    let bytes = ServerFrame { body: Some(body) }.encode_to_vec();
    let sent = timeout(SOCKET_TIMEOUT, socket.send(Message::Binary(bytes.into()))).await;
    let Ok((id, _, _, _)) = assigned else { return };
    if matches!(sent, Ok(Ok(()))) {
        serve_peer(socket, &state, id).await;
    }
    state.session.lock().await.leave(id);
}

async fn serve_peer(socket: WebSocket, state: &Shared, id: u64) {
    let (mut sender, mut receiver) = socket.split();
    let resync = AtomicBool::new(false);
    let outgoing = async {
        let mut stream = StreamState::default();
        let mut timer = interval(Duration::from_millis(50));
        let mut sampler = vv_server::sampling::ViewSampler::default();
        let mut sent_recording = false;
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            let force = resync.swap(false, Ordering::Relaxed);
            let sample = {
                let mut session = state.session.lock().await;
                let start = Instant::now();
                let sample = session.game.as_ref().and_then(|game| {
                    game.sample(id, &mut sampler, &stream, !sent_recording || force, force)
                });
                session.view_ns += start.elapsed().as_nanos() as u64;
                session.views += u64::from(sample.is_some());
                sample
            };
            let Some((epoch, view, viewer, recording, history)) = sample else {
                let _ = timeout(SOCKET_TIMEOUT, sender.send(Message::Close(None))).await;
                break;
            };
            sent_recording |= !recording.is_empty();
            let bytes = stream.encode(
                epoch,
                view.into(),
                viewer,
                recording,
                history.map(Into::into),
                force,
            );
            let size = bytes.len() as u64;
            // Sample again only after flushing. Never enqueue a chain of stale deltas.
            let send = sender.send(Message::Binary(bytes.into()));
            if !matches!(timeout(SOCKET_TIMEOUT, send).await, Ok(Ok(()))) {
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
                Body::Join(_) => {} // A connection cannot change roles after admission.
                Body::ResetMatch(config) => {
                    let Ok(config) = config.try_into() else { break };
                    if state.session.lock().await.game.as_mut().is_some_and(|game| game.reset(id, config)) {
                        state.speed_notify.notify_one();
                    }
                }
                Body::Command(command) => {
                    let Ok(command) = command.try_into() else { break };
                    if state.session.lock().await.game.as_mut().is_some_and(|game| game.command(id, command)) {
                        state.speed_notify.notify_one();
                    }
                }
                Body::Inspect(target) => {
                    if let Some(game) = &mut state.session.lock().await.game {
                        game.inspect(id, target);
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
