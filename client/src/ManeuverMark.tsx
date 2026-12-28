import type { ManeuverIconPath } from "@devils-toys/shared";
const paints = { ink: "currentColor", cut: "var(--cut)", metal: "var(--metal)", none: "none" };
export function ManeuverMark({ paths }: { paths: ManeuverIconPath[] }) {
  return (
    <svg
      aria-hidden="true"
      className="maneuver-mark"
      viewBox="0 0 48 48"
      fill="currentColor"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    >
      {paths.map(({ d, stroke, fill, width, rotate }, i) => (
        <path
          key={i}
          d={d}
          fill={fill && paints[fill]}
          stroke={stroke && paints[stroke]}
          strokeWidth={width}
          transform={rotate ? `rotate(${rotate} 24 24)` : undefined}
        />
      ))}
    </svg>
  );
}
