//! Serve hits directly. Serialize cache misses for the same version and
//! bound decoder memory independently of the number of HTTP clients.
use crate::{files::Paths, images, uploads};
use anyhow::{Result, ensure};
use std::{fs, path::PathBuf, sync::Arc};
use tokio::sync::{Mutex, Semaphore};

pub struct Job {
    pub source: String,
    pub key: String,
}
pub struct Service {
    locks: [Arc<Mutex<()>>; 64],
    slots: Arc<Semaphore>,
}
impl Default for Service {
    fn default() -> Self {
        Self {
            locks: std::array::from_fn(|_| Arc::default()),
            slots: Arc::new(Semaphore::new(2)),
        }
    }
}
impl Service {
    pub async fn ensure(&self, paths: &Paths, job: Job) -> Result<()> {
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        std::hash::Hash::hash(&job.key, &mut hash);
        let lock = self.locks
            [(std::hash::Hasher::finish(&hash) % self.locks.len() as u64) as usize]
            .clone()
            .lock_owned()
            .await;
        let cached = paths.data(&format!("thumbnails/{}", job.key))?;
        if cached.is_file() {
            return Ok(());
        }
        let file = uploads::path(paths, &job.source)?;
        let slot = self.slots.clone().acquire_owned().await?;
        tokio::task::spawn_blocking(move || {
            let _guard = (lock, slot);
            render(file, cached)
        })
        .await?
    }
}
fn render(file: PathBuf, cached: PathBuf) -> Result<()> {
    let dir = cached.parent().expect("thumbnail parent");
    fs::create_dir_all(dir)?;
    let temp = tempfile::Builder::new().prefix("thumb-").tempdir_in(dir)?;
    let image = temp.path().join("preview.webp");
    images::thumbnail(&file, &image)?;
    ensure!(file.is_file(), "Source removed");
    if let Err(e) = fs::rename(&image, &cached)
        && !cached.is_file()
    {
        return Err(e.into());
    }
    if !file.is_file() {
        let _ = fs::remove_file(&cached);
    }
    Ok(())
}
pub fn clear(paths: &Paths, id: i64) {
    if let Ok(dir) = paths.data("thumbnails")
        && let Ok(files) = fs::read_dir(dir)
    {
        let prefix = format!("{id}-");
        for f in files
            .flatten()
            .filter(|f| f.file_name().to_string_lossy().starts_with(&prefix))
        {
            let _ = fs::remove_file(f.path());
        }
    }
}
