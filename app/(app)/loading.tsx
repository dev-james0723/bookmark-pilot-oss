export default function WorkspaceLoading() {
  return <section className="pilot-page" aria-label="正在載入頁面" aria-busy="true">
    <div className="mail-loading" role="status"><h1>正在載入…</h1>
      <div className="mail-skeleton" /><div className="mail-skeleton" /><div className="mail-skeleton" />
    </div>
  </section>;
}
