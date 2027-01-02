//! A cancellable timer for each room playing through a key. Duration reads are
//! blocking work and never hold a SQLite handle. The room actor remains the
//! only writer and checks the job identity when a timer returns to its queue.
use super::*;
use crate::app::{Engine, Task};
use std::{
    cell::{Cell, RefCell},
    collections::HashMap,
    io::BufReader,
    path::PathBuf,
    sync::Arc,
    time::Duration,
};
use tokio::{
    runtime::Handle,
    sync::{Semaphore, mpsc},
    task::AbortHandle,
    time::Instant,
};

struct Job {
    serial: u64,
    track: i64,
    abort: AbortHandle,
}
impl Drop for Job {
    fn drop(&mut self) {
        self.abort.abort();
    }
}
pub(crate) struct Timers {
    runtime: Handle,
    tx: mpsc::WeakSender<Task>,
    reads: Arc<Semaphore>,
    serial: Cell<u64>,
    jobs: RefCell<HashMap<i64, Job>>,
}

fn duration(path: PathBuf) -> Option<Duration> {
    use lofty::{config::ParseOptions, file::AudioFile, probe::Probe};
    let file = File::open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    // Skip artwork and tags. Only the stream length drives playback.
    let options = ParseOptions::new()
        .read_properties(true)
        .read_tags(false)
        .read_cover_art(false);
    let parsed = Probe::new(BufReader::new(file))
        .options(options)
        .guess_file_type()
        .ok()?
        .read()
        .ok()?;
    let duration = parsed.properties().duration();
    (!duration.is_zero() && duration <= Duration::from_secs(86400)).then_some(duration)
}

impl Timers {
    pub(crate) fn new(runtime: Handle, tx: mpsc::WeakSender<Task>) -> Self {
        Self {
            runtime,
            tx,
            reads: Arc::new(Semaphore::new(2)),
            serial: Cell::new(0),
            jobs: RefCell::default(),
        }
    }
    pub(crate) fn cancel(&self, room: i64) {
        self.jobs.borrow_mut().remove(&room);
    }
    pub(super) fn active(&self, room: i64) -> bool {
        self.jobs.borrow().contains_key(&room)
    }
    pub(super) fn schedule(
        &self,
        engine: &Engine,
        room: i64,
        state: &AudioPlaybackState,
    ) -> Result<()> {
        self.cancel(room);
        let Some(track) = state
            .track_id
            .filter(|_| state.playing && state.server_managed == Some(true))
        else {
            return Ok(());
        };
        let name = engine
            .db
            .query_row(
                "SELECT stored_name FROM media WHERE room_id=? AND id=? AND kind='audio'",
                [room, track],
                |r| r.get::<_, String>(0),
            )
            .optional()?;
        let path = name
            .as_deref()
            .and_then(|name| uploads::path(&engine.config.paths, name).ok());
        let serial = self.serial.get().wrapping_add(1);
        self.serial.set(serial);
        let position = state.position;
        let started = Instant::now();
        let tx = self.tx.clone();
        let reads = self.reads.clone();
        let abort = self
            .runtime
            .spawn(async move {
                let length = if let Some(path) = path {
                    let Ok(slot) = reads.acquire_owned().await else {
                        return;
                    };
                    tokio::task::spawn_blocking(move || {
                        let _slot = slot;
                        duration(path)
                    })
                    .await
                    .ok()
                    .flatten()
                } else {
                    None
                };
                if let Some(length) = length {
                    // The stored position already includes elapsed wall time on a
                    // restart. Include time in the queue and metadata read too.
                    let remaining =
                        (length.as_secs_f64() - position - started.elapsed().as_secs_f64())
                            .max(0.1);
                    tokio::time::sleep(Duration::from_secs_f64(remaining)).await;
                }
                if let Some(tx) = tx.upgrade() {
                    let _ = tx
                        .send(Task::AudioExpired {
                            room,
                            serial,
                            valid: length.is_some(),
                        })
                        .await;
                }
            })
            .abort_handle();
        self.jobs.borrow_mut().insert(
            room,
            Job {
                serial,
                track,
                abort,
            },
        );
        Ok(())
    }

