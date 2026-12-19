/** Small line icons for the phone layout (stroke follows the text colour). */
import type { Sport } from "../types";

type Name = Sport | "study" | "home" | "fitness" | "meals" | "more" | "check" | "chevron" | "export";

const PATHS: Record<Name, React.ReactNode> = {
  run: (
    <>
      <circle cx="15" cy="4.5" r="2" />
      <path d="M8.5 21l2.5-5.5 3 2.5v3M11 15.5l1.5-6 3.5 3 3-.5M6.5 10l3-2.5 3 1" />
    </>
  ),
  ride: (
    <>
      <circle cx="5.5" cy="16.5" r="3.5" />
      <circle cx="18.5" cy="16.5" r="3.5" />
      <path d="M5.5 16.5l3.5-7h6l3.5 7M9 9.5l3.5 7M14 5.5h2.5l-1.5 4" />
    </>
  ),
  swim: (
    <>
      <circle cx="17" cy="7" r="2" />
      <path d="M4 12.5l5-4 3.5 3M2 17c2 0 2-1.5 4-1.5S8 17 10 17s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M2 21c2 0 2-1.5 4-1.5S8 21 10 21s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5" />
    </>
  ),
  strength: <path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11" />,
  study: <path d="M4 19.5V5.5A2.5 2.5 0 016.5 3H20v15H6.5A2.5 2.5 0 004 20.5 2.5 2.5 0 006.5 23H20v-5" />,
  other: <path d="M13 2L4.5 13.5H11L10 22l8.5-11.5H12z" />,
  home: (
    <>
      <rect x="3.5" y="5" width="17" height="15.5" rx="3" />
      <path d="M3.5 10h17M8.5 3v4M15.5 3v4" />
    </>
  ),
  fitness: <path d="M2.5 12h4l3-7.5 5 15 3-7.5h4" />,
  meals: <path d="M5 3v6a2 2 0 004 0V3M7 11v10M17 21V3c-2.2 1.2-3.5 3.8-3.5 7.5V14H17" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.2" fill="currentColor" />
      <circle cx="12" cy="12" r="1.2" fill="currentColor" />
      <circle cx="19" cy="12" r="1.2" fill="currentColor" />
    </>
  ),
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  chevron: <path d="M9 5l7 7-7 7" />,
  export: <path d="M12 15V3.5M7.5 8L12 3.5 16.5 8M5 12.5V19a1.5 1.5 0 001.5 1.5h11A1.5 1.5 0 0019 19v-6.5" />,
};

export function Icon({ name, size = 20, className }: { name: Name; size?: number; className?: string }) {
  return (
    <svg className={`ic ${className ?? ""}`} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {PATHS[name]}
    </svg>
  );
}
