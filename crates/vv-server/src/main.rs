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
use serde::{Deserialize, Serialize};
use std::{net::SocketAddr, sync::Arc, time::Duration};
use tokio::sync::Mutex;
use vv_core::{Command, GameWorld, MatchConfig, PlayerView, ShipId, StaticCatalog};

struct ServerState {
    world: Mutex<GameWorld>,
    human_count: Mutex<usize>,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum ClientWireMessage {
    Join {
        name: String,
        color: String,
    },
    ResetMatch {
        config: MatchConfig,
    },
    Command {
        command: Command,
    },
}

#[derive(Debug, Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum ServerWireMessage {
    Welcome {
        ship_id: ShipId,
        catalog: StaticCatalog,
    },
    Snapshot {
        view: PlayerView,
    },
    Error {
        message: String,
    },
}

#[tokio::main]
async fn main() {
    let state = Arc::new(ServerState {
        world: Mutex::new(GameWorld::new(MatchConfig::default())),
        human_count: Mutex::new(0),
    });

    // Authoritative 60Hz simulation loop.
    let sim_state = Arc::clone(&state);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_micros(16_667));
        loop {
            ticker.tick().await;
            let mut world = sim_state.world.lock().await;
            world.step_ticks(1);
        }
    });

    let app = Router::new()
        .route("/health", get(|| async { "ok" }))
        .route("/ws", get(ws_handler))
        .with_state(state);

    let port: u16 = std::env::var("PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(8787);
    let addr = SocketAddr::from(([0, 0, 0, 0], port));
    println!("Vector Void authoritative server listening on ws://{addr}/ws");

    let listener = tokio::net::TcpListener::bind(addr)
        .await
        .expect("bind listener");
    axum::serve(listener, app).await.expect("serve axum");
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(state): State<Arc<ServerState>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_socket(socket, state))
}

async fn handle_socket(socket: WebSocket, state: Arc<ServerState>) {
    let (mut sender, mut receiver) = socket.split();

    // Assign player slot (first player gets slot 0, subsequent players claim AI slots).
    let assigned_id: ShipId = {
        let mut count = state.human_count.lock().await;
        let idx = *count;
        *count += 1;
        if idx == 0 {
            0
        } else {
            let mut world = state.world.lock().await;
            world
                .claim_human_slot(format!("Commander {}", idx + 1), "#74e2f2".to_string())
                .unwrap_or(0)
        }
    };

    // Send Welcome + StaticCatalog.
    let welcome = ServerWireMessage::Welcome {
        ship_id: assigned_id,
        catalog: GameWorld::static_catalog(),
    };
    if let Ok(json) = serde_json::to_string(&welcome) {
        if sender.send(Message::Text(json.into())).await.is_err() {
            return;
        }
    }

    let mut snap_ticker = tokio::time::interval(Duration::from_millis(50)); // 20Hz snapshots
    loop {
        tokio::select! {
            _ = snap_ticker.tick() => {
                let view = {
                    let world = state.world.lock().await;
                    world.build_player_view(assigned_id)
                };
                if let Ok(json) = serde_json::to_string(&ServerWireMessage::Snapshot { view }) {
                    if sender.send(Message::Text(json.into())).await.is_err() {
                        break;
                    }
                }
            }
            incoming = receiver.next() => {
                let Some(Ok(msg)) = incoming else {
                    break;
                };
                if let Message::Text(text) = msg {
                    match serde_json::from_str::<ClientWireMessage>(&text) {
                        Ok(ClientWireMessage::Join { name, color }) => {
                            let mut world = state.world.lock().await;
                            if let Some(meta) = world.metas.get_mut(assigned_id as usize) {
                                meta.name = name;
                                meta.color = color;
                            }
                        }
                        Ok(ClientWireMessage::ResetMatch { config }) => {
                            let mut world = state.world.lock().await;
                            *world = GameWorld::new(config);
                        }
                        Ok(ClientWireMessage::Command { command }) => {
                            let mut world = state.world.lock().await;
                            world.apply_command(assigned_id, command);
                        }
                        Err(e) => {
                            let err = ServerWireMessage::Error { message: e.to_string() };
                            if let Ok(json) = serde_json::to_string(&err) {
                                let _ = sender.send(Message::Text(json.into())).await;
                            }
                        }
                    }
                } else if matches!(msg, Message::Close(_)) {
                    break;
                }
            }
        }
    }
}
