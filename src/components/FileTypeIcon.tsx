import type React from 'react';

export const FileTypeIcon: React.FC<{ extension: string; style?: React.CSSProperties }> = ({ extension, style }) => (
  <svg
    width="24"
    height="28"
    viewBox="0 0 39 45"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    style={style}
  >
    <path
      d="M2.56006 23.38V16.16C2.56006 9.9 2.56006 6.78 4.22006 4.62C4.65261 4.06269 5.15699 3.56504 5.72006 3.14C7.86006 1.5 10.9801 1.5 17.2401 1.5C19.9401 1.5 21.3001 1.5 22.5601 1.9L23.5201 2.3C24.7201 2.9 25.6601 3.86 27.6001 5.78L29.2801 7.46L30.4001 8.56C32.8001 10.88 33.9801 12.04 34.6001 13.54C35.2401 15.02 35.2401 16.68 35.2401 20.02V23.42"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path
      d="M21.34 2.5V7.36C21.34 11.16 21.34 13.04 22.5 14.2C23.68 15.38 25.56 15.38 29.34 15.38H34.22"
      stroke="currentColor"
      strokeWidth="3"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <text x="19.5" y="43" textAnchor="middle" fill="currentColor"
      fontFamily="Arial, sans-serif" fontSize="17" textLength="37" lengthAdjust="spacingAndGlyphs"
      fontWeight="700" letterSpacing=".3">
      {extension}
    </text>
  </svg>
);
