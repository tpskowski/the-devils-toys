import { useId, useLayoutEffect, useRef, useState } from "react";

const colors = ["#ee3947", "#ffc044", "#299e69", "#499ced", "#e669a1"];
const glass = "M-3.4 4 Q-4.8 9 -2.7 15 Q-1.7 18.5 0 21 Q3 18 4 12 Q4.9 7 3.4 4Z";

export function ChristmasLights({ compact = false }: { compact?: boolean }) {
  const glowId = useId();
  const frame = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(frame.current!);
    return () => observer.disconnect();
  }, []);

  const scale = compact ? 0.42 : 1;
  const width = size.width / scale;
  const height = size.height / scale;
  const inset = 3;
  const edges = [
    { x: inset, y: inset, angle: 0, length: width - inset * 2 },
    { x: width - inset, y: inset, angle: 90, length: height - inset * 2 },
    { x: width - inset, y: height - inset, angle: 180, length: width - inset * 2 },
    { x: inset, y: height - inset, angle: 270, length: height - inset * 2 }
  ];
  return (
    <svg
      className={compact ? "room-christmas-lights" : "christmas-lights"}
      ref={frame}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={glowId}>
          <stop stopColor="#fff5ce" stopOpacity=".78" />
          <stop offset=".38" stopColor="#ffcf76" stopOpacity=".4" />
          <stop offset="1" stopColor="#ffdc8e" stopOpacity="0" />
        </radialGradient>
      </defs>
      {width > 0 &&
        (compact ? edges.slice(0, 1) : edges).map(({ x, y, angle, length }, edge) => {
          const count = Math.max(1, Math.round(length / 72));
          const pitch = length / count;
          return (
            <g key={angle} transform={`scale(${scale}) translate(${x} ${y}) rotate(${angle})`}>
              {Array.from({ length: count }, (_, i) => {
                const index = i + edge * 7;
                const tilt = [-42, 28, -24, 45, -34][index % 5];
                return (
                  <g key={i} transform={`translate(${i * pitch} 0)`}>
                    <path d={`M0 0 Q${pitch / 2} 6 ${pitch} 0`} fill="none" stroke="#294233" strokeWidth="1.8" />
                    <g transform={`translate(${pitch / 2} 3) rotate(${tilt})`}>
                      <path d={glass} fill={colors[index % colors.length]} stroke="#4c493a" strokeWidth=".8" />
                      <g
                        className="christmas-filament"
                        style={{
                          animationDuration: `${2.6 + ((index * 3) % 11) / 8}s`,
                          animationDelay: `-${((index * 17) % 31) / 9}s`
                        }}
                      >
                        <ellipse cy="11" rx="11" ry="16" fill={`url(#${glowId})`} />
                        <path
                          d="M-.9 7 Q-1.8 11 .2 16"
                          fill="none"
                          stroke="#fff8cc"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                        />
                      </g>
                      <rect x="-3.8" y="-1" width="7.6" height="6" rx="1.3" fill="#233b2e" />
                      <path d="M-2.2 0v3.4M0 0v3.4M2.2 0v3.4" stroke="#71806a" strokeWidth=".7" />
                    </g>
                  </g>
                );
              })}
            </g>
          );
        })}
    </svg>
  );
}
