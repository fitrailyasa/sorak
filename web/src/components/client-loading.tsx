export function ClientLoading({ title = true, cards = 4 }: { title?: boolean; cards?: number | false }) {
  return (
    <div className="client-loading" aria-busy="true">
      <span className="sr">Loading</span>
      {title ? <span className="skeleton title" /> : null}
      {cards === false ? (
        <span className="skeleton panel" />
      ) : (
        <div className="bones">
          {Array.from({ length: cards }, (_, index) => (
            <span key={index} className="skeleton bone" />
          ))}
        </div>
      )}
    </div>
  );
}
