import { useEffect, useState, type ChangeEvent } from 'react';
import { db } from '../../db/database';
import { clearAllData, downloadJson, exportBackup, restoreBackup, validateBackup } from '../../db/backup';
import { mergeDuplicateCards } from '../../db/library';
import { shareBackupFile, syncWithGist } from '../../db/sync';
import { loadSettings, saveSettings, type AppSettings } from '../../model/settings';
import { getChineseVoices, isSpeechSupported, speakChinese, type ChineseVoice } from '../../tts/speech';

/** Widok 10: ustawienia wymowy (TTS), auto-uzupełniania, synchronizacja komputer ↔ telefon, kopia zapasowa. */
export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [voices, setVoices] = useState<ChineseVoice[]>([]);
  const [status, setStatus] = useState('');
  const [syncBusy, setSyncBusy] = useState(false);
  const [clearConfirm, setClearConfirm] = useState('');

  useEffect(() => {
    function refreshVoices() {
      setVoices(getChineseVoices());
    }
    refreshVoices();
    if (isSpeechSupported()) {
      window.speechSynthesis.addEventListener('voiceschanged', refreshVoices);
      return () => window.speechSynthesis.removeEventListener('voiceschanged', refreshVoices);
    }
  }, []);

  function updateSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]) {
    const next = { ...settings, [key]: value };
    setSettings(next);
    saveSettings(next);
  }

  async function handleSyncNow() {
    setSyncBusy(true);
    setStatus('Synchronizowanie z prywatnym GitHub Gist…');
    try {
      const res = await syncWithGist(db, settings.syncToken, settings.syncGistId);
      const next: AppSettings = { ...settings, syncGistId: res.gistId, lastSyncedAt: res.syncedAt };
      setSettings(next);
      saveSettings(next);
      setStatus(`Zsynchronizowano (${res.words} słów, ${res.sentences} zdań, ${res.decks} zestawów). ID Gista zapisane.`);
    } catch (err) {
      setStatus(`Błąd synchronizacji: ${(err as Error).message}`);
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleCopyGistId() {
    if (!settings.syncGistId) return;
    await navigator.clipboard?.writeText(settings.syncGistId);
    setStatus('Skopiowano ID Gista — wklej je na telefonie razem z tokenem.');
  }

  async function handleShare() {
    try {
      const res = await shareBackupFile(db);
      setStatus(res === 'shared' ? 'Udostępniono kopię zapasową.' : 'Pobrano plik kopii zapasowej.');
    } catch {
      // anulowano okno udostępniania
    }
  }

  async function handleExport() {
    const data = await exportBackup(db);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadJson(data, `fiszki-chinski-kopia-${stamp}.json`);
    setStatus(`Wyeksportowano kopię: ${data.words.length} słów, ${data.sentences.length} zdań, ${data.decks.length} zestawów.`);
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>, mode: 'merge' | 'replace') {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as unknown;
      const backup = validateBackup(parsed);
      if (mode === 'replace') {
        if (!window.confirm(`Zastąpić CAŁĄ obecną bibliotekę kopią (${backup.words.length} słów, ${backup.sentences.length} zdań)?`)) return;
      }
      const res = await restoreBackup(db, backup, mode);
      setStatus(`Odtworzono kopię (${mode === 'replace' ? 'zastąpienie' : 'scalenie'}): ${res.words} słów, ${res.sentences} zdań.`);
    } catch (err) {
      setStatus(`Błąd kopii zapasowej: ${(err as Error).message}`);
    }
  }

  async function handleMergeAllDuplicates() {
    const res = await mergeDuplicateCards(db);
    const total = res.removedWordDuplicates + res.removedSentenceDuplicates;
    if (total === 0) {
      setStatus('Brak zduplikowanych słów ani zdań w bibliotece.');
      return;
    }
    setStatus(
      `Scalono duplikaty: usunięto ${res.removedWordDuplicates} powtórzonych słów i ${res.removedSentenceDuplicates} powtórzonych zdań (znaczenia, relacje i postępy połączone).`,
    );
    if (settings.syncAuto && settings.syncToken.trim() && navigator.onLine) {
      void syncWithGist(db, settings.syncToken, settings.syncGistId)
        .then((syncRes) => {
          const next: AppSettings = { ...settings, syncGistId: syncRes.gistId, lastSyncedAt: syncRes.syncedAt };
          setSettings(next);
          saveSettings(next);
        })
        .catch(() => {});
    }
  }

  async function handleClearLibrary() {
    if (clearConfirm.trim().toUpperCase() !== 'USUŃ') return;
    await clearAllData(db);
    setClearConfirm('');
    setStatus('Wyczyszczono całą bibliotekę.');
  }

  const selectedVoice = voices.find((v) => v.voiceURI === settings.ttsVoiceURI);

  return (
    <section>
      <h1>Ustawienia</h1>
      {status && <p className="notice" role="status">{status}</p>}

      <div className="card form">
        <h2>Synchronizacja (komputer ↔ telefon)</h2>
        <p className="muted small">
          Darmowa, prywatna synchronizacja przez <strong>sekretny GitHub Gist</strong>.
          Wystarczy wkleić <strong>sam Token GitHub</strong> (z uprawnieniem <code>gist</code>) na komputerze i telefonie — aplikacja sama odnajdzie Twój plik synchronizacji.{' '}
          <a
            href="https://github.com/settings/tokens/new?scopes=gist&description=Fiszki+Chinski"
            target="_blank"
            rel="noreferrer"
          >
            Wygeneruj token na GitHub ↗
          </a>
        </p>
        <label>Token GitHub (zakres: gist)
          <input
            type="password"
            placeholder="ghp_..."
            value={settings.syncToken}
            onChange={(e) => updateSetting('syncToken', e.target.value)}
            autoComplete="off"
          />
        </label>
        <label>ID Gista (opcjonalne — wykrywane automatycznie)
          <div className="input-with-action">
            <input
              className="grow"
              placeholder="wykryje się samo po kliknięciu Synchronizuj"
              value={settings.syncGistId}
              onChange={(e) => updateSetting('syncGistId', e.target.value)}
            />
            {settings.syncGistId && (
              <button className="btn small" type="button" onClick={() => void handleCopyGistId()}>
                Kopiuj ID
              </button>
            )}
          </div>
        </label>
        <label className="chip-check">
          <input
            type="checkbox"
            checked={settings.syncAuto}
            onChange={(e) => updateSetting('syncAuto', e.target.checked)}
          />
          <span>Synchronizuj automatycznie przy otwarciu aplikacji</span>
        </label>
        {settings.lastSyncedAt && (
          <p className="small muted">
            Ostatnia synchronizacja: {new Date(settings.lastSyncedAt).toLocaleString('pl-PL')}
          </p>
        )}
        <div className="actions">
          <button
            className="btn primary"
            type="button"
            disabled={syncBusy || !settings.syncToken.trim()}
            onClick={() => void handleSyncNow()}
          >
            {syncBusy ? 'Synchronizuję…' : 'Synchronizuj teraz'}
          </button>
          <button className="btn" type="button" onClick={() => void handleShare()}>
            Udostępnij plik na telefon
          </button>
        </div>
        {status && <p className={status.startsWith('Błąd') ? 'notice warn small' : 'notice small'} role="status">{status}</p>}
      </div>

      <div className="card form">
        <h2>Automatyczne uzupełnianie po wpisaniu hanzi</h2>
        <label className="chip-check">
          <input
            type="checkbox"
            checked={settings.autoFillOffline}
            onChange={(e) => updateSetting('autoFillOffline', e.target.checked)}
          />
          <span>Pinyin, poziom HSK i tematy (offline, słownik 11 470 haseł)</span>
        </label>
        <label className="chip-check">
          <input
            type="checkbox"
            checked={settings.autoFillOnline}
            onChange={(e) => updateSetting('autoFillOnline', e.target.checked)}
          />
          <span>Tłumaczenie znaczeń i zdań na polski (wymaga internetu — MyMemory API)</span>
        </label>
      </div>

      <div className="card form">
        <h2>Wymowa chińska (TTS)</h2>
        {!isSpeechSupported() ? (
          <p className="error small">Twoja przeglądarka nie obsługuje Web Speech API.</p>
        ) : (
          <>
            <label>Głos chiński (zh-CN)
              <select value={settings.ttsVoiceURI} onChange={(e) => updateSetting('ttsVoiceURI', e.target.value)}>
                <option value="">Automatyczny (preferuj lokalny zh-CN)</option>
                {voices.map((v) => (
                  <option key={v.voiceURI} value={v.voiceURI}>
                    {v.name} ({v.lang}) — {v.isLocal ? 'offline' : 'wymaga internetu'}
                  </option>
                ))}
              </select>
            </label>
            {voices.length === 0 && (
              <p className="notice warn small">
                Nie wykryto zainstalowanego głosu chińskiego w tej przeglądarce. W Windows 10/11 dodaj pakiet języka „Chiński (uproszczony)” w Ustawieniach systemu.
              </p>
            )}
            {selectedVoice && !selectedVoice.isLocal && (
              <p className="notice warn small">Wybrany głos wymaga połączenia z internetem.</p>
            )}
            <label className="chip-check">
              <input
                type="checkbox"
                checked={settings.ttsAutoPlay}
                onChange={(e) => updateSetting('ttsAutoPlay', e.target.checked)}
              />
              <span>Automatycznie odtwarzaj dźwięk po wyświetleniu fiszki</span>
            </label>
            <label className="chip-check">
              <input
                type="checkbox"
                checked={settings.showStudyButtons}
                onChange={(e) => updateSetting('showStudyButtons', e.target.checked)}
              />
              <span>Pokaż przyciski „Nie umiem / Umiem” pod kartą (domyślnie czyste przesuwanie jak w Quizlet)</span>
            </label>
            <label>Tempo mowy: {settings.ttsRate.toFixed(2)}×
              <input
                type="range"
                min={0.5}
                max={1.4}
                step={0.05}
                value={settings.ttsRate}
                onChange={(e) => updateSetting('ttsRate', Number(e.target.value))}
              />
            </label>
            <div className="actions">
              <button
                className="btn small"
                type="button"
                onClick={() => {
                  const r = speakChinese('你好，我正在学中文。', { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
                  if (!r.ok) setStatus(r.error ?? 'Błąd TTS.');
                }}
              >
                Testuj wymowę
              </button>
            </div>
          </>
        )}
      </div>

      <div className="card form">
        <h2>Porządki w bibliotece</h2>
        <p className="muted small">
          Jeśli w talii z Anki występowały powtórzone fiszki słów lub zdań, możesz scalić je jednym kliknięciem — aplikacja połączy ich znaczenia, przypisane zdania, zestawy i postęp nauki.
        </p>
        <div className="actions">
          <button className="btn primary" type="button" onClick={() => void handleMergeAllDuplicates()}>
            Scal zduplikowane słowa i zdania
          </button>
        </div>
      </div>

      <div className="card form">
        <h2>Kopia zapasowa (JSON)</h2>
        <p className="muted small">
          Dane są przechowywane lokalnie w tej przeglądarce. Token synchronizacji nie jest zapisywany w pliku kopii.
        </p>
        <div className="actions">
          <button className="btn primary" type="button" onClick={() => void handleExport()}>
            Pobierz kopię zapasową
          </button>
        </div>
        <label>Przywróć kopię (scal z obecnymi danymi)
          <input type="file" accept=".json" onChange={(e) => void handleImportBackup(e, 'merge')} />
        </label>
        <label>Przywróć kopię (ZASTĄP całą bibliotekę)
          <input type="file" accept=".json" onChange={(e) => void handleImportBackup(e, 'replace')} />
        </label>
      </div>

      <div className="card danger-zone form">
        <h2>Strefa zagrożenia</h2>
        <p className="small muted">
          Aby usunąć całą bibliotekę (słowa, zdania, zestawy i postępy), wpisz poniżej słowo <strong>USUŃ</strong>.
        </p>
        <div className="form-row">
          <input
            placeholder="Wpisz: USUŃ"
            value={clearConfirm}
            onChange={(e) => setClearConfirm(e.target.value)}
          />
          <button
            className="btn danger"
            type="button"
            disabled={clearConfirm.trim().toUpperCase() !== 'USUŃ'}
            onClick={() => void handleClearLibrary()}
          >
            Wyczyść całą bibliotekę
          </button>
        </div>
      </div>
    </section>
  );
}
