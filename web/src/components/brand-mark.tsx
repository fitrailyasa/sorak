export function BrandMark({ size = 32 }: { size?: number }) {
  return (
    <svg className="brand-mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M6 4h20a2 2 0 0 1 2 2v6a4 4 0 0 0 0 8v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-6a4 4 0 0 0 0-8V6a2 2 0 0 1 2-2z" fill="#0055ff" />
      <g stroke="#fff" strokeWidth="2.2" strokeLinecap="round">
        <path d="M10 14v4" />
        <path d="M14 10.5v11" />
        <path d="M18 12.5v7" />
        <path d="M22 15v2" />
      </g>
    </svg>
  );
}
