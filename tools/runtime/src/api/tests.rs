use super::*;
use crate::test_support::Fixture;
use std::sync::atomic::{AtomicUsize, Ordering};

#[tokio::test]
async fn request_logs_keep_error_reasons_redacted_without_reading_response_bodies() {
    const CHILD: &str = "IGBOT_HTTP_LOG_TEST_CHILD";
    if std::env::var_os(CHILD).is_some() {
        let _ = rustls::crypto::ring::default_provider().install_default();
        let fixture = Fixture::router(
            Router::new()
                .route(
                    "/rejected",
                    get(|| async {
                        error(
                            StatusCode::BAD_REQUEST,
                            "VALIDATION_ERROR",
                            "Browser worker already running; fixture-password",
                        )
                    }),
                )
                .route(
                    "/unavailable",
                    get(|| async {
                        error(
                            StatusCode::SERVICE_UNAVAILABLE,
                            "WORKER_UNAVAILABLE",
                            "Browser worker is starting",
                        )
                    }),
                )
                .route(
                    "/success",
                    get(|| async { Json(json!({"private":"body-only-secret"})) }),
                )
                .layer(middleware::from_fn(ig_service_common::request_log)),
        )
        .await;
        let client = reqwest::Client::new();
        for (path, status) in [("rejected", 400), ("unavailable", 503), ("success", 200)] {
            let response = client
                .get(format!("{}/{path}", fixture.url))
                .header("x-request-id", format!("fixture-{path}"))
                .send()
                .await
                .unwrap();
            assert_eq!(response.status().as_u16(), status);
            assert_eq!(
                response.headers()["x-request-id"],
                format!("fixture-{path}")
            );
            let body: Value = response.json().await.unwrap();
            if status == 400 {
                assert_eq!(
                    body["error"]["message"],
                    "Browser worker already running; fixture-password"
                );
            } else if status == 200 {
                assert_eq!(body["private"], "body-only-secret");
            }
        }
        return;
    }
    let output = std::process::Command::new(std::env::current_exe().unwrap())
        .args([
            "--exact",
            "api::tests::request_logs_keep_error_reasons_redacted_without_reading_response_bodies",
            "--nocapture",
        ])
        .env(CHILD, "1")
        .env("DB_PASSWORD", "fixture-password")
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let logs = format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    );
    assert!(!logs.contains("fixture-password"));
    assert!(!logs.contains("body-only-secret"));
    let entries: Vec<Value> = logs
        .lines()
        .filter_map(|line| {
            line.find('{')
                .and_then(|start| serde_json::from_str::<Value>(&line[start..]).ok())
        })
        .filter(|entry| entry["event"] == "http.request")
        .collect();
    assert_eq!(entries.len(), 3);
    let rejected = entries
        .iter()
        .find(|entry| entry["requestId"] == "fixture-rejected")
        .unwrap();
    assert_eq!(rejected["outcome"], "rejected");
    assert_eq!(rejected["error"]["code"], "VALIDATION_ERROR");
    assert_eq!(
        rejected["error"]["message"],
        "Browser worker already running; [redacted]"
    );
    let unavailable = entries
        .iter()
        .find(|entry| entry["requestId"] == "fixture-unavailable")
        .unwrap();
    assert_eq!(unavailable["outcome"], "error");
    assert_eq!(unavailable["error"]["code"], "WORKER_UNAVAILABLE");
    let success = entries
        .iter()
        .find(|entry| entry["requestId"] == "fixture-success")
        .unwrap();
    assert_eq!(success["outcome"], "success");
    assert!(success["error"].is_null());
}

#[test]
fn timestamps_accept_integer_and_fractional_numbers_but_reject_invalid_values() {
    assert_eq!(
        timestamp_ms(&json!(1_791_572_361_635u64)),
        Some(1_791_572_361_635)
    );
    assert_eq!(
        timestamp_ms(&json!(1_791_572_361_635.0)),
        Some(1_791_572_361_635)
    );
    assert_eq!(
        timestamp_ms(&json!(1_791_572_361_635.119_4)),
        Some(1_791_572_361_636)
    );
    assert_eq!(timestamp_ms(&json!(0)), Some(0));
    for invalid in [
        Value::Null,
        json!(-1),
        json!(-0.25),
        json!("1791572361635"),
        json!(true),
        json!(1e30),
    ] {
        assert_eq!(timestamp_ms(&invalid), None);
    }
}

