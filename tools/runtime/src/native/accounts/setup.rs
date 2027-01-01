use super::{profiles, Accounts, Failure, Result};
use crate::api;
use axum::{
    extract::{
        ws::{Message, WebSocket, WebSocketUpgrade},
        State,
    },
    response::Response,
};
use chrono::{TimeZone, Utc};
use reqwest::Method;
use serde_json::{json, Value};
use std::{sync::Arc, time::Duration};

pub fn date(timestamp: u64) -> String {
    Utc.timestamp_millis_opt(timestamp as i64)
        .single()
        .unwrap_or_default()
        .with_timezone(&chrono_tz::Europe::Kyiv)
        .format("%Y-%m-%d")
        .to_string()
}
pub fn day(start: u64, now: u64) -> i64 {
    let parse = |ts| chrono::NaiveDate::parse_from_str(&date(ts), "%Y-%m-%d").unwrap();
    (parse(now) - parse(start)).num_days() + 1
}
impl Accounts {
    pub async fn patch_setup(
        &self,
        id: &str,
        model: &str,
        patch: Value,
        clear: &[&str],
    ) -> Result<()> {
        self.store(
            "modelSetupPatch",
            json!({"profileId":id,"modelId":model,"patch":patch,"clear":clear}),
        )
        .await?;
        Ok(())
    }
    async fn setup_state(&self, id: &str) -> Result<Value> {
        self.store("modelSetupByProfile", json!({"profileId": id}))
            .await
    }
    pub async fn reconcile_setup(&self, id: &str, resolution: &str) -> Result<()> {
        if !["completed", "failed"].contains(&resolution) {
            return Err(Failure::invalid("Choose completed or failed"));
        }
        let _guard = self.action_lock(id).await?;
        let state = self.setup_state(id).await?;
        if state["pending"].is_null() {
            return Err(Failure::invalid("No model setup action needs review"));
        }
        self.store(
            "modelSetupReconcile",
            json!({"profileId":id,"resolution":resolution}),
        )
        .await?;
        Ok(())
    }
    pub(super) async fn apply_setup(&self, row: &Value) -> Result<()> {
        let id = profiles::text(row, "id");
        let rename = if let Some(name) = row["name"].as_str() {
            row["retryName"] == true
                || super::username_hash(&self.credential_key()?, name) != row["usernameHash"]
        } else {
            false
        };
        if !rename && !row["enroll"].is_string() {
            return Ok(());
        }
        let _guard = self.action_lock(id).await?;
        let account = self.account_for_profile(id).await?;
        if account["status"] != "connected" {
            return Ok(());
        }
        if let Some(model) = row["enroll"].as_str() {
            self.store("modelSetupEnroll",json!({"profileId":id,"modelId":model,"startedAt":api::timestamp_ms(&account["browserLoggedInAt"]).unwrap_or(api::now_ms())})).await?;
        }
        if rename {
            let synced = self
                .sync_name(
                    id,
                    profiles::text(&account, "id"),
                    profiles::text(&account, "username"),
                )
                .await?;
            if !synced {
                return Err(profiles::conflict("Profile name sync needs retry"));
            }
        }
        Ok(())
    }
    pub(super) async fn prepare_browser_setup(
        &self,
        id: &str,
        automation_id: &str,
        selected_model: &mut Option<String>,
    ) -> Result<Value> {
        let url =
            reqwest::Url::parse_with_params("http://local/", [("automationId", automation_id)])
                .unwrap();
        let automation = self
            .api
            .convex(
                Method::GET,
                &format!("/api/automations/by-id?{}", url.query().unwrap()),
                None,
            )
            .await?;
        let Some(model_id) = automation["modelIds"]
            .as_array()
            .filter(|a| a.len() == 1)
            .and_then(|a| a[0].as_str())
        else {
            return Ok(Value::Null);
        };
        if automation["isActive"] != true
            || !automation["routine"].is_object()
            || automation["routine"]["activity"]["setup_enabled"] == false
        {
            return Ok(Value::Null);
        }
        *selected_model = Some(model_id.to_owned());
        let profile = self.profiles.by_id(id).await?;
        if profile["modelId"] != model_id
            || profile["igLoggedIn"] != true
            || profile["paused"] == true
            || profiles::text(&profile, "proxy").is_empty()
            || profile["status"] == "deleting"
            || profile["pendingRenameFrom"].is_string()
        {
            return Ok(Value::Null);
        }
        let account = self.account_for_profile(id).await?;
        if account.is_null()
            || (account["browserLoggedInAt"].is_null() && account["status"] != "connected")
        {
            return Ok(Value::Null);
        }
        let mut state = self.setup_state(id).await?;
        if state["modelId"] != model_id {
            state = self.store("modelSetupEnroll",json!({"profileId":id,"modelId":model_id,"startedAt":api::timestamp_ms(&account["browserLoggedInAt"]).unwrap_or(api::now_ms())})).await?;
        }
        if state["modelId"] != model_id
            || !state["pending"].is_null()
            || state["avatarDone"] == true
            || day(
                api::timestamp_ms(&state["startedAt"]).unwrap_or(api::now_ms()),
                api::now_ms(),
            ) < 4
        {
            return Ok(Value::Null);
        }
        if self
            .api
            .convex(
                Method::POST,
                "/api/routines/ready",
                Some(&json!({"automationId":automation_id,"profileId":id,"checkpoint":true})),
            )
            .await?
            != true
        {
            return Ok(Value::Null);
        }
        let content_key = crate::native::content::Content::storage_key(&self.api, model_id).await?;
        let content = self
            .content
            .allocate(&content_key, "avatars", id, &[], false)
            .await?;
        if content.is_null() {
            return Ok(Value::Null);
        }
        tokio::fs::metadata(profiles::text(&content, "path")).await?;
        self.patch_setup(id,model_id,json!({"pending":{"kind":"avatar","sourceId":content["sourceId"],"date":date(api::now_ms())}}),&[]).await?;
        Ok(
            json!({"kind":"avatar","path":content["path"],"sourceId":content["sourceId"],"currentUsername":account["username"],"accountId":account["id"]}),
        )
    }
    pub(super) async fn finish_browser_setup(
        &self,
        id: &str,
        model: &str,
        task: &Value,
        result: &str,
    ) -> Result<()> {
        let state = self.setup_state(id).await?;
        if state["modelId"] != model
            || state["pending"]["kind"] != "avatar"
            || task["kind"] != "avatar"
        {
            return Err(profiles::conflict("Browser setup request expired"));
        }
        if state["pending"]["sourceId"] != task["sourceId"] {
            return Err(profiles::conflict("Browser setup target changed"));
        }
        let account = self.account_for_profile(id).await?;
        if account.is_null() || account["id"] != task["accountId"] {
            return Err(profiles::conflict("Browser account assignment changed"));
        }
        match result {
            "applied" => {
                self.patch_setup(id, model, json!({"avatarDone":true}), &["pending", "error"])
                    .await
            }
            "failed" => {
                self.patch_setup(
                    id,
                    model,
                    json!({"error":"Browser avatar failed before saving"}),
                    &["pending"],
                )
                .await
            }
            _ => {
                self.patch_setup(
                    id,
                    model,
                    json!({"error":"Browser avatar result needs review before retrying"}),
                    &[],
                )
                .await
            }
        }
    }
    async fn prepare_post(&self, id: &str, model: &str) -> Result<Value> {
        let state = self.setup_state(id).await?;
        if state.is_null()
            || state["modelId"] != model
            || !state["pending"].is_null()
            || state["postSourceIds"].as_array().map_or(0, Vec::len)
                >= state["postTarget"].as_u64().unwrap_or(9).max(3) as usize
            || day(
                api::timestamp_ms(&state["startedAt"]).unwrap_or(api::now_ms()),
                api::now_ms(),
            ) < 4
            || state["postingDue"] == false
            || (state["avatarDone"] != true && state["setupEnabled"] != false)
        {
            return Ok(Value::Null);
        }
        let today = date(api::now_ms());
        if state["postDates"]
            .as_array()
            .is_some_and(|v| v.iter().any(|v| v == &today))
        {
            return Ok(Value::Null);
        }
        let excludes: Vec<String> = serde_json::from_value(state["postSourceIds"].clone())?;
        let content_key = crate::native::content::Content::storage_key(&self.api, model).await?;
        let content = self
            .content
            .allocate(&content_key, "posts", id, &excludes, false)
            .await?;
        if content.is_null() {
            return Ok(Value::Null);
        }
        self.patch_setup(
            id,
            model,
            json!({"pending":{"kind":"post","sourceId":content["sourceId"],"date":today}}),
            &[],
        )
        .await?;
        Ok(content)
    }
    async fn finish_post(&self, id: &str, model: &str, result: &str) -> Result<()> {
        let state = self.setup_state(id).await?;
        if state["modelId"] != model || state["pending"]["kind"] != "post" {
            return Err(profiles::conflict("Post request expired"));
        }
        match result {
            "shared" => {
                let mut sources = state["postSourceIds"]
                    .as_array()
                    .cloned()
                    .unwrap_or_default();
                let mut dates = state["postDates"].as_array().cloned().unwrap_or_default();
                sources.push(state["pending"]["sourceId"].clone());
                dates.push(state["pending"]["date"].clone());
                let patch = json!({"postSourceIds":sources,"postDates":dates});
                self.patch_setup(id, model, patch, &["pending", "error"])
                    .await
            }
            "failed" => {
                self.patch_setup(
                    id,
                    model,
                    json!({"error":"Browser post failed before sharing"}),
                    &["pending"],
                )
                .await
            }
            _ => {
                self.patch_setup(
                    id,
                    model,
                    json!({"error":"Post result needs review before retrying"}),
                    &[],
                )
                .await
            }
        }
    }
}
async fn prepare_lease<T>(
    socket: &mut WebSocket,
    prepare: impl std::future::Future<Output = Result<T>>,
) -> (Result<T>, bool) {
    tokio::pin!(prepare);
    tokio::select! {
        biased;
        message = socket.recv() => {
            let cancelled = match message {
                Some(Ok(Message::Text(raw))) => serde_json::from_str::<Value>(&raw)
                    .is_ok_and(|value| value["cancel"] == true),
                _ => false,
            };
            (prepare.await, cancelled)
        }
        result = &mut prepare => (result, false),
    }
}

