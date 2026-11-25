export function PlaceholderPage({ title }: { title: string }) {
  return (
    <section className="card" aria-labelledby="placeholder-title">
      <h2 id="placeholder-title" className="card__title">
        {title}
      </h2>
      <p className="muted" style={{ margin: 0 }}>
        This screen will be built in a later phase.
      </p>
    </section>
  );
}

export function NotFoundPage() {
  return (
    <section className="card">
      <h2 className="card__title">Page not found</h2>
      <p className="muted" style={{ margin: 0 }}>
        Choose a page from the menu on the left.
      </p>
    </section>
  );
}