#[tokio::test]
async fn convex_retry_only_replays_transient_failures_for_explicit_safe_calls() {
    for (status, method, safe, expected) in [
        (StatusCode::TOO_MANY_REQUESTS, Method::POST, true, 2),
        (StatusCode::SERVICE_UNAVAILABLE, Method::POST, true, 2),
        (StatusCode::BAD_REQUEST, Method::POST, true, 1),
        (StatusCode::SERVICE_UNAVAILABLE, Method::POST, false, 1),
        (StatusCode::OK, Method::POST, true, 1),
        (StatusCode::SERVICE_UNAVAILABLE, Method::GET, false, 2),
    ] {
        let attempts = Arc::new(AtomicUsize::new(0));
        let seen = attempts.clone();
        let fixture = Fixture::start(move |_| {
            let seen = seen.clone();
            async move {
                if seen.fetch_add(1, Ordering::SeqCst) == 0 {
                    return (status, "invalid response").into_response();
                }
                Json(json!({"saved":true})).into_response()
            }
        })
        .await;
        let mut api = Api::from_env().unwrap();
        api.convex_url = fixture.url.clone();
        api.key = "fixture".into();
        let result = if safe {
            api.convex_retry(method, "/status", Some(&json!({}))).await
        } else {
            api.convex(method, "/claim", Some(&json!({}))).await
        };
        assert_eq!(result.is_ok(), expected == 2);
        assert_eq!(attempts.load(Ordering::SeqCst), expected);
    }
}

#[tokio::test]
async fn bounded_json_handles_large_prefixed_data_and_rejects_oversized_bodies() {
    let _ = rustls::crypto::ring::default_provider().install_default();
    let expected = json!({"text":"Привіт 🚀".repeat(16_384)});
    let encoded = Arc::new(format!("for (;;);{expected}"));
    let fixture = Fixture::start(move |request| {
        let encoded = encoded.clone();
        async move {
            match request.uri().path() {
                "/large" => encoded.as_str().to_owned().into_response(),
                "/invalid" => "invalid JSON".into_response(),
                "/declared" => Response::builder()
                    .header(header::CONTENT_LENGTH, "1000")
                    .body(Body::from_stream(futures_util::stream::pending::<
                        Result<axum::body::Bytes, std::io::Error>,
                    >()))
                    .unwrap(),
                _ => Body::from_stream(futures_util::stream::iter([
                    Ok::<_, std::io::Error>("{\"text\":"),
                    Ok("\"too large\"}"),
                ]))
                .into_response(),
            }
        }
    })
    .await;
    let client = reqwest::Client::new();
    let response = client
        .get(format!("{}/large", fixture.url))
        .send()
        .await
        .unwrap();
    assert_eq!(bounded_json(response, 1_000_000).await.unwrap(), expected);
    let response = client
        .get(format!("{}/invalid", fixture.url))
        .send()
        .await
        .unwrap();
    assert_eq!(
        bounded_json(response, 100).await.unwrap_err(),
        "Invalid JSON response"
    );
    for path in ["declared", "chunked"] {
        let response = client
            .get(format!("{}/{path}", fixture.url))
            .send()
            .await
            .unwrap();
        assert_eq!(
            tokio::time::timeout(Duration::from_secs(1), bounded_json(response, 10))
                .await
                .unwrap()
                .unwrap_err(),
            "Response too large"
        );
    }
}

