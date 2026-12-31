use crate::native::{
    http::{DisplayPort, Services},
    Failure, Result,
};
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{net::Ipv4Addr, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    sync::{oneshot, Semaphore},
    task::JoinHandle,
};

static ENCODERS: Semaphore = Semaphore::const_new(2);

#[derive(Default)]
pub(super) struct Viewer {
    closed: bool,
    task: Option<JoinHandle<()>>,
    stop: Option<oneshot::Sender<()>>,
}

#[cfg(target_os = "linux")]
impl Viewer {
    pub(super) async fn close(&mut self) {
        self.closed = true;
        self.stop.take();
        if let Some(task) = self.task.take() {
            let _ = task.await;
        }
    }
}

#[derive(Deserialize)]
pub(super) struct Offer {
    id: String,
    sdp: String,
    #[serde(default)]
    control: bool,
}

impl Offer {
    fn validate(&self, display: &super::Display) -> Result<()> {
        if self.id != display.id {
            return Err(Failure::missing("Display session ended"));
        }
        // A display's owner is immutable for the lifetime of this helper.
        if self.control && display.automation_id != "manual" {
            return Err(crate::native::profiles::conflict(
                "Agent controls this session",
            ));
        }
        if self.sdp.len() > 48000 || !self.sdp.starts_with("v=0") {
            return Err(Failure::invalid("Invalid stream offer"));
        }
        Ok(())
    }
}

// Only the authenticated API may start capture. Bind to the lease ID, never just the recycled port.
pub(super) async fn offer(
    Services(native): Services,
    DisplayPort(port): DisplayPort,
    Json(input): Json<Offer>,
) -> Result<Json<Value>> {
    let session = native.displays.desktop_session(port, input.control).await?;
    input.validate(&session.info)?;
    let Ok(ip) = crate::api::env("WEBRTC_PUBLIC_IP", "").parse::<Ipv4Addr>() else {
        return Ok(Json(Value::Null));
    };
    let mut viewer = session.stream.lock().await;
    if viewer.closed || viewer.task.as_ref().is_some_and(|t| !t.is_finished()) {
        return Ok(Json(Value::Null));
    }
    let Ok(permit) = ENCODERS.try_acquire() else {
        return Ok(Json(Value::Null));
    };
    let mut command = Command::new("ig-stream");
    command
        .arg(session.info.display_num.to_string())
        .arg(ip.to_string())
        .arg(if input.control { "control" } else { "view" })
        .env_clear()
        .env("PATH", "/usr/local/bin:/usr/bin:/bin")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = command
        .spawn()
        .map_err(|_| Failure::unavailable("Video service unavailable"))?;
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let (stop, stopped) = oneshot::channel();
    let (reply, answer) = oneshot::channel();
    viewer.stop = Some(stop);
    viewer.task = Some(tokio::spawn(async move {
        let _permit = permit;
        let run = async {
            let payload = json!({"type":"offer","sdp":input.sdp}).to_string();
            stdin.write_all(payload.as_bytes()).await?;
            let mut line = String::new();
            stdout.read_line(&mut line).await?;
            let response: Value = serde_json::from_str(&line)?;
            let _ = reply.send(response);
            child.wait().await?;
            Ok::<(), std::io::Error>(())
        };
        tokio::select! {
            _ = run => {},
            _ = stopped => {
                drop(stdin);
                if tokio::time::timeout(Duration::from_secs(2),child.wait()).await.is_err() {
                    #[cfg(unix)]
                    if let Some(pid) = child.id() {crate::native::processes::kill_tree(pid,true).await;}
                    let _ = child.kill().await;
                }
            }
        }
    }));
    drop(viewer);
    let value = tokio::time::timeout(Duration::from_secs(4), answer)
        .await
        .ok()
        .and_then(std::result::Result::ok)
        .unwrap_or(Value::Null);
    Ok(Json(value))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn control_requires_the_current_manual_lease() {
        let mut display = super::super::Display {
            id: "active".into(),
            automation_id: "automation".into(),
            profile_name: "p".into(),
            vnc_port: 6081,
            display_num: 100,
            status: "active".into(),
        };
        let mut offer: Offer = serde_json::from_value(json!({"id":"active","sdp":"v=0"})).unwrap();
        assert!(offer.validate(&display).is_ok());
        offer.control = true;
        assert!(offer.validate(&display).is_err());
        display.automation_id = "manual".into();
        assert!(offer.validate(&display).is_ok());
        display.id = "new".into();
        assert!(offer.validate(&display).is_err());
    }
}
