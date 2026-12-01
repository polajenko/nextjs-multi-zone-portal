// Draws one widget. The portal owns the look; team apps only send data.
function ItemLabel({ item }) {
  return item.href ? <a href={item.href}>{item.label}</a> : item.label;
}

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
  // Items are keyed by position: labels come from team data and may repeat.
  return (
    <section className="tile">
      <h2><a href={widget.link ?? app.path}>{widget.title}</a></h2>
      {widget.items.length === 0 && <p className="muted">{widget.empty ?? 'Nothing to show.'}</p>}
      {widget.kind === 'metric-list' && (
        <dl className="metrics">
          {widget.items.map((item, i) => (
            <div key={i}>
              <dt><ItemLabel item={item} /></dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {widget.kind === 'list' && widget.items.length > 0 && (
        <ul>
          {widget.items.map((item, i) => (
            <li key={i}><ItemLabel item={item} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}