#[tokio::test]
async fn native_routes_fail_closed() {
    let mut state = Api::from_env().unwrap();
    Arc::get_mut(&mut state.auth).unwrap().bypass = true;
    state.key = "worker-key".into();
    let public = Fixture::router(router(Arc::new(state))).await;
    let client = reqwest::Client::new();
    for (method, path) in [
        (Method::GET, "/api/profiles/"),
        (Method::GET, "/api/profiles/by-id?id=profile"),
        (Method::POST, "/api/profiles/Profile/start"),
        (
            Method::GET,
            "/api/ig-accounts/models/model/content/posts/content/image",
        ),
        (Method::POST, "/api/displays/5901/file-picker"),
    ] {
        assert_eq!(
            client
                .request(method, format!("{}{path}", public.url))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }
}

#[tokio::test]
async fn gallery_quota_is_separate_and_internal_key_is_limited_to_automation() {
    let worker = Fixture::start(|_| async { Json(json!({"ok":true})).into_response() }).await;
    let mut state = Api::from_env().unwrap();
    Arc::get_mut(&mut state.auth).unwrap().bypass = true;
    state.worker_url = worker.url.clone();
    state.key = "fixture".into();
    let public = Fixture::router(router(Arc::new(state))).await;
    let client = reqwest::Client::new();
    for _ in 0..120 {
        assert_eq!(
            client
                .get(format!(
                    "{}/api/ig-accounts/models/model/content/posts/content/image",
                    public.url
                ))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }
    for _ in 0..100 {
        assert_eq!(
            client
                .get(format!("{}/api/ig-accounts/warmup", public.url))
                .send()
                .await
                .unwrap()
                .status(),
            StatusCode::SERVICE_UNAVAILABLE
        );
    }
    assert_eq!(
        client
            .get(format!("{}/api/ig-accounts/warmup", public.url))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::TOO_MANY_REQUESTS
    );
    let mut state = Api::from_env().unwrap();
    Arc::get_mut(&mut state.auth).unwrap().bypass = false;
    Arc::get_mut(&mut state.auth).unwrap().production = true;
    state.worker_url = worker.url.clone();
    state.key = "fixture".into();
    let public = Fixture::router(router(Arc::new(state))).await;
    for (method, path) in [
        (Method::GET, "/api/profiles/"),
        (Method::GET, "/api/displays"),
        (Method::POST, "/api/profiles/Profile/start"),
    ] {
        for token in [None, Some("invalid-session"), Some("fixture")] {
            let mut request = client.request(method.clone(), format!("{}{path}", public.url));
            if let Some(token) = token {
                request = request.bearer_auth(token);
            }
            assert_eq!(
                request.send().await.unwrap().status(),
                StatusCode::UNAUTHORIZED
            );
        }
    }
    assert_eq!(
        client
            .get(format!("{}/api/ig-accounts/warmup", public.url))
            .bearer_auth("fixture")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    assert_eq!(
        client
            .post(format!("{}/api/automations/stop", public.url))
            .bearer_auth("fixture")
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        client
            .post(format!("{}/api/auth/dev-login", public.url))
            .send()
            .await
            .unwrap()
            .status(),
        StatusCode::FORBIDDEN
    );
}

#[tokio::test]
async fn public_events_are_native_and_filter_topics_without_a_bun_worker() {
    let mut state = Api::from_env().unwrap();
    Arc::get_mut(&mut state.auth).unwrap().bypass = true;
    state.worker_url = "http://127.0.0.1:1".into();
    let state = Arc::new(state);
    let public = Fixture::router(router(state.clone())).await;
    let (mut socket, _) = tokio_tungstenite::connect_async(format!(
        "{}/ws?topic=displays",
        public.url.replace("http://", "ws://")
    ))
    .await
    .unwrap();
    state.events.send(json!({"type":"unknown_event"})).unwrap();
    let payload = json!({"type":"profile_completed","profileId":"p"});
    state.events.send(payload.clone()).unwrap();
    use futures_util::StreamExt;
    let received = tokio::time::timeout(Duration::from_secs(1), async {
        while let Some(Ok(message)) = socket.next().await {
            if message.is_text() {
                return serde_json::from_str::<Value>(&message.into_text().unwrap()).unwrap();
            }
        }
        panic!("Native event feed ended")
    })
    .await
    .unwrap();
    assert_eq!(received, payload);
    socket.close(None).await.unwrap();
}

#[test]
fn trusted_proxy_hop_count_uses_rightmost_hops() {
    let mut request = Request::new(Body::empty());
    request
        .extensions_mut()
        .insert(ConnectInfo("127.0.0.1:1234".parse::<SocketAddr>().unwrap()));
    assert_eq!(client_ip(&request), "127.0.0.1");
    request.headers_mut().insert(
        "x-forwarded-for",
        "forged, 203.0.113.1, 10.0.0.1".parse().unwrap(),
    );
    assert_eq!(client_ip(&request), "203.0.113.1");
}
