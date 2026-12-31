"""Fast multilingual neural TTS helper using edge-tts.
Reads one JSON object on stdin and prints one JSON object on stdout.
Automatically selects the matching language voice (Persian, Arabic, Japanese, Korean,
Chinese, Russian, Turkish, European languages, English) and applies live prosody
rate/pitch computed by Mivuneko's Rust companion emotion engine.
"""
import asyncio
import base64
import json
import re
import sys

CHAR_EN_VOICES = {
    "luna": "en-US-AvaMultilingualNeural",
    "haru": "en-US-AriaNeural",
    "miku": "en-US-EmmaMultilingualNeural",
    "kitsune": "en-US-AnaNeural",
    "stella": "en-GB-SoniaNeural",
    "teto": "en-US-JennyNeural",
    "neru": "en-AU-NatashaNeural",
    "snow": "en-US-MichelleNeural",
    "silver": "en-GB-LibbyNeural",
    "azure": "en-US-AvaNeural",
    "goth": "en-IE-EmilyNeural",
    "mochi": "en-US-AnaNeural",
}

def pick_voice(text: str, character: str, preferred_lang: str = "") -> str:
    # Detect actual script of the reply so Persian/Arabic/Japanese/etc. always speak natively.
    if re.search(r"[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]", text):
        # Distinguish Persian-specific characters (پ چ ژ گ ی ک) from Arabic.
        if re.search(r"[\u067E\u0686\u0698\u06AF\u06CC\u06A9\u06F0-\u06F9]", text) or preferred_lang == "fa":
            return "fa-IR-DilaraNeural"
        return "ar-SA-ZariyahNeural"
    if re.search(r"[\u3040-\u30FF]", text):
        return "ja-JP-NanamiNeural"
    if re.search(r"[\uAC00-\uD7AF]", text):
        return "ko-KR-SunHiNeural"
    if re.search(r"[\u4E00-\u9FFF]", text):
        return "zh-CN-XiaoxiaoNeural"
    if re.search(r"[\u0400-\u04FF]", text):
        return "ru-RU-SvetlanaNeural"
    if re.search(r"[\u0900-\u097F]", text):
        return "hi-IN-SwaraNeural"
    if preferred_lang == "ja":
        return "ja-JP-NanamiNeural"
    if preferred_lang == "fr":
        return "fr-FR-DeniseNeural"
    if preferred_lang == "es":
        return "es-ES-ElviraNeural"
    if preferred_lang == "de":
        return "de-DE-KatjaNeural"
    if preferred_lang == "tr":
        return "tr-TR-EmelNeural"
    return CHAR_EN_VOICES.get((character or "luna").lower(), "en-US-AvaMultilingualNeural")

def clamp_signed(value: str, lo: int, hi: int, suffix: str) -> str:
    m = re.match(r"^([+-]?\d{1,2})" + re.escape(suffix) + r"$", str(value or ""))
    if not m:
        return f"+0{suffix}"
    n = max(lo, min(hi, int(m.group(1))))
    return f"{n:+d}{suffix}"

async def synthesize(req: dict) -> dict:
    import edge_tts

    text = (req.get("text") or "").strip()
    # Strip any unpaired UTF-16 surrogates, emojis, and stray curly quotes before UTF-8 encoding.
    text = text.encode("utf-8", "ignore").decode("utf-8")
    text = re.sub(r"[\ud800-\udfff]", "", text)
    text = re.sub(r"[\U0001F000-\U0001FAFF\u2600-\u27BF]+", "", text)
    text = re.sub(r"[\u201c\u201d]+", "", text).strip()
    if not text:
        raise ValueError("Empty text")
    voice = pick_voice(text, req.get("character", "luna"), req.get("language", ""))
    # Keep prosody natural and human — avoid extreme rate/pitch shifts that sound robotic.
    rate = clamp_signed(req.get("rate", "+0%"), -10, 12, "%")
    pitch = clamp_signed(req.get("pitch", "+0Hz"), -8, 12, "Hz")
    communicate = edge_tts.Communicate(text, voice=voice, rate=rate, pitch=pitch)
    buf = bytearray()
    async for chunk in communicate.stream():
        if chunk.get("type") == "audio":
            buf.extend(chunk["data"])
    if not buf:
        raise RuntimeError("No audio returned from neural TTS")
    return {
        "audio": base64.b64encode(bytes(buf)).decode("ascii"),
        "voice": voice,
        "format": "mp3",
    }

def main():
    if "--daemon" in sys.argv:
        # Warm line-delimited stdio worker: keeps edge_tts imported & loop hot across turns.
        loop = asyncio.new_event_loop()
        asyncio.set_event_loop(loop)
        for raw_line in sys.stdin.buffer:
            line = raw_line.decode("utf-8", errors="ignore").strip()
            if not line:
                continue
            try:
                req = json.loads(line)
                result = loop.run_until_complete(synthesize(req))
                payload = {"ok": True, "result": result}
            except Exception as exc:
                payload = {"ok": False, "error": str(exc)[:400]}
            sys.stdout.buffer.write((json.dumps(payload) + "\n").encode("utf-8"))
            sys.stdout.buffer.flush()
        loop.close()
        return

    raw = sys.stdin.buffer.read().decode("utf-8", errors="ignore")
    try:
        req = json.loads(raw)
        result = asyncio.run(synthesize(req))
        sys.stdout.buffer.write((json.dumps({"ok": True, "result": result}) + "\n").encode("utf-8"))
        sys.stdout.buffer.flush()
    except Exception as exc:
        sys.stdout.buffer.write((json.dumps({"ok": False, "error": str(exc)[:400]}) + "\n").encode("utf-8"))
        sys.stdout.buffer.flush()

if __name__ == "__main__":
    main()