pub async fn post_lease(State(state): State<Arc<Accounts>>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(4096)
        .on_upgrade(move |mut socket| async move {
            let Ok(Some(Ok(Message::Text(input)))) =
                tokio::time::timeout(Duration::from_secs(10), socket.recv()).await
            else {
                return;
            };
            let Ok(input) = serde_json::from_str::<Value>(&input) else {
                return;
            };
            let id = profiles::text(&input, "profileId");
            let model = profiles::text(&input, "modelId");
            let (result, cancelled) = prepare_lease(&mut socket, async {
                let guard = state.action_lock(id).await?;
                let content = state.prepare_post(id, model).await?;
                Ok::<_, Failure>((guard, content))
            })
            .await;
            let (_guard, content) = match result {
                Ok(value) => value,
                Err(e) => {
                    let _ = socket
                        .send(Message::Text(json!({"error":e.message}).to_string().into()))
                        .await;
                    return;
                }
            };
            if !cancelled
                && socket
                    .send(Message::Text(
                        json!({"ready":true,"content":content}).to_string().into(),
                    ))
                    .await
                    .is_err()
            {
                return;
            }
            if content.is_null() {
                if cancelled {
                    let _ = socket
                        .send(Message::Text(json!({"saved":true}).to_string().into()))
                        .await;
                }
                return;
            }
            let result = if cancelled {
                "failed".into()
            } else {
                match tokio::time::timeout(Duration::from_secs(600), socket.recv()).await {
                    Ok(Some(Ok(Message::Text(value)))) => serde_json::from_str::<Value>(&value)
                        .ok()
                        .and_then(|v| {
                            if v["cancel"] == true {
                                Some("failed".into())
                            } else {
                                v["result"].as_str().map(str::to_owned)
                            }
                        })
                        .unwrap_or_default(),
                    _ => String::new(),
                }
            };
            match state.finish_post(id, model, &result).await {
                Ok(()) => {
                    let _ = socket
                        .send(Message::Text(json!({"saved":true}).to_string().into()))
                        .await;
                }
                Err(e) => {
                    let _ = socket
                        .send(Message::Text(json!({"error":e.message}).to_string().into()))
                        .await;
                }
            }
        })
}

