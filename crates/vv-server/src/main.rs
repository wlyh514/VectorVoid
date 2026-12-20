use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        Query, State,
    },
    response::IntoResponse,
    routing::get,
    Router,
};
use futures_util::{SinkExt, StreamExt};
use prost::Message as _;
use serde::Deserialize;
use std::{
    net::SocketAddr,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::{
    sync::Mutex,
    time::{interval, timeout, MissedTickBehavior},
};

mod game_session;
mod lobby;
mod session;

use game_session::GameSession;
use lobby::{Lobby, Membership, RoomId};
use session::{Match, PeerId};
use vv_core::{GameWorld, MatchConfig, ShipId};
use vv_server::{
    wire::{client_frame, server_frame, ClientFrame, ServerFrame, Welcome},
    StreamState,
};

#[derive(Default)]
struct Metrics {
    ticks: AtomicU64,
    tick_ns: AtomicU64,
    overruns: AtomicU64,
    views: AtomicU64,
    view_ns: AtomicU64,
    frames: AtomicU64,
    bytes: AtomicU64,
    resyncs: AtomicU64,
}

struct Server {
    direct: Arc<GameSession>,
    lobby: Mutex<Lobby>,
    next_id: AtomicU64,
    started: Instant,
    metrics: Metrics,
}

impl Server {
    fn allocate_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }
}

type Shared = Arc<Server>;

struct Admission {
    id: PeerId,
    room: Option<RoomId>,
    game: Arc<GameSession>,
    ship: ShipId,
    host: bool,
}

async fn metrics(State(state): State<Shared>) -> axum::Json<serde_json::Value> {
    let direct = state.direct.game.lock().await.as_ref().map_or(0, Match::client_count);
    let clients = direct + state.lobby.lock().await.client_count();
    let metrics = &state.metrics;
    axum::Json(serde_json::json!({
        "uptime_seconds": state.started.elapsed().as_secs_f64(),
        "clients": clients,
        "simulation_steps_total": metrics.ticks.load(Ordering::Relaxed),
        "simulation_step_ns_total": metrics.tick_ns.load(Ordering::Relaxed),
        "simulation_overruns_total": metrics.overruns.load(Ordering::Relaxed),
        "views_total": metrics.views.load(Ordering::Relaxed),
        "view_build_ns_total": metrics.view_ns.load(Ordering::Relaxed),
        "state_frames_total": metrics.frames.load(Ordering::Relaxed),
        "state_payload_bytes_total": metrics.bytes.load(Ordering::Relaxed),
        "resync_requests_total": metrics.resyncs.load(Ordering::Relaxed),
    }))
}

#[tokio::main]
async fn main() {
    let state = Arc::new(Server {
        direct: Arc::new(GameSession::new(None)),
        lobby: Mutex::new(Lobby::default()),
        next_id: AtomicU64::new(0),
        started: Instant::now(),
        metrics: Metrics::default(),
    });
    let sim_state = Arc::clone(&state);
    tokio::spawn(async move {
        sim_state.direct.run_clock(&sim_state.metrics, true).await;
    });
    let lobby_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut timer = interval(Duration::from_secs(1));
        timer.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            timer.tick().await;
            lobby_state.lobby.lock().await.expire_reservations().await;
        }
    });
    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/metrics", get(metrics))
        .route("/lobby", get(lobby::handler))
        .route("/ws", get(ws_handler))
        .with_state(state);
    let port = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("Vector Void authoritative server listening on ws://{addr}/ws and /lobby");
    let listener = tokio::net::TcpListener::bind(addr).await.unwrap();
    axum::serve(listener, app).await.unwrap();
}

const PROTOCOL: &str = "vv.protobuf.v3";
const SOCKET_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Deserialize)]
struct GameQuery {
    ticket: Option<String>,
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Shared>,
    Query(query): Query<GameQuery>,
) -> impl IntoResponse {
    ws.protocols([PROTOCOL]).max_message_size(64 * 1024).on_upgrade(move |socket| async move {
        if socket.protocol().is_some() {
            handle_socket(socket, state, query.ticket).await;
        }
    })
}

async fn handle_socket(mut socket: WebSocket, state: Shared, ticket: Option<String>) {
    let Ok(Some(join)) = timeout(SOCKET_TIMEOUT, async {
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
    let assigned = match join.config.and_then(|config| MatchConfig::try_from(config).ok()) {
        Some(config) => match ticket {
            Some(ticket) => state.lobby.lock().await.admit(&ticket, config.player_color).await,
            None => state.direct
                .join_direct(|| state.allocate_id(), config, join.spectator)
                .await
                .map(|(id, ship, host)| Admission {
                    id,
                    room: None,
                    game: Arc::clone(&state.direct),
                    ship,
                    host,
                }),
        },
        None => Err("Invalid match configuration"),
    };
    let body = match &assigned {
        Ok(admission) => server_frame::Body::Welcome(Welcome {
            ship_id: admission.ship.into(),
            catalog: Some(GameWorld::static_catalog().into()),
            host: admission.host,
        }),
        Err(error) => server_frame::Body::Error((*error).into()),
    };
    let bytes = ServerFrame { body: Some(body) }.encode_to_vec();
    let sent = timeout(SOCKET_TIMEOUT, socket.send(Message::Binary(bytes.into()))).await;
    let Ok(admission) = assigned else { return };
    if matches!(sent, Ok(Ok(()))) {
        serve_peer(socket, &admission.game, &state.metrics, admission.id).await;
    }
    if let Some(room) = admission.room {
        state
            .lobby
            .lock()
            .await
            .on_gameplay_disconnect(Membership {
                room,
                member: admission.id,
            })
            .await;
    } else {
        admission.game.leave_direct(admission.id).await;
    }
}

async fn serve_peer(socket: WebSocket, session: &GameSession, metrics: &Metrics, id: PeerId) {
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
            let (sample, elapsed) = {
                let slot = session.game.lock().await;
                let start = Instant::now();
                let sample = slot.as_ref().and_then(|game| {
                    game.sample(id, &mut sampler, &stream, !sent_recording || force, force)
                });
                (sample, start.elapsed())
            };
            metrics.view_ns.fetch_add(elapsed.as_nanos() as u64, Ordering::Relaxed);
            metrics.views.fetch_add(u64::from(sample.is_some()), Ordering::Relaxed);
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
            metrics.frames.fetch_add(1, Ordering::Relaxed);
            metrics.bytes.fetch_add(size, Ordering::Relaxed);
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
                    if session.game.lock().await.as_mut().is_some_and(|game| game.reset(id, config)) {
                        session.changed.notify_one();
                    }
                }
                Body::Command(command) => {
                    let Ok(command) = command.try_into() else { break };
                    if session.game.lock().await.as_mut().is_some_and(|game| game.command(id, command)) {
                        session.changed.notify_one();
                    }
                }
                Body::Inspect(target) => {
                    if let Some(game) = session.game.lock().await.as_mut() {
                        game.inspect(id, target);
                    }
                }
                Body::Resync(_) => {
                    metrics.resyncs.fetch_add(1, Ordering::Relaxed);
                    resync.store(true, Ordering::Relaxed);
                }
            }
        }
    };
    tokio::select! { _ = outgoing => {}, _ = incoming => {} }
}
