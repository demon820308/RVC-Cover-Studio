use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

use crate::AppState;

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let show_item = MenuItem::with_id(app, "show", "打开工作台 / Open Studio", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let launcher_label = if cfg!(windows) {
        "环境与设置 / Setup && Settings"
    } else {
        "环境与设置 / Setup & Settings"
    };
    let launcher_item = MenuItem::with_id(app, "launcher", launcher_label, true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "quit", "彻底退出并释放显存 / Quit", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let menu = Menu::with_items(app, &[&show_item, &launcher_item, &quit_item])
        .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::new().menu(&menu).tooltip("YoYo RVC Studio");
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "show" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "launcher" => {
                if let Some(state) = app.try_state::<AppState>() {
                    *state.stay_in_launcher.lock().unwrap() = true;
                }
                if let Some(win) = app.get_webview_window("main") {
                    let launcher_url = if cfg!(windows) {
                        "http://tauri.localhost/"
                    } else {
                        "tauri://localhost/"
                    };
                    if let Ok(url) = launcher_url.parse() {
                        let _ = win.navigate(url);
                    }
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "quit" => {
                if let Some(state) = app.try_state::<AppState>() {
                    state.supervisor.lock().unwrap().stop();
                }
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, ev| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = ev
            {
                if let Some(win) = tray.app_handle().get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        })
        .build(app)
        .map_err(|e| e.to_string())?;
    Ok(())
}
