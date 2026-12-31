use super::Api;
use crate::native::{Failure, Result};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};
use tokio::{
    process::{Child, Command},
    sync::Mutex,
};

pub fn command(role: &str) -> Command {
    let mut cmd = Command::new("bun");
    cmd.arg("dist/index.js")
        .current_dir("/app/server")
        .env("RUNTIME_MANAGED", "1")
        .env("WORKER_ROLE", role)
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}

#[derive(Default)]
pub struct Commands {
    ready: AtomicBool,
    child: Arc<Mutex<Option<Child>>>,
    users: Arc<()>,
    stopped: AtomicBool,
}

impl Commands {
    pub fn mark_ready(&self) {
        self.ready.store(true, Ordering::Release);
    }
    pub fn ready(&self) -> bool {
        self.ready.load(Ordering::Acquire)
    }
    pub async fn shutdown(&self) {
        self.stopped.store(true, Ordering::Release);
        if let Some(mut child) = self.child.lock().await.take() {
            stop(&mut child).await;
        }
    }
}

async fn stop(child: &mut Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        crate::native::processes::kill_tree(pid, true).await;
    }
    let _ = child.kill().await;
}

impl Api {
    // The lease spans both the request and any cancellation acknowledgement.
    pub async fn command_lease(&self) -> Result<Option<Arc<()>>> {
        let Some(pool) = &self.commands else {
            return Ok(None);
        };
        let mut slot = pool.child.lock().await;
        let unavailable = || Failure::unavailable("Command worker unavailable");
        if pool.stopped.load(Ordering::Acquire) {
            return Err(unavailable());
        }
        if let Some(child) = slot.as_mut() {
            if child.try_wait()?.is_none() {
                return Ok(Some(pool.users.clone()));
            }
            // A replacement must never confirm cancellation for its predecessor.
            if Arc::strong_count(&pool.users) > 1 {
                return Err(unavailable());
            }
        }
        let mut child = command("commands").spawn()?;
        let started = tokio::time::timeout(Duration::from_secs(10), async {
            loop {
                if child.try_wait()?.is_some() {
                    return Err(unavailable());
                }
                if self
                    .client
                    .get(format!("{}/health", self.worker_url))
                    .bearer_auth(&self.key)
                    .timeout(Duration::from_millis(500))
                    .send()
                    .await
                    .is_ok_and(|r| r.status().is_success())
                {
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
        })
        .await
        .map_err(|_| unavailable())?;
        started?;
        let pid = child.id();
        *slot = Some(child);
        let guard = pool.child.clone();
        let users = Arc::downgrade(&pool.users);
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(30)).await;
                let mut slot = guard.lock().await;
                if slot.as_ref().and_then(Child::id) != pid {
                    break;
                }
                if users.strong_count() <= 1 {
                    if let Some(mut child) = slot.take() {
                        stop(&mut child).await;
                    }
                    break;
                }
            }
        });
        Ok(Some(pool.users.clone()))
    }
}
