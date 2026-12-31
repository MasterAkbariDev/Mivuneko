use crate::{groq::system_prompt, sse, Message};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRouterConfig {
    pub key: String,
    #[serde(default)]
    pub proxy: String,
    #[serde(default)]
    pub model: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRouterStatus {
    pub configured: bool,
    pub model: String,
    pub proxy_enabled: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenRouterModel {
    pub id: String,
    pub name: String,
    pub context_length: u64,
    pub vision: bool,
    pub files: bool,
    pub tools: bool,
    pub thinking: bool,
    pub free: bool,
}

pub struct OpenRouterService {
    config: Mutex<Option<OpenRouterConfig>>,
    requests: Mutex<HashMap<String, tokio::sync::watch::Sender<bool>>>,
    cancelled: Mutex<HashMap<String, Instant>>,
}

impl Default for OpenRouterService {
    fn default() -> Self {
        let key = std::env::var("OPENROUTER_API_KEY")
            .ok()
            .filter(|k| !k.trim().is_empty());
        let proxy = std::env::var("MIVUNEKO_PROXY").unwrap_or_default();
        let model = std::env::var("MIVUNEKO_OPENROUTER_MODEL").unwrap_or_default();
        Self {
            config: Mutex::new(key.map(|key| OpenRouterConfig { key, proxy, model })),
            requests: Mutex::new(HashMap::new()),
            cancelled: Mutex::new(HashMap::new()),
        }
    }
}

fn build_client(proxy: &str) -> Result<reqwest::Client, String> {
    let mut builder = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(60));
    if !proxy.trim().is_empty() {
        let url = reqwest::Url::parse(proxy.trim()).map_err(|_| "Invalid proxy URL")?;
        if !["http", "https", "socks5", "socks5h"].contains(&url.scheme())
            || url.host_str().is_none()
            || url.query().is_some()
            || url.fragment().is_some()
            || !["", "/"].contains(&url.path())
        {
            return Err("Invalid proxy URL".into());
        }
        builder = builder.proxy(reqwest::Proxy::all(proxy.trim()).map_err(|_| "Invalid proxy")?);
    }
    builder
        .build()
        .map_err(|_| "Unable to configure OpenRouter transport".into())
}

pub async fn fetch_models(proxy: &str, key: Option<&str>) -> Result<Vec<OpenRouterModel>, String> {
    let client = build_client(proxy)?;
    let mut req = client
        .get("https://openrouter.ai/api/v1/models")
        .header(
            "HTTP-Referer",
            "https://github.com/MasterAkbariDev/Mivuneko",
        )
        .header("X-Title", "Mivuneko");
    if let Some(k) = key.filter(|k| !k.trim().is_empty()) {
        req = req.bearer_auth(k.trim());
    }
    let response = req
        .send()
        .await
        .map_err(|_| "Could not fetch OpenRouter models. Check network or proxy.")?;
    if !response.status().is_success() {
        return Err(format!("OpenRouter returned HTTP {}", response.status()));
    }
    let body: Value = response
        .json()
        .await
        .map_err(|_| "Invalid OpenRouter model list")?;
    let mut items = Vec::new();
    for entry in body["data"].as_array().into_iter().flatten() {
        let Some(id) = entry["id"].as_str().filter(|s| !s.is_empty()) else {
            continue;
        };
        let modalities = entry
            .pointer("/architecture/input_modalities")
            .and_then(Value::as_array);
        let params = entry["supported_parameters"].as_array();
        let prompt_free = entry
            .pointer("/pricing/prompt")
            .and_then(Value::as_str)
            .is_some_and(|p| p == "0" || p == "0.0");
        let completion_free = entry
            .pointer("/pricing/completion")
            .and_then(Value::as_str)
            .is_some_and(|p| p == "0" || p == "0.0");
        items.push(OpenRouterModel {
            id: id.to_owned(),
            name: entry["name"].as_str().unwrap_or(id).to_owned(),
            context_length: entry["context_length"].as_u64().unwrap_or(0),
            vision: modalities.is_some_and(|m| m.iter().any(|v| v == "image")),
            files: modalities.is_some_and(|m| m.iter().any(|v| v == "file")),
            tools: params.is_some_and(|p| p.iter().any(|v| v == "tools")),
            thinking: params.is_some_and(|p| {
                p.iter()
                    .any(|v| v == "reasoning" || v == "include_reasoning")
            }),
            free: prompt_free && completion_free,
        });
    }
    Ok(items)
}

impl OpenRouterService {
    pub fn configure(&self, mut cfg: OpenRouterConfig) -> Result<OpenRouterStatus, String> {
        cfg.key = cfg.key.trim().to_owned();
        cfg.proxy = cfg.proxy.trim().to_owned();
        cfg.model = cfg.model.trim().to_owned();
        if cfg.key.len() < 10
            || cfg.key.len() > 4096
            || !cfg.key.bytes().all(|b| b.is_ascii_graphic())
        {
            return Err("Enter a valid OpenRouter API key".into());
        }
        let _ = build_client(&cfg.proxy)?;
        let status = OpenRouterStatus {
            configured: true,
            model: cfg.model.clone(),
            proxy_enabled: !cfg.proxy.is_empty(),
        };
        *self
            .config
            .lock()
            .map_err(|_| "OpenRouter config unavailable")? = Some(cfg);
        Ok(status)
    }

    pub fn clear(&self) {
        if let Ok(mut cfg) = self.config.lock() {
            *cfg = None;
        }
    }

    pub fn status(&self) -> OpenRouterStatus {
        match self.config.lock().ok().and_then(|c| c.clone()) {
            Some(c) => OpenRouterStatus {
                configured: true,
                model: c.model,
                proxy_enabled: !c.proxy.is_empty(),
            },
            None => OpenRouterStatus {
                configured: false,
                model: String::new(),
                proxy_enabled: false,
            },
        }
    }

    pub fn proxy_and_key(&self) -> (String, Option<String>) {
        self.config
            .lock()
            .ok()
            .and_then(|c| c.clone())
            .map(|c| (c.proxy, Some(c.key)))
            .unwrap_or_default()
    }

    pub fn cancel(&self, id: &str) {
        if id.is_empty() || id.len() > 100 {
            return;
        }
        if let Ok(mut cancelled) = self.cancelled.lock() {
            cancelled.retain(|_, at| at.elapsed() < Duration::from_secs(120));
            if cancelled.len() < 128 {
                cancelled.insert(id.to_owned(), Instant::now());
            }
        }
        if let Ok(requests) = self.requests.lock() {
            if let Some(tx) = requests.get(id) {
                let _ = tx.send(true);
            }
        }
    }

    pub async fn chat(
        &self,
        id: String,
        model_override: Option<String>,
        messages: Vec<Message>,
        mode: String,
        progress: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Result<String, String> {
        if id.is_empty()
            || id.len() > 100
            || !["Chat", "Assist", "Creative", "Autonomous"].contains(&mode.as_str())
            || messages.is_empty()
            || messages.len() > 32
        {
            return Err("Invalid OpenRouter conversation".into());
        }
        let cfg = self
            .config
            .lock()
            .map_err(|_| "OpenRouter config unavailable")?
            .clone()
            .ok_or("Configure your OpenRouter API key in Settings → Connections")?;
        let model = model_override
            .map(|m| m.trim().to_owned())
            .filter(|m| !m.is_empty())
            .or_else(|| (!cfg.model.is_empty()).then_some(cfg.model.clone()))
            .unwrap_or_else(|| "openrouter/auto".into());
        let (tx, mut rx) = tokio::sync::watch::channel(false);
        {
            let mut cancelled = self
                .cancelled
                .lock()
                .map_err(|_| "Cancellation unavailable")?;
            if cancelled.remove(&id).is_some() {
                return Err("Cancelled".into());
            }
            let mut requests = self.requests.lock().map_err(|_| "Requests unavailable")?;
            if requests.len() >= 8 || requests.contains_key(&id) {
                return Err("Too many requests or duplicate request ID".into());
            }
            requests.insert(id.clone(), tx);
        }
        let result = tokio::select! {
            _ = rx.changed() => Err("Cancelled".into()),
            result = post_openrouter(&cfg.key, &cfg.proxy, &model, messages, &mode, progress) => result,
        };
        if let Ok(mut requests) = self.requests.lock() {
            requests.remove(&id);
        }
        result
    }
}

async fn post_openrouter(
    key: &str,
    proxy: &str,
    model: &str,
    messages: Vec<Message>,
    mode: &str,
    progress: Arc<dyn Fn(String) + Send + Sync>,
) -> Result<String, String> {
    let client = build_client(proxy)?;
    let mut input = vec![json!({"role":"system","content":system_prompt(mode)})];
    input.extend(
        messages
            .iter()
            .map(|m| json!({"role": m.role, "content": m.content})),
    );
    let mut response = client
        .post("https://openrouter.ai/api/v1/chat/completions")
        .bearer_auth(key)
        .header(
            "HTTP-Referer",
            "https://github.com/MasterAkbariDev/Mivuneko",
        )
        .header("X-Title", "Mivuneko")
        .json(&json!({
            "model": model,
            "messages": input,
            "stream": true,
            "max_tokens": 1200,
        }))
        .send()
        .await
        .map_err(|_| "OpenRouter connection failed. Check network or proxy.")?;
    let code = response.status().as_u16();
    if !response.status().is_success() {
        return Err(format!(
            "OpenRouter returned HTTP {code}. Check your API key, selected model and credits."
        ));
    }
    let mut decoder = sse::Decoder::default();
    let mut text = String::new();
    let mut done = false;
    while let Some(chunk) = response
        .chunk()
        .await
        .map_err(|_| "OpenRouter stream interrupted")?
    {
        for event in decoder.push(&chunk)? {
            consume_event(&event, &mut text, &mut done, &progress)?;
        }
    }
    for event in decoder.finish()? {
        consume_event(&event, &mut text, &mut done, &progress)?;
    }
    if text.trim().is_empty() {
        return Err("OpenRouter returned an empty reply".into());
    }
    Ok(text)
}

fn consume_event(
    event: &str,
    text: &mut String,
    done: &mut bool,
    progress: &Arc<dyn Fn(String) + Send + Sync>,
) -> Result<(), String> {
    if event == "[DONE]" {
        *done = true;
        return Ok(());
    }
    let value: Value = serde_json::from_str(event).map_err(|_| "Malformed OpenRouter stream")?;
    if let Some(err) = value.pointer("/error/message").and_then(Value::as_str) {
        return Err(err.to_owned());
    }
    if let Some(delta) = value
        .pointer("/choices/0/delta/content")
        .and_then(Value::as_str)
    {
        if text.len() + delta.len() > 32000 {
            return Err("OpenRouter text too large".into());
        }
        text.push_str(delta);
        progress(delta.to_string());
    }
    Ok(())
}
