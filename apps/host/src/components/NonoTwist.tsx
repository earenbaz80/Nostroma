/**
 * Nono's working face: 27 dots on a 3 × 3 × 3 grid, in three stacked 3 × 3
 * layers. nono.css leans the cube to its body diagonal, turns the layers one
 * after the other and then the whole cube (nono-twist-*), and keeps every dot
 * facing the screen so it stays a round point at every angle. The tour passes
 * its own outer class; the inner pieces are the live face's own.
 */
export function NonoTwist({ className = 'nono__twist' }: { className?: string }) {
  const dots = Array.from({ length: 9 }, (_, dot) => <i key={dot} className="nono__dot" />);
  return (
    <span className={className} aria-hidden="true">
      <span className="nono__lattice">
        <span className="nono__layer nono__layer--back">{dots}</span>
        <span className="nono__layer nono__layer--mid">{dots}</span>
        <span className="nono__layer nono__layer--front">{dots}</span>
      </span>
    </span>
  );
}
