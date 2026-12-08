/** Placeholder while a client page fetches: a moving ticket-stripe bar, then poster-shaped skeletons. */
export function ClientLoading({ title = true, cards = 4 }: { title?: boolean; cards?: number | false }) {
  return (
    <div className="client-loading" aria-busy="true">
      <span className="sr">Loading</span>
      <span className="load-bar" aria-hidden="true"><i /></span>
      {title ? <span className="skeleton title" /> : null}
      {cards === false ? (
        <div className="load-panel" aria-hidden="true">
          <span className="skeleton panel hero" />
          <span className="skeleton panel side" />
        </div>
      ) : (
        <div className="bones">
          {Array.from({ length: cards }, (_, index) => (
            <span key={index} className="bone-wrap" style={{ animationDelay: `${index * 0.08}s` }}>
              <span className="skeleton bone" />
              <span className="skeleton line" />
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
