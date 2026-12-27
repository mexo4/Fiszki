/** Małe etykiety „brak: …” – pokazują, które dane trzeba uzupełnić. */
export function MissingBadges({ fields }: { fields: string[] }) {
  if (fields.length === 0) return null;
  return (
    <span className="badges">
      {fields.map((f) => (
        <span key={f} className="badge warn">brak: {f}</span>
      ))}
    </span>
  );
}
