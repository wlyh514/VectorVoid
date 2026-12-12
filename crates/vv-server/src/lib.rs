pub mod wire {
    include!(concat!(env!("OUT_DIR"), "/vv.rs"));
}

mod convert;
pub mod replication;
pub mod sampling;

use prost::Message;
use wire::{server_frame::Body, Delta, PlayerView, ServerFrame, Snapshot};

/// Per socket, never shared across viewers. Only one write may be in flight;
/// abandoning a write discards the whole stream, including this baseline.
#[derive(Default)]
pub struct StreamState {
    baseline: Option<PlayerView>,
    epoch: u32,
    seq: u32,
}

impl StreamState {
    pub fn encode(&mut self, epoch: u32, view: PlayerView, resync: bool) -> Vec<u8> {
        let base_seq = self.seq;
        self.seq = self.seq.wrapping_add(1);
        if !resync && epoch == self.epoch {
            if let Some(old) = self.baseline.replace(view) {
                let patch = replication::diff(&old, self.baseline.as_ref().unwrap());
                return ServerFrame {
                    body: Some(Body::Delta(Delta {
                        epoch,
                        base_seq,
                        seq: self.seq,
                        patch: Some(patch),
                    })),
                }
                .encode_to_vec();
            }
        } else {
            self.epoch = epoch;
            self.baseline = Some(view);
        }
        let mut frame = ServerFrame {
            body: Some(Body::Snapshot(Snapshot {
                epoch,
                seq: self.seq,
                view: self.baseline.take(),
            })),
        };
        let bytes = frame.encode_to_vec();
        if let Some(Body::Snapshot(snapshot)) = frame.body.take() {
            self.baseline = snapshot.view;
        }
        bytes
    }
}
