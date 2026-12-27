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
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
          <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
          <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
        </svg>
        {label ? <span>{label}</span> : null}
      </button>
      {error && <span className="error small" role="alert"> {error}</span>}
    </span>
  );
}