pub async fn setup_lease(State(state): State<Arc<Accounts>>, ws: WebSocketUpgrade) -> Response {
    ws.max_message_size(4096)
        .on_upgrade(move |mut socket| async move {
            let Ok(Some(Ok(Message::Text(input)))) =
                tokio::time::timeout(Duration::from_secs(10), socket.recv()).await
            else {
                return;
            };
            let Ok(input) = serde_json::from_str::<Value>(&input) else {
                return;
            };
            let id = profiles::text(&input, "profileId");
            let automation = profiles::text(&input, "automationId");
            let (prepared, cancelled) = prepare_lease(&mut socket, async {
                let guard = state
                    .action_lock(id)
                    .await
                    .map_err(|_| Failure::invalid("Account action is busy"))?;
                let mut model = None;
                let task = state
                    .prepare_browser_setup(id, automation, &mut model)
                    .await?;
                Ok((guard, model.unwrap_or_default(), task))
            })
            .await;
            let (_guard, model, task) = match prepared {
                Ok(value) => value,
                Err(error) => {
                    let _ = socket
                        .send(Message::Text(
                            json!({"error":error.message}).to_string().into(),
                        ))
                        .await;
                    return;
                }
            };
            if !cancelled
                && socket
                    .send(Message::Text(
                        json!({"ready":true,"task":task}).to_string().into(),
                    ))
                    .await
                    .is_err()
            {
                return;
            }
            if task.is_null() {
                if cancelled {
                    let _ = socket
                        .send(Message::Text(json!({"saved":true}).to_string().into()))
                        .await;
                }
                return;
            }
            let reply = if cancelled {
                json!({"cancel":true})
            } else {
                match tokio::time::timeout(Duration::from_secs(600), socket.recv()).await {
                    Ok(Some(Ok(Message::Text(raw)))) => {
                        serde_json::from_str::<Value>(&raw).unwrap_or(Value::Null)
                    }
                    _ => Value::Null,
                }
            };
            let result = if reply["cancel"] == true {
                "failed"
            } else {
                profiles::text(&reply, "result")
            };
            let response = match state.finish_browser_setup(id, &model, &task, result).await {
                Ok(()) => json!({"saved":true}),
                Err(error) => json!({"error":error.message}),
            };
            let _ = socket
                .send(Message::Text(response.to_string().into()))
                .await;
        })
}
