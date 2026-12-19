export function AppCardSkeleton() {
  return (
    <div className="app-card app-card--skeleton" aria-hidden="true">
      <div className="app-card__link">
        <div className="app-card__head">
          <span className="skeleton skeleton--icon" />
          <span className="skeleton skeleton--pill" />
        </div>
        <div className="app-card__body">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--line" />
          <span className="skeleton skeleton--line skeleton--short" />
        </div>
        <div className="app-card__foot">
          <span className="skeleton skeleton--tiny" />
          <span className="skeleton skeleton--pill" />
        </div>
      </div>
    </div>
  );
}
