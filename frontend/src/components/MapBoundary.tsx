import { Component, type ReactNode } from "react";

/** Keeps the plan usable when the map cannot start, e.g. in a browser without WebGL. */
export class MapBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="grid h-full place-items-center p-8 text-center text-sm text-slate-600">
        <p>
          The map could not start in this browser. It needs WebGL and a working connection.
          <br />
          Routes, risks and checkpoints are still listed in the panel.
        </p>
      </div>
    );
  }
}
