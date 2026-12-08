//! Non-sensitive app preferences (plain JSON). Never contains note content.

use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Serialize, Deserialize, Clone)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub theme: String,
    pub accent: String,
    pub font_size: u32,
    pub editor_width: String,
    pub font: String,
    pub mica: bool,
    pub auto_lock_minutes: u32,
    pub lock_on_minimize: bool,
    pub close_to_tray: bool,
    pub capture_hotkey: String,
    pub spellcheck: bool,
    pub list_view: String,
    pub sort: String,
    pub sidebar_collapsed: bool,
    pub show_graph_hierarchy: bool,
    pub onboarding_done: bool,
}

impl Default for Config {
    fn default() -> Self {
        Config {
            theme: "system".into(),
            accent: "violet".into(),
            font_size: 16,
            editor_width: "normal".into(),
            font: "sans".into(),
            mica: true,
            auto_lock_minutes: 10,
            lock_on_minimize: false,
            close_to_tray: true,
            capture_hotkey: "Ctrl+Alt+J".into(),
            spellcheck: true,
            list_view: "list".into(),
            sort: "updated".into(),
            sidebar_collapsed: false,
            show_graph_hierarchy: true,
            onboarding_done: false,
        }
    }
}

impl Config {
    pub fn load(path: &Path) -> Config {
        std::fs::read(path)
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    pub fn save(&self, path: &Path) -> Result<(), String> {
        let json = serde_json::to_vec_pretty(self).map_err(|e| e.to_string())?;
        crate::vault::write_atomic(path, &json).map_err(|e| e.to_string())
    }

    /// Merges a partial JSON object into the config, keeping values in range.
    pub fn merge(&self, patch: &serde_json::Value) -> Result<Config, String> {
        let mut cur = serde_json::to_value(self).map_err(|e| e.to_string())?;
        let (Some(obj), Some(p)) = (cur.as_object_mut(), patch.as_object()) else {
            return Err("Invalid settings".into());
        };
        for (k, v) in p {
            if obj.contains_key(k) {
                obj.insert(k.clone(), v.clone());
            }
        }
        let mut c: Config = serde_json::from_value(cur).map_err(|_| "Invalid settings".to_string())?;
        c.font_size = c.font_size.clamp(12, 24);
        c.auto_lock_minutes = c.auto_lock_minutes.min(24 * 60);
        Ok(c)
    }
}
