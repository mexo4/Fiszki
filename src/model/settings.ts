/**
 * USTAWIENIA APLIKACJI (zapisywane w localStorage).
 * Osobno od bazy fiszek, bo to preferencje tego konkretnego urządzenia
 * (np. token synchronizacji nigdy nie trafia do eksportu kopii zapasowej!).
 */

export interface AppSettings {
  ttsVoiceURI: string;
  ttsRate: number;
  ttsAutoPlay: boolean; // automatyczne odczytywanie fiszki po wyświetleniu
  showStudyButtons: boolean; // opcjonalne przyciski Nie umiem / Umiem pod kartą (domyślnie false — czysty styl Quizlet)
  autoFillOffline: boolean;
  autoFillOnline: boolean;
  syncToken: string; // opcjonalny token GitHub z uprawnieniem `gist` (tylko lokalnie!)
  syncGistId: string; // ID prywatnego Gista używanego do synchronizacji
  syncAuto: boolean; // czy synchronizować automatycznie przy otwarciu aplikacji
  lastSyncedAt: string | null;
}

const STORAGE_KEY = 'fiszki-chinski:settings';

export const DEFAULT_SETTINGS: AppSettings = {
  ttsVoiceURI: '',
  ttsRate: 0.9,
  ttsAutoPlay: true,
  showStudyButtons: false,
  autoFillOffline: true,
  autoFillOnline: true,
  syncToken: '',
  syncGistId: '',
  syncAuto: true,
  lastSyncedAt: null,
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
      ttsAutoPlay: typeof parsed.ttsAutoPlay === 'boolean' ? parsed.ttsAutoPlay : DEFAULT_SETTINGS.ttsAutoPlay,
      showStudyButtons: typeof parsed.showStudyButtons === 'boolean' ? parsed.showStudyButtons : DEFAULT_SETTINGS.showStudyButtons,
      autoFillOffline: typeof parsed.autoFillOffline === 'boolean' ? parsed.autoFillOffline : DEFAULT_SETTINGS.autoFillOffline,
      autoFillOnline: typeof parsed.autoFillOnline === 'boolean' ? parsed.autoFillOnline : DEFAULT_SETTINGS.autoFillOnline,
      syncToken: typeof parsed.syncToken === 'string' ? parsed.syncToken : DEFAULT_SETTINGS.syncToken,
      syncGistId: typeof parsed.syncGistId === 'string' ? parsed.syncGistId : DEFAULT_SETTINGS.syncGistId,
      syncAuto: typeof parsed.syncAuto === 'boolean' ? parsed.syncAuto : DEFAULT_SETTINGS.syncAuto,
      lastSyncedAt: typeof parsed.lastSyncedAt === 'string' ? parsed.lastSyncedAt : null,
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
