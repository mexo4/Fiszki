import { useState } from 'react';
import { speakChinese } from '../../tts/speech';
import { loadSettings } from '../../model/settings';

interface Props {
  text: string;
  label?: string;
  className?: string;
  title?: string;
}

/**
 * Przycisk odtwarzania chińskiej wymowy (TTS).
 * Działa niezależnie od odwracania fiszki – zatrzymuje propagację kliknięcia.
 */
export function SpeakButton({ text, label = 'Wymowa', className = 'btn small', title }: Props) {
  const [error, setError] = useState('');

  function handleClick(e: React.MouseEvent) {
    e.stopPropagation();
    const settings = loadSettings();
    const result = speakChinese(text, { voiceURI: settings.ttsVoiceURI, rate: settings.ttsRate });
    if (!result.ok) {
      setError(result.error ?? 'Nie udało się odtworzyć wymowy.');
    } else {
      setError('');
    }
  }

  return (
    <span className="speak-wrap">
      <button
        type="button"
        className={className}
        onClick={handleClick}
        disabled={!text.trim()}
        title={title ?? `Odtwórz wymowę: ${text}`}
        aria-label={title ?? `Odtwórz wymowę: ${text}`}
      >
        🔊 {label}
      </button>
      {error && <span className="error small" role="alert"> {error}</span>}
    </span>
  );
}