    pub(crate) fn expired(
        &self,
        engine: &Engine,
        room: i64,
        serial: u64,
        valid: bool,
    ) -> Result<()> {
        let track = {
            let mut jobs = self.jobs.borrow_mut();
            let Some(job) = jobs.get(&room).filter(|job| job.serial == serial) else {
                return Ok(());
            };
            let track = job.track;
            jobs.remove(&room);
            track
        };
        let db = &engine.db;
        if !db.query_row(
            "SELECT EXISTS(SELECT 1 FROM rooms WHERE id=? AND music_enabled=1)",
            [room],
            |r| r.get::<_, bool>(0),
        )? {
            return Ok(());
        }
        let mut state = playback(db, room)?;
        if state.server_managed != Some(true) || !state.playing || state.track_id != Some(track) {
            return Ok(());
        }
        if !valid {
            state.server_managed = Some(false);
        } else {
            let playlist = if let Some(id) = state.playlist_id {
                playlists::list(db, room)?
                    .into_iter()
                    .find(|list| list.id == id)
            } else {
                None
            };
            let ids = match playlist {
                Some(list) => list.track_ids,
                None => db
                    .prepare_cached(
                        "SELECT id FROM media WHERE room_id=? AND kind='audio' ORDER BY id",
                    )?
                    .query_map([room], |r| r.get::<_, i64>(0))?
                    .collect::<rusqlite::Result<Vec<_>>>()?,
            };
            let next = next_track(&ids, track, state.repeat, state.shuffle)?;
            state.track_id = next.or(Some(track));
            state.playing = next.is_some();
            state.position = 0.;
        }
        save(db, room, &mut state)?;
        self.schedule(engine, room, &state)?;
        engine.events.borrow_mut().push(json!({"target":"room","roomId":room,"event":ServerEvent::AudioPlayback {playback:state}}));
        Ok(())
    }
}

fn next_track(
    ids: &[i64],
    track: i64,
    repeat: AudioRepeatMode,
    shuffle: bool,
) -> Result<Option<i64>> {
    if matches!(repeat, AudioRepeatMode::One) {
        return Ok(Some(track));
    }
    if shuffle && ids.len() > 1 {
        let others = ids
            .iter()
            .copied()
            .filter(|id| *id != track)
            .collect::<Vec<_>>();
        if !others.is_empty() {
            let index = crate::random::random(others.len() as u64)? as usize;
            return Ok(Some(others[index]));
        }
    }
    let next = ids
        .iter()
        .position(|id| *id == track)
        .map_or(0, |index| index + 1);
    Ok(ids.get(next).copied().or_else(|| match repeat {
        AudioRepeatMode::All => ids.first().copied(),
        _ => None,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use AudioRepeatMode::{All, Off, One};

    #[test]
    fn repeat_end_and_removed_tracks() -> Result<()> {
        assert_eq!(next_track(&[3, 2, 1], 3, Off, false)?, Some(2));
        assert_eq!(next_track(&[3, 2, 1], 1, Off, false)?, None);
        assert_eq!(next_track(&[3, 2, 1], 1, All, false)?, Some(3));
        assert_eq!(next_track(&[3, 2, 1], 2, One, true)?, Some(2));
        assert_eq!(next_track(&[3, 2, 1], 7, Off, false)?, Some(3));
        assert_eq!(next_track(&[], 1, All, true)?, None);
        assert_eq!(next_track(&[2, 1], 1, Off, true)?, Some(2));
        Ok(())
    }

    #[test]
    fn empty_mpeg_frames_have_a_bounded_duration() -> Result<()> {
        let temp = tempfile::tempdir()?;
        let file = temp.path().join("empty.mp3");
        let mut frame = [0_u8; 417];
        frame[..4].copy_from_slice(&[0xff, 0xfb, 0x90, 0]);
        std::fs::write(&file, frame.repeat(80))?;
        let length = duration(file.clone()).context("No MPEG duration")?;
        assert!((2.0..2.2).contains(&length.as_secs_f64()), "{length:?}");
        std::fs::write(&file, b"ID3\x03\x00\x00\x00\x00\x00\x00")?;
        assert!(duration(file).is_none());
        Ok(())
    }
}
