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
        # Distinguish Persian-specific characters (پ چ ژ گ ی ک) and common Persian words from Arabic.
        if PERSIAN_HINTS.search(text) or preferred_lang == "fa":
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

def strip_id3v2(data: bytes) -> bytes:
    """Strip an ID3v2 header if present so concatenated MPEG frames decode cleanly."""
    if len(data) >= 10 and data[:3] == b"ID3":
        size = (
            ((data[6] & 0x7F) << 21)
            | ((data[7] & 0x7F) << 14)
            | ((data[8] & 0x7F) << 7)
            | (data[9] & 0x7F)
        )
        end = 10 + size
        if end < len(data):
            return data[end:]
    return data

def char_script(ch: str) -> str:
    code = ord(ch)
    if (0x0600 <= code <= 0x06FF) or (0x0750 <= code <= 0x077F) or (0x08A0 <= code <= 0x08FF):
        return "arabic"
    if 0x3040 <= code <= 0x30FF:
        return "ja"
    if 0xAC00 <= code <= 0xD7AF:
        return "ko"
    if 0x4E00 <= code <= 0x9FFF:
        return "zh"
    if 0x0400 <= code <= 0x04FF:
        return "ru"
    if 0x0900 <= code <= 0x097F:
        return "hi"
    if ch.isalpha():
        return "latin"
    return ""

PERSIAN_HINTS = re.compile(
    r"[\u067E\u0686\u0698\u06AF\u06CC\u06A9\u06F0-\u06F9\u200C]"
    r"|(?:^|[\s\u060C.!?,])(است|هست|هستم|هستید|شما|من|برام|چطور|خوب|خوبم|ممنون|برای|می|نیست|دارم|داری|باشه|بله|نه)(?:$|[\s\u060C.!?,])"
)

def voice_for_script(script: str, segment: str, character: str, preferred_lang: str = "") -> str:
    if script == "arabic":
        if PERSIAN_HINTS.search(segment) or preferred_lang == "fa":
            return "fa-IR-DilaraNeural"
        return "ar-SA-ZariyahNeural"
    if script == "ja":
        return "ja-JP-NanamiNeural"
    if script == "ko":
        return "ko-KR-SunHiNeural"
    if script == "zh":
        return "zh-CN-XiaoxiaoNeural"
    if script == "ru":
        return "ru-RU-SvetlanaNeural"
    if script == "hi":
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

def split_by_voice(text: str, character: str, preferred_lang: str = "") -> list[tuple[str, str]]:
    """Split mixed-language text into contiguous voice-homogeneous segments."""
    chunks: list[tuple[str, str]] = []
    cur_script = ""
    cur_buf: list[str] = []
    for ch in text:
        sc = char_script(ch)
        if sc and sc != cur_script:
            if cur_script and cur_buf:
                chunks.append((cur_script, "".join(cur_buf)))
                cur_buf = []
            elif cur_buf:
                # Attach leading punctuation/spaces to the first real script.
                pass
            cur_script = sc
        cur_buf.append(ch)
    if cur_buf:
        if cur_script:
            chunks.append((cur_script, "".join(cur_buf)))
        else:
            return [(pick_voice(text, character, preferred_lang), text)]

    merged: list[tuple[str, str]] = []
    for sc, seg in chunks:
        # Avoid speaking pure Arabic vs Persian mismatch when a Persian reply uses common Arabic letters.
        voice = voice_for_script(
            sc,
            seg if not PERSIAN_HINTS.search(text) else text,
            character,
            preferred_lang,
        )
        cleaned = seg.strip()
        if not cleaned or not any(ch.isalnum() for ch in cleaned):
            if merged:
                prev_voice, prev_text = merged[-1]
                merged[-1] = (prev_voice, prev_text + seg)
            continue
        if merged and merged[-1][0] == voice:
            prev_voice, prev_text = merged[-1]
            merged[-1] = (prev_voice, prev_text + seg)
        else:
            merged.append((voice, cleaned))
    if not merged:
        return [(pick_voice(text, character, preferred_lang), text)]
    return merged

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
    character = req.get("character", "luna")
    preferred_lang = req.get("language", "")
    # Keep prosody natural and human — avoid extreme rate/pitch shifts that sound robotic.
    rate = clamp_signed(req.get("rate", "+0%"), -10, 12, "%")
    pitch = clamp_signed(req.get("pitch", "+0Hz"), -8, 12, "Hz")
    segments = split_by_voice(text, character, preferred_lang)
    async def synth_one(seg_voice: str, seg_text: str) -> bytes:
        communicate = edge_tts.Communicate(seg_text, voice=seg_voice, rate=rate, pitch=pitch)
        seg_buf = bytearray()
        async for chunk in communicate.stream():
            if chunk.get("type") == "audio":
                seg_buf.extend(chunk["data"])
        return strip_id3v2(bytes(seg_buf)) if seg_buf else b""

    results = await asyncio.gather(*(synth_one(v, s) for v, s in segments))
    buf = bytearray()
    used_voices: list[str] = []
    for (seg_voice, _), data in zip(segments, results):
        if data:
            buf.extend(data)
            if seg_voice not in used_voices:
                used_voices.append(seg_voice)
    if not buf:
        raise RuntimeError("No audio returned from neural TTS")
    return {
        "audio": base64.b64encode(bytes(buf)).decode("ascii"),
        "voice": "+".join(used_voices),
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
