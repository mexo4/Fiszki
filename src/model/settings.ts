/**
 * USTAWIENIA APLIKACJI (zapisywane w localStorage).
 * Osobno od bazy fiszek, bo to preferencje tego konkretnego urządzenia.
 */

export interface AppSettings {
  ttsVoiceURI: string; // pusty = automatyczny wybór głosu zh-CN
  ttsRate: number; // 0.5 – 1.5
  autoFillOffline: boolean; // pinyin + HSK + słownik HSK po wpisaniu hanzi
  autoFillOnline: boolean; // tłumaczenie na polski przez MyMemory (wymaga internetu)
}

const STORAGE_KEY = 'fiszki-chinski:settings';

export const DEFAULT_SETTINGS: AppSettings = {
  ttsVoiceURI: '',
  ttsRate: 0.9,
  autoFillOffline: true,
  autoFillOnline: true,
};

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    return {
      ttsVoiceURI: typeof parsed.ttsVoiceURI === 'string' ? parsed.ttsVoiceURI : DEFAULT_SETTINGS.ttsVoiceURI,
      ttsRate: typeof parsed.ttsRate === 'number' && parsed.ttsRate >= 0.5 && parsed.ttsRate <= 1.5
        ? parsed.ttsRate
        : DEFAULT_SETTINGS.ttsRate,
      autoFillOffline: typeof parsed.autoFillOffline === 'boolean' ? parsed.autoFillOffline : DEFAULT_SETTINGS.autoFillOffline,
      autoFillOnline: typeof parsed.autoFillOnline === 'boolean' ? parsed.autoFillOnline : DEFAULT_SETTINGS.autoFillOnline,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignorujemy np. tryb prywatny z zablokowanym localStorage
  }
}
