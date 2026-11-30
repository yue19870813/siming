use crate::CommandError;

#[tauri::command]
pub(super) fn restart_after_update(app: tauri::AppHandle) -> Result<(), CommandError> {
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;

        let env = app.env();
        let binary = tauri::process::current_binary(&env).map_err(restart_error)?;
        if let Some(bundle) = binary
            .parent()
            .filter(|path| path.ends_with("Contents/MacOS"))
            .and_then(|path| path.parent()?.parent())
            .filter(|bundle| bundle.extension() == Some("app".as_ref()))
        {
            reopen_after_exit(bundle, env.args_os.iter().skip(1)).map_err(restart_error)?;
            app.exit(0);
            return Ok(());
        }
    }

    app.request_restart();
    Ok(())
}

#[cfg(target_os = "macos")]
fn restart_error(error: std::io::Error) -> CommandError {
    CommandError::new("UPDATE_RESTART_FAILED", error, true)
}

#[cfg(target_os = "macos")]
fn reopen_after_exit(
    bundle: &std::path::Path,
    args: impl IntoIterator<Item = impl AsRef<std::ffi::OsStr>>,
) -> std::io::Result<()> {
    use std::{
        os::unix::process::CommandExt,
        process::{Command, Stdio},
    };

    Command::new("/bin/sh")
        .args([
            "-c",
            r#"
            parent_pid=$1
            shift
            remaining_checks=300
            while kill -0 "$parent_pid" 2>/dev/null; do
                [ "$remaining_checks" -gt 0 ] || exit 1
                remaining_checks=$((remaining_checks - 1))
                /bin/sleep 0.1
            done
            exec /usr/bin/open "$@"
        "#,
            "siming-update-restart",
        ])
        .arg(std::process::id().to_string())
        .arg(bundle)
        .arg("--args")
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .process_group(0)
        .spawn()?;
    Ok(())
}
