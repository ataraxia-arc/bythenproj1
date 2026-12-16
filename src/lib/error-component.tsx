export function AppErrorComponent() {
  return (
    <main className="compose">
      <h1 className="question">The review could not be displayed.</h1>
      <p className="intro">Reload to begin a new session.</p>
      <button className="secondary" onClick={() => window.location.reload()}>
        Reload By Then
      </button>
    </main>
  );
}
