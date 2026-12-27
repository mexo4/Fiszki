import { useState, type FormEvent } from 'react';
import type { SentenceInput } from '../../db/library';

interface Props {
  initial?: SentenceInput;
  submitLabel: string;
  onSubmit: (data: SentenceInput) => Promise<void>;
  onCancel?: () => void;
}

/**
 * Formularz zdania – używany do dodawania i edycji.
 * Wymagany jest tylko tekst po chińsku; pinyin i tłumaczenie można uzupełnić później.
 */
export function SentenceForm({ initial, submitLabel, onSubmit, onCancel }: Props) {
  const [hanzi, setHanzi] = useState(initial?.hanzi ?? '');
  const [pinyin, setPinyin] = useState(initial?.pinyin ?? '');
  const [translationPl, setTranslationPl] = useState(initial?.translationPl ?? '');
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [error, setError] = useState('');

  async function handleSubmit(e: FormEvent) {
    e.preventDefault(); // zatrzymuje domyślne przeładowanie strony przez formularz
    try {
      await onSubmit({ hanzi, pinyin, translationPl, notes });
      if (!initial) { setHanzi(''); setPinyin(''); setTranslationPl(''); setNotes(''); }
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="form" onSubmit={handleSubmit}>
      <label>Zdanie (chiński) *
        <input className="hanzi-input" value={hanzi} onChange={(e) => setHanzi(e.target.value)} required lang="zh-CN" />
      </label>
      <label>Pinyin
        <input value={pinyin} onChange={(e) => setPinyin(e.target.value)} placeholder="np. Tā shì xuésheng." />
      </label>
      <label>Tłumaczenie
        <input value={translationPl} onChange={(e) => setTranslationPl(e.target.value)} />
      </label>
      <label>Notatki
        <input value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="btn primary" type="submit">{submitLabel}</button>
        {onCancel && <button className="btn" type="button" onClick={onCancel}>Anuluj</button>}
      </div>
    </form>
  );
}
