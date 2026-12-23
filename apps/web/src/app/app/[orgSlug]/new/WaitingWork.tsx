import './kept-works.css';

/** Keeps the place until the browser has said what it keeps. */
export function WaitingWork() {
  return (
    <div className="vx-kept" aria-busy="true">
      <div className="vx-kept__grid">
        <div className="vx-sitethumb" />
      </div>
    </div>
  );
}
