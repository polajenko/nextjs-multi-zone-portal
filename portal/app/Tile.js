// Draws one widget. The portal owns the look; team apps only send data.
export default function Tile({ app, result }) {
  if (!result.ok) {
    return (
      <section className="tile">
        <h2><a href={app.path}>{app.name}</a></h2>
        <p className="error">Couldn&apos;t load this tile. {result.error}</p>
      </section>
    );
  }

  const { widget } = result;
  return (
    <section className="tile">
      <h2><a href={widget.link ?? app.path}>{widget.title}</a></h2>
      {widget.items.length === 0 && <p className="muted">{widget.empty ?? 'Nothing to show.'}</p>}
      {widget.kind === 'metric-list' && (
        <dl className="metrics">
          {widget.items.map((item) => (
            <div key={item.label}>
              <dt>{item.href ? <a href={item.href}>{item.label}</a> : item.label}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {widget.kind === 'list' && widget.items.length > 0 && (
        <ul>
          {widget.items.map((item) => (
            <li key={item.label}>{item.href ? <a href={item.href}>{item.label}</a> : item.label}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
