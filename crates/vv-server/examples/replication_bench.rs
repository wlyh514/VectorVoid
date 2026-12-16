//! Compare identical 20 Hz viewer traces, excluding simulation and transport.
use prost::Message;
use serde::Serialize;
use std::{hint::black_box, time::Instant};
use vv_core::{Command, GameWorld, MatchConfig, PlayerView, RouteStop};
use vv_server::{replication::diff, wire, StreamState};

#[derive(Serialize)]
#[serde(tag = "op", rename_all = "snake_case")]
enum Json<'a> {
    Snapshot {
        view: &'a PlayerView,
    },
    Delta {
        epoch: u32,
        base_seq: u32,
        seq: u32,
        patch: &'a wire::ViewPatch,
    },
}

fn measure(label: &str, trace: &[PlayerView], mut encode: impl FnMut(u32, PlayerView) -> Vec<u8>) {
    let first = encode(1, trace[0].clone()).len();
    let mut times = Vec::new();
    let mut size = 0;
    for (index, view) in trace.iter().enumerate().skip(1) {
        // Prepare an owned input outside the timed section, as in serve_player.
        let input = view.clone();
        let start = Instant::now();
        let bytes = black_box(encode(index as u32 + 1, input));
        times.push(start.elapsed().as_nanos());
        size += bytes.len();
    }
    times.sort_unstable();
    let n = times.len();
    let mean = size as f64 / n as f64;
    println!("{label:16} initial={first:6} B  mean={mean:8.1} B  {:.3} Mbps  encode p50/p95={:.2}/{:.2} us",
        mean * 160.0 / 1e6, times[n / 2] as f64 / 1e3, times[n * 95 / 100] as f64 / 1e3);
}

fn main() {
    for mode in ["manual", "autopilot", "paused"] {
        let mut world = GameWorld::new(MatchConfig::default());
        match mode {
            "autopilot" => world.apply_command(
                0,
                Command::SetRoute {
                    stops: vec![RouteStop::Waypoint {
                        x: 3200.0,
                        y: -2900.0,
                    }],
                },
            ),
            "paused" => world.apply_command(0, Command::SetPaused { paused: true }),
            _ => world.apply_command(0, Command::SetManualThrust { x: 0.3, y: 0.1 }),
        }
        let mut sampler = vv_server::sampling::ViewSampler::default();
        let mut sampled = Vec::with_capacity(101);
        let mut original_us = 0.0;
        let mut sampled_us = 0.0;
        let trace: Vec<_> = (0..=100)
            .map(|_| {
                world.step_ticks(3);
                let start = Instant::now();
                let full = world.build_player_view(0);
                original_us += start.elapsed().as_secs_f64() * 1e6;
                let start = Instant::now();
                sampled.push(sampler.sample(&world, 1, 0));
                sampled_us += start.elapsed().as_secs_f64() * 1e6;
                full
            })
            .collect();
        println!("{mode} (100 updates after initial snapshot)");
        println!(
            "View build mean: full {:.2} us, sampled {:.2} us",
            original_us / 101.0,
            sampled_us / 101.0
        );
        measure("JSON full", &trace, |_, view| {
            serde_json::to_vec(&Json::Snapshot { view: &view }).unwrap()
        });
        let mut previous = None;
        measure("JSON patch", &trace, |seq, view| {
            if let Some(old) = previous.as_ref() {
                let next = view.into();
                let patch = diff(old, &next);
                previous = Some(next);
                serde_json::to_vec(&Json::Delta {
                    epoch: 1,
                    base_seq: seq - 1,
                    seq,
                    patch: &patch,
                })
                .unwrap()
            } else {
                let bytes = serde_json::to_vec(&Json::Snapshot { view: &view }).unwrap();
                previous = Some(view.into());
                bytes
            }
        });
        measure("Protobuf full", &trace, |seq, view| {
            wire::ServerFrame {
                body: Some(wire::server_frame::Body::Snapshot(wire::Snapshot {
                    epoch: 1,
                    seq,
                    view: Some(view.into()),
                    ..Default::default()
                })),
            }
            .encode_to_vec()
        });
        let mut stream = StreamState::default();
        measure("Protobuf patch", &trace, |_, view| {
            stream.encode(1, view.into(), wire::Viewer::default(), Default::default(), None, false)
        });
        let mut stream = StreamState::default();
        measure("Patch + 5Hz path", &sampled, |_, view| {
            stream.encode(1, view.into(), wire::Viewer::default(), Default::default(), None, false)
        });
    }
}
