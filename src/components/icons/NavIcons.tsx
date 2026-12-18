import React from 'react';

interface IconProps extends React.SVGProps<SVGSVGElement> {
  className?: string;
}

/**
 * OpenSuite Primary Navigation Home Icon (exact from Figma design)
 */
export const NavHomeIcon: React.FC<IconProps> = ({ className, ...props }) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 22 22"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path
      d="M0.57112 6.40501C5.24521e-08 7.44841 0 8.70704 0 11.2243V12.8975C0 17.1884 1.04904e-07 19.3339 1.28873 20.6669C2.57746 22 4.65164 22 8.8 22H13.2C17.3483 22 19.4226 22 20.7112 20.6669C22 19.3339 22 17.1884 22 12.8975V11.2243C22 8.70704 22 7.44841 21.4289 6.40501C20.8578 5.36163 19.8144 4.71406 17.7276 3.41893L15.5276 2.05356C13.3217 0.684519 12.2187 0 11 0C9.78131 0 8.67833 0.684519 6.47243 2.05356L4.27243 3.41894C2.18564 4.71406 1.14224 5.36163 0.57112 6.40501ZM10.175 17.6C10.175 18.0556 10.5444 18.425 11 18.425C11.4556 18.425 11.825 18.0556 11.825 17.6V14.3C11.825 13.8444 11.4556 13.475 11 13.475C10.5444 13.475 10.175 13.8444 10.175 14.3V17.6Z"
      fillRule="evenodd"
      clipRule="evenodd"
    />
  </svg>
);

/**
 * OpenSuite Primary Navigation About Icon (exact from user request)
 */
export const NavAboutIcon: React.FC<IconProps> = ({ className, ...props }) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 22 22"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path
      d="M11 22C5.81455 22 3.22182 22 1.61092 20.389C-1.3113e-07 18.7782 0 16.1854 0 11C0 5.81455 -1.3113e-07 3.22182 1.61092 1.61092C3.22182 -1.3113e-07 5.81455 0 11 0C16.1854 0 18.7782 -1.3113e-07 20.389 1.61092C22 3.22182 22 5.81455 22 11C22 16.1854 22 18.7782 20.389 20.389C18.7782 22 16.1854 22 11 22ZM11 17.325C11.4556 17.325 11.825 16.9556 11.825 16.5V9.9C11.825 9.44438 11.4556 9.075 11 9.075C10.5444 9.075 10.175 9.44438 10.175 9.9V16.5C10.175 16.9556 10.5444 17.325 11 17.325ZM11 5.5C11.6075 5.5 12.1 5.99249 12.1 6.6C12.1 7.20751 11.6075 7.7 11 7.7C10.3925 7.7 9.9 7.20751 9.9 6.6C9.9 5.99249 10.3925 5.5 11 5.5Z"
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
    />
  </svg>
);

/**
 * OpenSuite Primary Navigation Explore Icon (exact from Figma design)
 */
export const NavExploreIcon: React.FC<IconProps> = ({ className, ...props }) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 22 22"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path
      d="M11 22C5.81455 22 3.22182 22 1.61092 20.389C-1.3113e-07 18.7782 0 16.1854 0 11C0 5.81455 -1.3113e-07 3.22182 1.61092 1.61092C3.22182 -1.3113e-07 5.81455 0 11 0C16.1854 0 18.7782 -1.3113e-07 20.389 1.61092C22 3.22182 22 5.81455 22 11C22 16.1854 22 18.7782 20.389 20.389C18.7782 22 16.1854 22 11 22ZM13.1519 13.3046C12.9394 13.4911 12.6685 13.5994 12.1265 13.8162C9.58573 14.8325 8.31536 15.3407 7.58974 14.8476C7.4177 14.7306 7.26931 14.5823 7.1524 14.4102C6.65931 13.6847 7.16746 12.4143 8.18377 9.87349C8.40053 9.33152 8.50893 9.06059 8.69535 8.84807C8.74284 8.79385 8.79385 8.74284 8.84807 8.69535C9.06059 8.50893 9.33152 8.40053 9.87349 8.18377C12.4143 7.16746 13.6847 6.65931 14.4102 7.1524C14.5823 7.26931 14.7306 7.4177 14.8476 7.58974C15.3407 8.31536 14.8325 9.58573 13.8162 12.1265C13.5994 12.6685 13.4911 12.9394 13.3046 13.1519C13.2572 13.2062 13.2062 13.2572 13.1519 13.3046Z"
      fillRule="evenodd"
      clipRule="evenodd"
    />
  </svg>
);

/**
 * OpenSuite Primary Navigation Settings Icon (exact from Figma design)
 */
export const NavSettingsIcon: React.FC<IconProps> = ({ className, ...props }) => (
  <svg
    width="22"
    height="22"
    viewBox="0 0 22 22"
    fill="currentColor"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    {...props}
  >
    <path
      d="M1.61092 1.61092C-1.3113e-07 3.22182 0 5.81455 0 11C0 16.1854 -1.3113e-07 18.7782 1.61092 20.389C3.22182 22 5.81455 22 11 22C16.1854 22 18.7782 22 20.389 20.389C22 18.7782 22 16.1854 22 11C22 5.81455 22 3.22182 20.389 1.61092C18.7782 -1.3113e-07 16.1854 0 11 0C5.81455 0 3.22182 -1.3113e-07 1.61092 1.61092ZM13.2202 5.90095C13.3383 5.46084 13.077 5.00847 12.6369 4.89055C12.1968 4.77261 11.7445 5.0338 11.6266 5.47391L8.77951 16.0991C8.66158 16.5392 8.92276 16.9916 9.36287 17.1095C9.80298 17.2274 10.2553 16.9663 10.3733 16.5262L13.2202 5.90095Z"
      fillRule="evenodd"
      clipRule="evenodd"
    />
  </svg>
);

