// Quiet background planes make the module motion legible without competing
// with the image viewer. Depth hooks stay separate from the document content.
export default function WorkbenchLandscape() {
  return (
    <>
      <div className="workbench-depth-field" aria-hidden="true">
        <div className="workbench-scene-layer scene-grid" data-depth="far" />
        <div className="workbench-scene-layer scene-guides" data-depth="middle">
          <span className="scene-guide-line scene-guide-line-left" />
          <span className="scene-guide-line scene-guide-line-right" />
        </div>
        <div className="workbench-scene-layer scene-near" data-depth="near">
          <span className="scene-soft-light scene-soft-light-left" />
          <span className="scene-soft-light scene-soft-light-right" />
        </div>
      </div>
      <div className="workbench-foreground-mist" aria-hidden="true">
        <span className="foreground-mist-shape foreground-mist-left" />
        <span className="foreground-mist-shape foreground-mist-right" />
      </div>
      <div className="workbench-top-fade" aria-hidden="true" />
    </>
  );
}
