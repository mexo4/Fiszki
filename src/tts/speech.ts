/**
 * SYNTEZA MOWY (TTS) – Web Speech API dla języka chińskiego (zh-CN).
 *
 * W Windows 10/11 głosy Microsoft Huihui / Kangkang / Yaoyao działają OFFLINE.
 * W niektórych przeglądarkach głosy „Google 普通话” / „Online (Natural)” mają
 * `localService === false` – wymagają połączenia z internetem.
 */

export interface ChineseVoice {
  voiceURI: string;
  name: string;
  lang: string;
  isLocal: boolean; // true = offline, false = wymaga internetu
}

export function isSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function getChineseVoices(): ChineseVoice[] {
  if (!isSpeechSupported()) return [];
  const all = window.speechSynthesis.getVoices();
  const zh = all.filter((v) => /^zh([-_]|$)/i.test(v.lang) || /chinese|mandarin|普通话|中文|huihui|yaoyao|kangkang|tingting/i.test(v.name));
  // Preferujemy zh-CN (mandaryński uproszczony), następnie lokalne (offline).
  zh.sort((a, b) => {
    const aCn = /^zh[-_]cn/i.test(a.lang) ? 0 : 1;
    const bCn = /^zh[-_]cn/i.test(b.lang) ? 0 : 1;
    if (aCn !== bCn) return aCn - bCn;
    if (a.localService !== b.localService) return a.localService ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return zh.map((v) => ({
    voiceURI: v.voiceURI,
    name: v.name,
    lang: v.lang,
    isLocal: v.localService,
  }));
}

export function stopSpeech(): void {
  if (isSpeechSupported()) {
    window.speechSynthesis.cancel();
  }
}

export interface SpeakResult {
  ok: boolean;
  error?: string;
  usedOnlineVoice?: boolean;
}

export function speakChinese(text: string, options: { voiceURI?: string; rate?: number } = {}): SpeakResult {
  const clean = text.trim();
  if (!clean) return { ok: false, error: 'Brak tekstu do odtworzenia.' };
  if (!isSpeechSupported()) {
    return { ok: false, error: 'Ta przeglądarka nie obsługuje syntezy mowy (Web Speech API).' };
  }

  const synth = window.speechSynthesis;
  const all = synth.getVoices();
  const zhVoices = getChineseVoices();
  const preferred =
    (options.voiceURI ? all.find((v) => v.voiceURI === options.voiceURI) : undefined) ??
    (zhVoices[0] ? all.find((v) => v.voiceURI === zhVoices[0].voiceURI) : undefined);

  if (!preferred && all.length > 0 && zhVoices.length === 0) {
    return {
      ok: false,
      error: 'Brak zainstalowanego głosu chińskiego (zh-CN) w systemie lub przeglądarce.',
    };
  }

  synth.cancel();
  const utter = new SpeechSynthesisUtterance(clean);
  utter.lang = preferred?.lang || 'zh-CN';
  if (preferred) utter.voice = preferred;
  utter.rate = options.rate ?? 0.9;
  synth.speak(utter);

  return { ok: true, usedOnlineVoice: preferred ? !preferred.localService : undefined };
}
