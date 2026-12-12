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
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    sync::Mutex,
    time::{interval, timeout, MissedTickBehavior},
};
use vv_core::{GameWorld, MatchConfig, ShipId};
use vv_server::{
    wire::{client_frame, server_frame, ClientFrame, ServerFrame, Welcome},
    StreamState,
};

struct Session {
    world: GameWorld,
    epoch: u32,
    occupied: Vec<bool>,
}

type Shared = Arc<Mutex<Session>>;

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
    let state = Arc::new(Mutex::new(Session {
        occupied: vec![false; world.metas.len()],
        world,
        epoch: 1,
    }));
    let sim_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut ticker = interval(Duration::from_micros(16_667));
        loop {
            ticker.tick().await;
            sim_state.lock().await.world.step_ticks(1);
        }
    });
    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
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

async fn ws_handler(ws: WebSocketUpgrade, State(state): State<Shared>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(mut socket: WebSocket, state: Shared) {
    let assigned = state.lock().await.claim();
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
    state.lock().await.occupied[id as usize] = false;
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
                let session = state.lock().await;
                (
                    session.epoch,
                    sampler.sample(&session.world, session.epoch, id),
                )
            };
            let bytes = stream.encode(epoch, view.into(), force);
            // Sample again only after flushing. Never enqueue a chain of stale deltas.
            let send = sender.send(Message::Binary(bytes.into()));
            if !matches!(timeout(Duration::from_secs(5), send).await, Ok(Ok(()))) {
                break;
            }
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
                    let mut session = state.lock().await;
                    let meta = &mut session.world.metas[id as usize];
                    meta.name = join.name;
                    meta.color = join.color;
                }
                Body::ResetMatch(config) => {
                    let Ok(config) = config.try_into() else { break };
                    state.lock().await.reset(config);
                }
                Body::Command(command) => {
                    let Ok(command) = command.try_into() else {
                        break;
                    };
                    state.lock().await.world.apply_command(id, command);
                }
                Body::Resync(_) => resync.store(true, Ordering::Relaxed),
            }
        }
    };
    tokio::select! { _ = outgoing => {}, _ = incoming => {} }
}
