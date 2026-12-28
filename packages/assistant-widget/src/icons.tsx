/** The small line icons the public screens draw (the staff chat keeps its own, unchanged). */
export function Icon({ path }: { path: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export const ICON_CLOSE = "M6 6l12 12M18 6L6 18";
export const ICON_CHAT = "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z";
export const ICON_EXPAND = "M4 14v6h6M20 10V4h-6M14 10l6-6M4 20l6-6";
export const ICON_SHRINK = "M10 20v-6H4M14 4v6h6M20 4l-6 6M4 20l6-6";
export const ICON_MINIMIZE = "M5 12h14";
