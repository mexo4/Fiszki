import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SentenceInput } from '../../db/library';
import { generatePinyin, hasChinese } from '../../autofill/dict';
import { translateChineseSentence } from '../../autofill/translate';
import { loadSettings } from '../../model/settings';
import { SpeakButton } from './SpeakButton';

interface Props {
  initial?: SentenceInput;
  submitLabel: string;
  onSubmit: (data: SentenceInput) => Promise<void>;
  onCancel?: () => void;
  cancelLabel?: string;
}

/**
 * Formularz zdania – ciche automatyczne uzupełnianie pinyinu (offline)
 * i tłumaczenia na polski (online) po wpisaniu chińskiego zdania.
 */
export function SentenceForm({ initial, submitLabel, onSubmit, onCancel, cancelLabel = 'Anuluj' }: Props) {
  const isNew = !initial;
  const [hanzi, setHanzi] = useState(initial?.hanzi ?? '');
  const [pinyin, setPinyin] = useState(initial?.pinyin ?? '');
  const [translationPl, setTranslationPl] = useState(initial?.translationPl ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [error, setError] = useState('');

  const touched = useRef({
    pinyin: Boolean(initial?.pinyin),
    translationPl: Boolean(initial?.translationPl),
  });
  const initialHanzi = useRef(initial?.hanzi ?? '');

  useEffect(() => {
    const clean = hanzi.trim();
    if (!isNew && clean === initialHanzi.current) return;

    const settings = loadSettings();
    if (!settings.autoFillOffline && !settings.autoFillOnline) return;

    if (!clean) {
      if (!touched.current.pinyin) setPinyin('');
      if (!touched.current.translationPl) setTranslationPl('');
      return;
    }
    if (!hasChinese(clean)) return;

    if (settings.autoFillOffline && !touched.current.pinyin) {
      setPinyin(generatePinyin(clean));
    }

    if (!settings.autoFillOnline || touched.current.translationPl) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const tr = await translateChineseSentence(clean, controller.signal);
      if (controller.signal.aborted) return;
      if (tr && !touched.current.translationPl) {
        setTranslationPl(tr);
      }
    }, 450);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [hanzi, isNew]);

  async function handleAutoFillClick() {
    const clean = hanzi.trim();
    if (!clean) return;
    setPinyin(generatePinyin(clean));
    const tr = await translateChineseSentence(clean);
    if (tr) {
      setTranslationPl(tr);
      touched.current.pinyin = false;
      touched.current.translationPl = false;
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    try {
      await onSubmit({ hanzi, pinyin, translationPl, notes });
      if (isNew) {
        setHanzi('');
        setPinyin('');
        setTranslationPl('');
        setNotes('');
        touched.current = { pinyin: false, translationPl: false };
      }
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <label>Zdanie (chiński) *
        <div className="input-with-action">
          <input
            className="hanzi-input grow"
            value={hanzi}
            onChange={(e) => setHanzi(e.target.value)}
            placeholder="np. 他是学生。"
            required
            lang="zh-CN"
          />
          <SpeakButton text={hanzi} label="" title="Odtwórz wymowę zdania" />
        </div>
      </label>
      <label>Pinyin
        <input
          value={pinyin}
          onChange={(e) => { setPinyin(e.target.value); touched.current.pinyin = e.target.value.trim() !== ''; }}
          placeholder="np. Tā shì xuésheng."
        />
      </label>
      <label>Tłumaczenie
        <input
          value={translationPl}
          onChange={(e) => { setTranslationPl(e.target.value); touched.current.translationPl = e.target.value.trim() !== ''; }}
          placeholder="np. On jest uczniem."
        />
      </label>
      <label>Notatki
        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn primary" type="submit">{submitLabel}</button>
        {hasChinese(hanzi) && (
          <button className="btn" type="button" onClick={() => void handleAutoFillClick()}>Uzupełnij ponownie</button>
        )}
        {onCancel && <button className="btn" type="button" onClick={onCancel}>{cancelLabel}</button>}
      </div>
    </form>
  );
}
