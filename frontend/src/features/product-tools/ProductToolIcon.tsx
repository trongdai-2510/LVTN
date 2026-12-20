export function ProductToolIcon({
  name,
  size = 20,
}: {
  name:
    | 'compare'
    | 'adjust'
    | 'search'
    | 'plus'
    | 'chevronLeft'
    | 'chevronRight'
    | 'arrow'
    | 'close'
    | 'box'
    | 'check';
  size?: number;
}) {
  const paths = {
    compare: (
      <>
        <path d="M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4" />
      </>
    ),
    adjust: (
      <>
        <path d="M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2" />
        <circle cx="13" cy="6" r="2" />
        <circle cx="8" cy="12" r="2" />
        <circle cx="16" cy="18" r="2" />
      </>
    ),
    search: (
      <>
        <circle cx="10.5" cy="10.5" r="6.5" />
        <path d="m16 16 4 4" />
      </>
    ),
    plus: <path d="M12 5v14M5 12h14" />,
    chevronLeft: <path d="m15 5-7 7 7 7" />,
    chevronRight: <path d="m9 5 7 7-7 7" />,
    arrow: <path d="M4 12h16m-6-6 6 6-6 6" />,
    close: <path d="m6 6 12 12M6 18 18 6" />,
    box: (
      <>
        <path d="m12 3 9 5v9l-9 5-9-5V8l9-5Zm0 10 9-5M12 13 3 8m9 5v9M7 5.8l9 5" />
      </>
    ),
    check: <path d="m5 12 4 4L19 6" />,
  };
  return (
    <svg
      className="shrink-0"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}
