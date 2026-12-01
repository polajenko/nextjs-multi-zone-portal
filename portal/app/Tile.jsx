// Draws one widget. The portal owns the look; team apps only send data.
function ItemLabel({ item }) {
  return item.href ? <a className="text-brand-text underline" href={item.href}>{item.label}</a> : item.label;
}

export default function Tile({ app, result }) {
  if (!result.ok) {
    return (
      <section className="card card-urgent p-4">
        <h2 className="display mb-3 text-xl text-heading"><a href={app.path}>{app.name}</a></h2>
        <p className="text-brand-text">Couldn&apos;t load this tile. {result.error}</p>
      </section>
    );
  }

  const { widget } = result;
  // Items are keyed by position: labels come from team data and may repeat.
  return (
    <section className="card p-4">
      <h2 className="display mb-3 text-xl text-heading"><a href={widget.link ?? app.path}>{widget.title}</a></h2>
      {widget.items.length === 0 && <p className="text-muted">{widget.empty ?? 'Nothing to show.'}</p>}
      {widget.kind === 'metric-list' && (
        <dl className="m-0">
          {widget.items.map((item, i) => (
            <div key={i} className="flex items-baseline justify-between gap-4 border-b border-line py-2">
              <dt><ItemLabel item={item} /></dt>
              <dd className="m-0 text-3xl font-normal text-ink">{item.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {widget.kind === 'list' && widget.items.length > 0 && (
        <ul className="m-0 list-disc pl-5">
          {widget.items.map((item, i) => (
            <li key={i}><ItemLabel item={item} /></li>
          ))}
        </ul>
      )}
    </section>
  );
}
