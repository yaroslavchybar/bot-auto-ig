pub fn bootstrap() -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new("bun");
    cmd.arg("dist/index.js")
        .current_dir("/app/server")
        .env("RUNTIME_MANAGED", "1")
        .env("WORKER_ROLE", "bootstrap")
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);
    cmd
}
