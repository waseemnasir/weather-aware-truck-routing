import type { ReactNode } from "react";

/** Opens and closes its content by height. Closed content cannot be focused or clicked. */
export function Collapse({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className="collapse-box" data-open={open} inert={!open}>
      <div>{children}</div>
    </div>
  );
}
