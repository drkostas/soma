/** The top of a music page, its title and the track. */
export function Scene({ title, under, above, picture }: { title: React.ReactNode; under?: React.ReactNode; above?: React.ReactNode; picture: React.ReactNode }) {
  return (
    <section className="st-scene st-edge">
      <div className="st-words">
        {above}
        <h1 className="st-title">{title}</h1>
        {under && <p>{under}</p>}
      </div>
      <div className="st-picture">{picture}</div>
    </section>
  );
}

/** The first line of the floor, one song with what can be done about it. */
export function SongLine({ over, name, under, children }: { over?: React.ReactNode; name: React.ReactNode; under?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="st-song">
      <div className="min-w-0 flex-[1_1_9rem]">
        {over && <div className="st-small">{over}</div>}
        <div className="st-name">{name}</div>
        {under && <div className="st-small mt-1">{under}</div>}
      </div>
      {children && <div className="flex shrink-0 flex-wrap gap-2.5">{children}</div>}
    </div>
  );
}

export function Facts({ facts }: { facts: ReadonlyArray<readonly [name: string, value: React.ReactNode]> }) {
  return (
    <dl className="st-facts">
      {facts.map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A part of the floor with its own heading. */
export function Part({ title, side, children, className = "" }: { title: string; side?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`st-part ${className}`} aria-label={title}>
      <div className="st-head">
        <h2 className="st-h2">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}
