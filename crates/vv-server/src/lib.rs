pub mod wire {
    include!(concat!(env!("OUT_DIR"), "/vv.rs"));
}

mod convert;
pub mod replication;
pub mod sampling;

use prost::{bytes::Bytes, Message};
use wire::{server_frame::Body, Delta, PlayerView, ServerFrame, Snapshot, ViewHistory, Viewer};

/// Per socket, never shared across viewers. Only one write may be in flight;
/// abandoning a write discards the whole stream, including this baseline.
#[derive(Default)]
pub struct StreamState {
    baseline: Option<PlayerView>,
    match_epoch: u32,
    viewer: Viewer,
    epoch: u32,
    seq: u32,
}

impl StreamState {
    pub fn will_send_snapshot(
        &self,
        match_epoch: u32,
        viewer: &Viewer,
        has_recording: bool,
        resync: bool,
    ) -> bool {
        self.baseline.is_none()
            || self.match_epoch != match_epoch
            || self.viewer != *viewer
            || resync
            || has_recording
    }

    pub fn encode(
        &mut self,
        match_epoch: u32,
        view: PlayerView,
        viewer: Viewer,
        recording: Bytes,
        history: Option<ViewHistory>,
        resync: bool,
    ) -> Vec<u8> {
        let base_seq = self.seq;
        self.seq = self.seq.wrapping_add(1);
        let discontinuity = self.match_epoch != match_epoch || self.viewer != viewer;
        if discontinuity {
            self.epoch = self.epoch.wrapping_add(1);
            self.match_epoch = match_epoch;
        }
        if !discontinuity && !resync && recording.is_empty() {
            if let Some(old) = &self.baseline {
                let patch = replication::diff(old, &view);
                self.baseline = Some(view);
                return ServerFrame {
                    body: Some(Body::Delta(Delta {
                        epoch: self.epoch,
                        base_seq,
                        seq: self.seq,
                        patch: Some(patch),
                    })),
                }
                .encode_to_vec();
            }
        }
        let frame = ServerFrame {
            body: Some(Body::Snapshot(Snapshot {
                epoch: self.epoch,
                seq: self.seq,
                viewer: Some(viewer),
                recording,
                history,
                view: Some(view),
            })),
        };
        let bytes = frame.encode_to_vec();
        if let Some(Body::Snapshot(snapshot)) = frame.body {
            self.viewer = snapshot.viewer.unwrap();
            self.baseline = snapshot.view;
        }
        bytes
    }
}
